import { useEffect, useState } from 'react';
import { ACCOUNT_CHANGE_EVENT } from './activeAccount';

// Feed document thumbnails (Jim, 27 Dec 2026): generated on the
// phone in the background (own courses only, feed only; Papers
// keeps its original expanded-course thumbnail logic), kept in a local IndexedDB
// cache of at most 50 (oldest evicted, ~20-40 KB each), shown
// instantly from cache next time. No KV/B2 thumbnails. The same
// render also yields the page count shown instead of file size.
export interface DocThumb { src: string; pages: number }
const MAX = 50;
const memory = new Map<string, DocThumb>();
const inflight = new Map<string, Promise<DocThumb | null>>();
let active = 0;
const waiters: Array<() => void> = [];
// Post form open: pause generation entirely (Jim, 27 Dec 2026).
// The form shows no thumbnails, but the feed behind it kept
// downloading/rendering PDFs, so file select lagged and adding
// 2-3 files felt broken. In-flight downloads abort and retry
// after the form closes; cached thumbs still show instantly.
let pauseCount = 0;
const pauseWaiters: Array<() => void> = [];
const activeControllers = new Set<AbortController>();
export function pauseDocThumbs(): () => void {
  pauseCount += 1;
  for (const controller of activeControllers) controller.abort();
  let resumed = false;
  return () => {
    if (resumed) return;
    resumed = true;
    pauseCount = Math.max(0, pauseCount - 1);
    if (pauseCount === 0) {
      for (const wake of pauseWaiters.splice(0)) wake();
    }
  };
}
async function waitWhilePaused(): Promise<void> {
  while (pauseCount > 0) {
    await new Promise<void>((resolve) => pauseWaiters.push(resolve));
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, () => memory.clear());
}

function db(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('studenthub-thumbs', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('thumbs', { keyPath: 'key' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function idbGet(key: string): Promise<DocThumb | null> {
  const handle = await db(); if (!handle) return null;
  return new Promise((resolve) => {
    const req = handle.transaction('thumbs').objectStore('thumbs').get(key);
    req.onsuccess = () => resolve(req.result ? { src: req.result.src, pages: req.result.pages } : null);
    req.onerror = () => resolve(null);
  });
}
async function idbPut(key: string, thumb: DocThumb) {
  const handle = await db(); if (!handle) return;
  const store = handle.transaction('thumbs', 'readwrite').objectStore('thumbs');
  store.put({ key, ...thumb, at: Date.now() });
  const all = store.getAll();
  all.onsuccess = () => {
    const rows = (all.result as Array<{ key: string; at: number }>).sort((a, b) => a.at - b.at);
    for (const row of rows.slice(0, Math.max(0, rows.length - MAX))) store.delete(row.key);
  };
}
function remember(key: string, thumb: DocThumb) {
  memory.delete(key); memory.set(key, thumb);
  while (memory.size > MAX) memory.delete(memory.keys().next().value as string);
}
async function slot(): Promise<() => void> {
  if (active < 2) active += 1;
  else await new Promise<void>((r) => waiters.push(r));
  let done = false;
  return () => { if (done) return; done = true; const n = waiters.shift(); if (n) n(); else active -= 1; };
}
export function loadDocThumb(key: string, url: string): Promise<DocThumb | null> {
  const hit = memory.get(key); if (hit) return Promise.resolve(hit);
  const existing = inflight.get(key); if (existing) return existing;
  const task = (async (): Promise<DocThumb | null> => {
    try {
      const cached = await idbGet(key);
      if (cached) { remember(key, cached); return cached; }
      // Retry loop: a pause (post form open) aborts the download,
      // then generation resumes once the form closes.
      for (;;) {
        await waitWhilePaused();
        // No idle wait: feed thumbnails load right after Home, before
        // the BFS prefetch queue (Jim, 27 Dec 2026).
        const release = await slot();
        const controller = new AbortController();
        activeControllers.add(controller);
        let loading: { destroy: () => Promise<void> } | null = null;
        try {
          if (pauseCount > 0) continue;
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc =
            (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
          const response = await fetch(url, {
            cache: 'no-store', credentials: 'include', signal: controller.signal,
          });
          if (!response.ok) return null;
          const docTask = pdfjs.getDocument({ data: await response.arrayBuffer() });
          loading = docTask;
          const doc = await docTask.promise;
          if (pauseCount > 0) continue;
          const page = await doc.getPage(1);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: 320 / base.width });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width; canvas.height = viewport.height;
          await page.render({ canvas, viewport }).promise;
          page.cleanup();
          const thumb = { src: canvas.toDataURL('image/jpeg', 0.72), pages: doc.numPages };
          remember(key, thumb); void idbPut(key, thumb);
          return thumb;
        } catch {
          if (pauseCount > 0) continue;
          return null;
        } finally {
          activeControllers.delete(controller);
          if (loading) void loading.destroy().catch(() => undefined);
          release();
        }
      }
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, task);
  return task;
}
export function useDocThumb(key: string, url: string | null, enabled: boolean): DocThumb | null {
  const [thumb, setThumb] = useState<DocThumb | null>(() => memory.get(key) ?? null);
  useEffect(() => {
    if (!enabled || !url) return;
    let cancelled = false;
    void loadDocThumb(key, url).then((t) => { if (!cancelled && t) setThumb(t); });
    return () => { cancelled = true; };
  }, [key, url, enabled]);
  return thumb;
}
