import { useEffect, useRef, useState } from 'react';
import type { StudentHubPaper } from '@/lib/studentHubApi';
import { Icon } from '../shared';
import PopupMenu from '../shared/PopupMenu';
import OverlayPicker from '../shared/OverlayPicker';
import { CAMPUSES, DEFAULT_CAMPUS, campusShort } from '@shared/campuses';
import { confirmDialog } from '../shared/ConfirmDialog';
import { applyBookmarkToggle, loadBookmarks, rememberPageCount } from './paperStore';

// Renders PDF pages directly (pdf.js) — an <iframe> on Android Chrome
// shows an extra "Open" tap instead of the document.
export default function PaperViewer({
  paper,
  set,
  canBookmark,
  userId,
  onNavigate,
  onBack,
  fileUrl: fileUrlOverride,
  title: titleOverride,
  downloadName,
  backLabel = 'Back to past papers',
  onEdit,
  onEditCampus,
  onDelete,
  bookmarked: bookmarkedOverride,
  onToggleBookmark,
}: {
  paper: StudentHubPaper;
  set: StudentHubPaper[];
  canBookmark?: boolean;
  userId?: string | null;
  onNavigate: (p: StudentHubPaper) => void;
  onBack: () => void;
  // Notes materials reuse this viewer with their own file route
  // and title; Papers passes none of these and is unchanged.
  fileUrl?: string;
  title?: string;
  downloadName?: string;
  backLabel?: string;
  // Owner only: callers pass these only for the owner.
  onEdit?: (title: string) => Promise<void>;
  // Papers only: fixing which campus the question came from.
  // Notes/Feed materials pass nothing and see no picker.
  onEditCampus?: (campus: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  // Notes/Feed materials have their own bookmark store.
  bookmarked?: boolean;
  onToggleBookmark?: () => boolean;
}) {
  const index = set.findIndex((p) => p.id === paper.id);
  const [paperBookmarked, setBookmarked] = useState(() => loadBookmarks(userId ?? null).includes(paper.id));
  useEffect(() => { setBookmarked(loadBookmarks(userId ?? null).includes(paper.id)); }, [paper.id, userId]);
  const [toast, setToast] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(paper.title ?? '');
  const [editCampus, setEditCampus] = useState(paper.campus ?? DEFAULT_CAMPUS);
  const [busy, setBusy] = useState(false);
  const showToast = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(''), 1800); };
  const bookmarked = bookmarkedOverride ?? paperBookmarked;
  const fileUrl = fileUrlOverride ?? `/api/studenthub/papers/${paper.id}/file`;
  const title = titleOverride ?? [paper.courseCode, paper.term, paper.type, paper.title,
    campusShort(paper.campus), (paper.version ?? 1) > 1 ? `v${paper.version}` : null].filter(Boolean).join(' ');
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const [zoom, setZoom] = useState(1); // 1 = 100%
  const zoomOut = () => setZoom((z) => {
    const next = Math.max(0.75, +(z - 0.25).toFixed(2));
    if (next <= 1 && scrollRef.current) scrollRef.current.scrollLeft = 0;
    return next;
  });
  const zoomIn = () => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)));
  const resetZoom = () => {
    setZoom(1);
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  };

  useEffect(() => {
    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    const abort = new AbortController();
    setStatus('loading');
    setZoom(1);
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const response = await fetch(fileUrl, { signal: abort.signal });
        if (!response.ok) throw new Error(`Paper fetch failed: ${response.status}`);
        const data = await response.arrayBuffer();
        if (cancelled) return;
        const task = pdfjs.getDocument({ data });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) return;
        if (!fileUrlOverride) rememberPageCount(paper.id, doc.numPages, userId ?? null);
        const container = containerRef.current;
        if (!container) return;
        container.innerHTML = '';
        const width = container.clientWidth - 16;

        // Lazy pages: every page gets a correctly-sized placeholder,
        // but only pages near the viewport are rendered (max 2 at a
        // time), so a long paper cannot OOM a low-end phone and
        // switching papers cannot interleave two documents.
        let rendering = 0;
        const queue: Array<() => void> = [];
        const renderPage = async (slot: HTMLDivElement, pageNo: number) => {
          if (rendering >= 2) await new Promise<void>((resolve) => queue.push(resolve));
          else rendering += 1;
          try {
            if (cancelled) return;
            const page = await doc.getPage(pageNo);
            if (cancelled) return;
            const base = page.getViewport({ scale: 1 });
            const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            canvas.style.width = '100%';
            canvas.style.height = '100%';
            canvas.className = 'block rounded bg-white';
            await page.render({ canvas, viewport }).promise;
            page.cleanup();
            if (!cancelled) slot.replaceChildren(canvas);
          } catch {
            // One bad page must not sit blank: say so in its slot
            // with a retry (whole-paper failures use status below).
            if (!cancelled) {
              const box = document.createElement('div');
              box.className = 'flex h-full flex-col items-center justify-center gap-2 p-4 text-center';
              const msg = document.createElement('p');
              msg.className = 'text-sm font-semibold text-[#172235]';
              msg.textContent = `Page ${pageNo} could not be rendered.`;
              const retry = document.createElement('button');
              retry.type = 'button';
              retry.textContent = 'Retry';
              retry.className = 'min-h-11 rounded-full bg-[#16336d] px-5 text-sm font-bold text-white';
              retry.onclick = () => { box.remove(); void renderPage(slot, pageNo); };
              box.appendChild(msg); box.appendChild(retry);
              slot.replaceChildren(box);
            }
          } finally {
            const next = queue.shift();
            if (next) next();
            else rendering -= 1;
          }
        };

        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer?.unobserve(entry.target);
            const slot = entry.target as HTMLDivElement;
            void renderPage(slot, Number(slot.dataset.page));
          }
        }, { root: scrollRef.current, rootMargin: '800px 0px' });

        for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
          const page = await doc.getPage(pageNo);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const slot = document.createElement('div');
          slot.dataset.page = String(pageNo);
          slot.className = 'mx-auto mb-2 block overflow-hidden rounded bg-white shadow';
          slot.style.aspectRatio = `${base.width} / ${base.height}`;
          container.appendChild(slot);
          observer.observe(slot);
        }
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      abort.abort();
      observer?.disconnect();
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
      if (containerRef.current) containerRef.current.innerHTML = '';
    };
  }, [fileUrl, paper.id, userId, retryCount]);

  const share = async () => {
    const url = `${window.location.origin}${fileUrl}`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); showToast('Link copied'); }
    } catch {
      // user cancelled share sheet
    }
  };

  return (
    <div className="paper-viewer fixed inset-y-0 left-1/2 z-30 flex w-full max-w-md -translate-x-1/2 flex-col bg-[#eceee9]">
      <header className="relative z-30 flex items-center gap-1 border-b border-[#e7e8e3] bg-white px-2 py-1 pt-[calc(env(safe-area-inset-top)+4px)]">
        <button
          type="button"
          onClick={onBack}
          aria-label={backLabel}
          className="flex h-9 w-9 shrink-0 items-center justify-center text-[#344054]" style={{minHeight:36,minWidth:36}}
        >
          <Icon name="back" className="h-[18px] w-[18px]" />
        </button>
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#172235]">{title}</h1>
        {canBookmark && (
          <button
            type="button"
            aria-label="Bookmark paper"
            onClick={() => {
              const on = onToggleBookmark ? onToggleBookmark() : applyBookmarkToggle(paper.id, canBookmark ? (userId ?? null) : null, bookmarked);
              setBookmarked(on);
              showToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
            }}
            className={`flex h-9 w-9 shrink-0 items-center justify-center ${bookmarked ? 'text-amber-500' : 'text-[#344054]'}`} style={{minHeight:36,minWidth:36}}
          >
            <Icon name="bookmark" className={`h-[18px] w-[18px] ${bookmarked ? 'fill-current' : ''}`} strokeWidth={2.2} />
          </button>
        )}
        <button
          type="button"
          onClick={share}
          aria-label="Share paper"
          className="flex h-9 w-9 shrink-0 items-center justify-center text-[#344054]" style={{minHeight:36,minWidth:36}}
        >
          <Icon name="share" className="h-[18px] w-[18px]" />
        </button>
        <a
          href={fileUrl}
          download={downloadName ?? `${[paper.courseCode, paper.term, paper.type, paper.title?.replace(/\s+/g, ''), campusShort(paper.campus), (paper.version ?? 1) > 1 ? `v${paper.version}` : null].filter(Boolean).join('-')}.pdf`}
          aria-label={downloadName ? "Download PDF" : "Download paper"}
          className="flex h-9 w-9 shrink-0 items-center justify-center text-[#344054]" style={{minHeight:36,minWidth:36}}
        >
          <Icon name="download" className="h-[18px] w-[18px]" />
        </a>
        {(onEdit || onDelete) && (
          <span className="relative shrink-0">
            <button type="button" aria-label="More options" onClick={() => setMenuOpen((v) => !v)}
              className="flex h-9 w-9 items-center justify-center text-[#344054]" style={{minHeight:36,minWidth:36}}>
              <Icon name="more" className="h-[18px] w-[18px] rotate-90" />
            </button>
            {menuOpen && (
              <PopupMenu onClose={() => setMenuOpen(false)}>
                {onEdit && <button type="button" className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-[#344054]" style={{minHeight:0}}
                  onClick={() => { setMenuOpen(false); setEditTitle(paper.title ?? ''); setEditCampus(paper.campus ?? DEFAULT_CAMPUS); setEditing(true); }}>
                  <Icon name="pencil" className="h-[18px] w-[18px] shrink-0" /> Edit
                </button>}
                {onDelete && <button type="button" className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-red-600" style={{minHeight:0}}
                  onClick={async () => { setMenuOpen(false); if (await confirmDialog('Delete this?', {danger:true, confirmLabel:'Delete'})) { setBusy(true); try { await onDelete(); } catch { showToast('Could not delete. Try again.'); } finally { setBusy(false); } } }}>
                  <Icon name="trash" className="h-[18px] w-[18px] shrink-0" /> Delete
                </button>}
              </PopupMenu>
            )}
          </span>
        )}
      </header>

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto py-2 pb-20">
        {status === 'ready' && (
          <div className="pointer-events-none fixed top-[calc(env(safe-area-inset-top)+52px)] right-4 z-20 flex justify-end">
            <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-[#e4e6e1] bg-white/90 px-1 py-0.5 shadow-[0_4px_16px_rgba(15,23,42,0.12)] backdrop-blur-md">
              <button
                type="button"
                onClick={zoomOut}
                disabled={zoom <= 0.75}
                aria-label="Zoom out"
                className="flex !h-7 !min-h-0 !w-7 items-center justify-center rounded-full !p-0 text-sm font-bold text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
              >
                −
              </button>
              <button
                type="button"
                onClick={resetZoom}
                title="Reset zoom"
                className="!h-7 !min-h-0 min-w-[40px] rounded-full !px-1.5 !py-0 text-center text-[11px] font-semibold tabular-nums text-[#172235]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                disabled={zoom >= 2.5}
                aria-label="Zoom in"
                className="flex !h-7 !min-h-0 !w-7 items-center justify-center rounded-full !p-0 text-sm font-bold text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
              >
                +
              </button>
            </div>
          </div>
        )}



        <div
          ref={containerRef}
          style={{
            // No minWidth: it silently cancelled zoom below 100%.
            // Centre only at/below 100%: auto margins on a wider
            // box centre the overflow, clipping an edge the
            // scroller cannot reach. Wider than viewport = left
            // aligned, whole page reachable by scrolling right.
            width: `${zoom * 100}%`,
            marginInline: zoom > 1 ? 0 : 'auto',
            paddingInline: 8,
            boxSizing: 'border-box',
          }}
          className="origin-top-left"
        />

        {status === 'loading' && (
          <div aria-label="Loading paper" className="mx-auto max-w-md animate-pulse space-y-2 px-1 py-2">
            <div className="h-[70vh] rounded bg-white p-5">
              <div className="mx-auto h-4 w-2/3 rounded bg-[#e7ebf2]" />
              <div className="mx-auto mt-3 h-3 w-1/2 rounded bg-[#eef0ec]" />
              <div className="mt-8 space-y-2.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-3 rounded bg-[#eef0ec]" style={{ width: `${92 - (i % 3) * 14}%` }} />
                ))}
              </div>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div role="alert" className="mx-auto max-w-sm py-10 text-center">
            <p className="text-base font-bold text-[#172235]">Could not render this paper</p>
            <p className="mt-1 text-sm text-[#667085]">Check your connection, then try again.</p>
            <button type="button" onClick={() => setRetryCount((n) => n + 1)}
              className="mt-4 min-h-12 w-full rounded-full bg-[#16336d] px-6 text-sm font-bold text-white">
              Retry
            </button>
            <a href={fileUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-11 items-center font-semibold text-[#16336d] underline">
              Open the PDF directly
            </a>
          </div>
        )}
      </div>

      {set.length > 1 && index >= 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+16px)] z-10 flex justify-center px-4">
          <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-[#e4e6e1] bg-white/90 p-0.5 shadow-[0_8px_24px_rgba(15,23,42,0.12)] backdrop-blur-md">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => onNavigate(set[index - 1])}
              aria-label="Previous paper"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
            >
              <Icon name="chevron" className="h-4 w-4 rotate-180" />
            </button>
            <span className="min-w-[64px] px-2 text-center text-xs font-semibold tabular-nums text-[#172235]">
              {index + 1} of {set.length}
            </span>
            <button
              type="button"
              disabled={index === set.length - 1}
              onClick={() => onNavigate(set[index + 1])}
              aria-label="Next paper"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#172235] transition hover:bg-black/5 active:scale-95 disabled:opacity-35"
            >
              <Icon name="chevron" className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {editing && onEdit && (
        <div className="absolute inset-x-0 bottom-0 z-30 rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+16px)] shadow-2xl">
          <label className="text-sm font-bold text-[#172235]">Title
            <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} autoFocus
              className="mt-2 w-full rounded-xl border border-[#d0d5dd] px-3 py-2.5 text-sm font-normal outline-none" />
          </label>
          {onEditCampus && (
            <div className="mt-3">
              <OverlayPicker label="Campus" value={editCampus}
                placeholder="Campus" onChange={setEditCampus}
                options={CAMPUSES.map((campus) => ({
                  value: campus.name,
                  label: `${campus.name} · ${campus.short}`,
                  dotColor: campus.color,
                }))} />
            </div>
          )}
          <div className="mt-4 flex justify-end gap-5">
            <button type="button" className="text-sm font-bold text-red-600" style={{minHeight:0}} onClick={() => setEditing(false)}>Cancel</button>
            <button type="button" disabled={busy} className="text-sm font-bold text-[#16336d]" style={{minHeight:0}}
              onClick={async () => { setBusy(true); try { await onEdit(editTitle.trim()); if (onEditCampus && editCampus !== (paper.campus ?? DEFAULT_CAMPUS)) await onEditCampus(editCampus); setEditing(false); showToast('Saved'); } catch { showToast('Could not save. Try again.'); } finally { setBusy(false); } }}>Save</button>
          </div>
        </div>
      )}
      {toast && (
        <p className="absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full bg-[#172235] px-4 py-2 text-xs font-semibold text-white shadow">
          {toast}
        </p>
      )}
    </div>
  );
}
