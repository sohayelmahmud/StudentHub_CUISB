import { useEffect, useRef, useState } from 'react';
import {
  fetchStudentHubPapers,
  type StudentHubPaper,
  type StudentHubPaperCourse,
} from '@/lib/studentHubApi';
import { Card, Icon, Skeleton } from '../shared';
import ExpandableSearch from '../shared/ExpandableSearch';
import CourseSearchPicker from '../shared/CourseSearchPicker';
import OverlayPicker from '../shared/OverlayPicker';
import { applyBookmarkToggle, fetchSavedPaperRows, fetchSavedPapers, hasSyncedBookmarks, loadBookmarks, loadPageCounts, loadPapersAllCourses, loadPapersCampusFilter, loadPendingSaved, markBookmarksSynced, savePapersAllCourses, savePapersCampusFilter, setLocalBookmarks, setPendingSaved, setSavedPaper } from './paperStore';
import { ACCOUNT_CHANGE_EVENT, GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { mergeSavedPapers } from '../../../shared/savedPapers';
import { CUI_BCS_COURSES } from '@shared/cuiCourses';
import { searchNotesCourses } from '@shared/materials';
import { CAMPUSES, DEFAULT_CAMPUS, campusColor, campusShort, paperMatchesCampus, type CampusFilter } from '@shared/campuses';

export { loadRecentPapers, rememberRecentPaper } from './paperStore';

const TYPE_ORDER = ['Final', 'Mid', 'Quiz'] as const;

function termRank(term: string): number {
  const m = term.match(/^([A-Z]{2})(\d{2})$/);
  if (!m) return 0;
  return Number(m[2]) * 2 + (m[1] === 'FA' ? 1 : 0);
}

function normalizeType(type: string): string {
  if (type === 'Terminal') return 'Final';
  return type;
}

// Every type actually present (Assignment etc. too), known types
// first in TYPE_ORDER, extras after — so segment/card counts sum
// to the paper total instead of silently dropping extra types.
function presentTypes(papers: StudentHubPaper[]): string[] {
  const present = new Set(papers.map((p) => normalizeType(p.type)));
  return [
    ...TYPE_ORDER.filter((type) => present.has(type)),
    ...[...present].filter((type) => !(TYPE_ORDER as readonly string[]).includes(type)).sort(),
  ];
}

const TYPE_BADGE: Record<string, string> = {
  Quiz: 'bg-emerald-100 text-emerald-800', Mid: 'bg-blue-100 text-blue-800', Final: 'bg-purple-100 text-purple-800',
};
// Thumbnails are capped three ways so scrolling a long papers list
// cannot download/render everything at once on a phone: at most 2
// renders in flight, at most 60 JPEGs kept (oldest evicted), and the
// fetch is no-store so the service worker does not permanently cache
// a full PDF just because its thumbnail scrolled past. Only opening
// a paper caches the file (bounded, cleared on logout/account change).
const THUMB_CACHE_MAX = 60;
const THUMB_CONCURRENCY = 2;
const thumbCache = new Map<number, string>();
const thumbInflight = new Map<number, Promise<string | null>>();
let thumbActive = 0;
const thumbWaiters: Array<() => void> = [];
if (typeof window !== 'undefined') {
  window.addEventListener(ACCOUNT_CHANGE_EVENT, () => thumbCache.clear());
}

function cacheThumb(id: number, url: string) {
  thumbCache.delete(id);
  thumbCache.set(id, url);
  while (thumbCache.size > THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === undefined) break;
    thumbCache.delete(oldest);
  }
}

async function thumbSlot(): Promise<() => void> {
  if (thumbActive < THUMB_CONCURRENCY) {
    thumbActive += 1;
  } else {
    // Slot is handed over on release, so the count stays the same.
    await new Promise<void>((resolve) => thumbWaiters.push(resolve));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = thumbWaiters.shift();
    if (next) next();
    else thumbActive -= 1;
  };
}

function loadThumb(id: number): Promise<string | null> {
  const cached = thumbCache.get(id);
  if (cached) return Promise.resolve(cached);
  const existing = thumbInflight.get(id);
  if (existing) return existing;
  const task = (async (): Promise<string | null> => {
    const release = await thumbSlot();
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    try {
      const pdfjs = await import('pdfjs-dist');
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const response = await fetch(`/api/studenthub/papers/${id}/file`, { cache: 'no-store' });
      if (!response.ok) return null;
      const data = await response.arrayBuffer();
      const task = pdfjs.getDocument({ data });
      loadingTask = task;
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 236 / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width; canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      const url = canvas.toDataURL('image/jpeg', 0.72);
      cacheThumb(id, url);
      return url;
    } catch {
      return null; // keep icon fallback
    } finally {
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
      release();
      thumbInflight.delete(id);
    }
  })();
  thumbInflight.set(id, task);
  return task;
}

function PaperThumb({ paper }: { paper: StudentHubPaper }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(thumbCache.get(paper.id) ?? null);
  useEffect(() => {
    if (src || !ref.current) return;
    let cancelled = false;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      void loadThumb(paper.id).then((url) => {
        if (!cancelled && url) setSrc(url);
      });
    }, { rootMargin: '200px' });
    io.observe(ref.current);
    return () => { cancelled = true; io.disconnect(); };
  }, [paper.id, src]);
  return (
    <div ref={ref} className="flex h-[104px] w-full items-start justify-center overflow-hidden bg-white">
      {src
        ? <img src={src} alt="" className="w-full object-cover object-top" />
        : <Icon name="book" className="mt-9 h-6 w-6 text-[#16336d]" />}
    </div>
  );
}

function PaperSquare({ paper, onOpen, showCourse, bookmarked, onBookmark, pages }: {
  paper: StudentHubPaper; onOpen: (p: StudentHubPaper) => void; showCourse?: boolean;
  bookmarked: boolean; onBookmark?: (p: StudentHubPaper) => void; pages?: number;
}) {
  const type = normalizeType(paper.type);
  return (
    <div className="relative w-full min-w-[104px] shrink-0 snap-start overflow-hidden rounded-xl border border-[#d7e0f2] bg-white">
      <button type="button" onClick={() => onOpen(paper)} className="block w-full text-left">
        {/* Campus tag on the thumbnail bottom-left, under the
            type tag (Jim, 29 Dec 2026); version rides with it. */}
        <span className="relative block">
          <PaperThumb paper={paper} />
          <span className="absolute bottom-1 left-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white"
            style={{ backgroundColor: campusColor(paper.campus) }}>
            {campusShort(paper.campus)}{(paper.version ?? 1) > 1 ? ` · v${paper.version}` : ''}
          </span>
        </span>
        <span className="block px-2 py-1.5">
          <span className="flex items-center justify-between gap-1">
            <span className="min-w-0 break-words text-[13px] font-bold leading-snug text-[#172235]">
              {showCourse ? paper.courseCode : paper.term}{paper.title && !/solution|solved|solve|lab/i.test(paper.title) ? ` · ${paper.title}` : ''}
            </span>
            <span className="flex shrink-0 gap-1">
              {/solution|solved|solve/i.test(paper.title ?? '') && <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">Solved</span>}
              {/lab/i.test(paper.title ?? '') && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">Lab</span>}
            </span>
          </span>
          <span className="block min-h-[15px] truncate text-[11px] leading-[15px] text-[#667085]">
            {[showCourse ? paper.term : null,
              pages ? `${pages}p` : null].filter(Boolean).join(' - ')}
          </span>
        </span>
      </button>
      <span className={`absolute left-1 top-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${TYPE_BADGE[type] ?? 'bg-gray-100 text-gray-700'}`}>{type}</span>
      {onBookmark && <button type="button" aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark paper'} onClick={() => onBookmark(paper)}
        className={`absolute right-0 top-0 flex h-10 w-10 items-center justify-center bg-transparent text-sm drop-shadow ${bookmarked ? 'text-amber-500' : 'text-[#344054]'}`}
        style={{ minHeight: 40, minWidth: 40 }}><Icon name="bookmark" className={`h-5 w-5 ${bookmarked ? 'fill-current' : ''}`} strokeWidth={2.2} /></button>}
    </div>
  );
}

function PaperRow({ papers, onOpen, showCourse, bookmarks, onBookmark, pageCounts, grid }: {
  papers: StudentHubPaper[]; onOpen: (p: StudentHubPaper, set: StudentHubPaper[]) => void; showCourse?: boolean;
  bookmarks: number[]; onBookmark?: (p: StudentHubPaper) => void; pageCounts: Record<number, number>; grid?: boolean;
}) {
  return (
    <div className={grid ? 'grid grid-cols-3 gap-2 pb-1' : '-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'}>
      {papers.map((paper) => (
        <PaperSquare key={paper.id} paper={paper} onOpen={(p) => onOpen(p, papers)} showCourse={showCourse}
          bookmarked={bookmarks.includes(paper.id)} onBookmark={onBookmark} pages={pageCounts[paper.id]} />
      ))}
    </div>
  );
}

function SegmentedPapers({ papers, onOpen, bookmarks, onBookmark, pageCounts }: {
  papers: StudentHubPaper[];
  onOpen: (p: StudentHubPaper, set: StudentHubPaper[]) => void;
  bookmarks: number[]; onBookmark?: (p: StudentHubPaper) => void; pageCounts: Record<number, number>;
}) {
  const available = presentTypes(papers);
  const [active, setActive] = useState<string>(available[0] ?? 'Final');
  const activeType = available.includes(active) ? active : available[0];
  const list = papers.filter((p) => normalizeType(p.type) === activeType).sort((a, b) => termRank(b.term) - termRank(a.term));
  return (
    <div className="py-1.5">
      {available.length > 1 && (<div className="mb-2 flex gap-1 rounded-full bg-[#eef0ec] p-1">
        {available.map((type) => {
          const n = papers.filter((p) => normalizeType(p.type) === type).length;
          return (
            <button key={type} type="button" onClick={() => setActive(type)}
              className={`min-w-0 flex-auto truncate whitespace-nowrap rounded-full px-2 py-1.5 text-xs font-semibold ${activeType === type ? 'bg-white text-[#172235] shadow-sm' : 'text-[#667085]'}`}
              style={{ minHeight: 0 }}>
              {type} {n}
            </button>
          );
        })}
      </div>)}
      <PaperRow grid papers={list} onOpen={onOpen} bookmarks={bookmarks} onBookmark={onBookmark} pageCounts={pageCounts} />
    </div>
  );
}

function CourseCard({
  code,
  name,
  papers,
  expanded,
  onToggle,
  onOpen,
  bookmarks,
  onBookmark,
  pageCounts,
  isAdmin,
  onUploadClick,
  knownCount,
}: {
  code: string;
  name?: string;
  papers: StudentHubPaper[] | null;
  expanded: boolean;
  onToggle: () => void;
  onOpen: (p: StudentHubPaper, set: StudentHubPaper[]) => void;
  bookmarks: number[]; onBookmark?: (p: StudentHubPaper) => void;
  pageCounts: Record<number, number>; isAdmin?: boolean; onUploadClick?: () => void; knownCount?: number; mine?: boolean;
}) {
  // Other-course cards know their count from the catalogue response
  // before their papers are fetched; show it instead of no count.
  const count = papers?.length ?? knownCount;
  const typeCounts = presentTypes(papers ?? []).map((type) => ({ type, n: papers?.filter((p) => normalizeType(p.type) === type).length ?? 0 })).filter((x) => x.n > 0);
  return (
    <Card flush className="overflow-hidden">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className={`flex w-full items-center gap-3 px-3 py-3 text-left transition-colors duration-300 ${expanded ? 'bg-[#16336d] text-white' : 'hover:bg-[#fafbf9]'}`}
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#e8edf7] text-[#16336d]">
          <Icon name="book" className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block break-words text-sm font-semibold leading-snug ${expanded ? 'text-white' : 'text-[#172235]'}`}>
            {code}
            {name ? <span> · {name}</span> : null}
          </span>
          <span className={`mt-0.5 block text-xs ${expanded ? 'text-white/85' : 'text-[#667085]'}`}>
            {typeCounts.length ? typeCounts.map((x) => `${x.type} ${x.n}`).join(' · ') : count === undefined ? 'Tap to view papers' : count > 0 ? `${count} ${count === 1 ? 'paper' : 'papers'}` : 'No papers yet'}
          </span>
        </span>
        <Icon name="chevron" className={`h-4 w-4 shrink-0 transition ${expanded ? 'rotate-90 text-white' : 'text-[#98a2b3]'}`} />
      </button>
      {expanded && (
        <div className="border-t border-[#eef0ec] px-3 py-2">
          {papers === null ? (
            <Skeleton rows={1} card />
          ) : papers.length === 0 ? (
            <div className="py-2 text-xs text-[#667085]">
              <p>No papers yet for {code}.</p>
              {isAdmin && onUploadClick && (
                <button type="button" onClick={onUploadClick} className="mt-1.5 rounded-full bg-[#16336d] px-3 py-1 text-xs font-semibold text-white">Upload a paper</button>
              )}
            </div>
          ) : (
            <SegmentedPapers papers={papers} onOpen={onOpen} bookmarks={bookmarks} onBookmark={onBookmark} pageCounts={pageCounts} />
          )}
        </div>
      )}
    </Card>
  );
}

export default function PapersPage({
  papers,
  allCourses,
  myCourses,
  recent,
  onOpenPaper,
  isAdmin,
  canBookmark,
  userId,
  openCourse,
  onUploaded,
}: {
  papers: StudentHubPaper[];
  allCourses: StudentHubPaperCourse[];
  myCourses: { code: string; name: string }[];
  recent: StudentHubPaper[];
  onOpenPaper: (p: StudentHubPaper, set: StudentHubPaper[]) => void;
  isAdmin?: boolean;
  canBookmark?: boolean;
  userId?: string | null;
  openCourse?: { code: string; signal: number } | null;
  onUploaded?: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploading, setUploading] = useState(false);
  // Staged only (Jim, 27 Dec 2026): selecting shows the files,
  // nothing uploads until the final Upload click.
  const [stagedFiles, setStagedFiles] = useState<File[]>([]);
  // Upload form (Jim, 28 Dec 2026): pick course/season/year/type/
  // extra instead of renaming the file; bulk-by-filename stays.
  const [showForm, setShowForm] = useState(false);
  const [formCourse, setFormCourse] = useState('');
  const [formCourseName, setFormCourseName] = useState('');
  const [formSeason, setFormSeason] = useState<'FA' | 'SP'>('FA');
  const [formYear, setFormYear] = useState(String(new Date().getFullYear()));
  const [formType, setFormType] = useState<'Mid' | 'Final' | 'Quiz'>('Final');
  const [formQuizNo, setFormQuizNo] = useState('');
  const [formExtra, setFormExtra] = useState<'' | 'Solved' | 'Lab'>('');
  const [formExtraText, setFormExtraText] = useState('');
  // Campus picker (Jim, 29 Dec 2026): Islamabad preselected, so
  // the common upload needs no extra tap.
  const [formCampus, setFormCampus] = useState<string>(DEFAULT_CAMPUS);
  const handleFiles = async () => {
    const files = stagedFiles;
    if (files.length === 0) return;
    setUploading(true);
    setUploadMsg('');
    try {
      const form = new FormData();
      for (const file of files) form.append('files', file);
      if (showForm) {
        form.append('courseCode', formCourse);
        form.append('season', formSeason);
        form.append('year', formYear);
        form.append('type', formType);
        if (formType === 'Quiz' && formQuizNo) form.append('quizNo', formQuizNo);
        if (formExtra) form.append('extra', formExtra);
        if (formExtraText.trim()) form.append('extraText', formExtraText.trim());
        form.append('campus', formCampus);
      }
      const res = await fetch('/api/admin/papers/upload', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({})) as { results?: { file: string; ok: boolean; message: string }[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `Upload failed (HTTP ${res.status}).`);
      const ok = data.results?.filter((r) => r.ok).length ?? 0;
      const bad = data.results?.filter((r) => !r.ok) ?? [];
      setUploadMsg(`${ok} uploaded${bad.length ? ` · skipped: ${bad.map((b) => `${b.file} (${b.message})`).join(', ')}` : ''}`);
      if (ok > 0) { setFetched({}); setShowForm(false); onUploaded?.(); }
    } catch (e) {
      setUploadMsg(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
      setStagedFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };
  // Visible feedback before the native picker opens, so a tap is
  // never a silent no-op; cancelling the picker says so too.
  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const onCancel = () => setUploadMsg('No file chosen.');
    input.addEventListener('cancel', onCancel);
    return () => input.removeEventListener('cancel', onCancel);
  }, [isAdmin]);
  const openPicker = () => { setShowForm(true); setUploadMsg(''); };
  const openBulkPicker = () => {
    setShowForm(false);
    setUploadMsg('Choose PDF files named CODE-TERM-TYPE.pdf (e.g. CSC241-FA25-Final.pdf).');
    fileInputRef.current?.click();
  };
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    if (openCourse?.code) setExpanded(openCourse.code.toUpperCase());
  }, [openCourse]);
  const scope = userId ?? null;
  const [bookmarks, setBookmarks] = useState<number[]>(() => loadBookmarks(scope));
  useEffect(() => { setBookmarks(loadBookmarks(scope)); }, [scope]);
  useEffect(() => {
    if (!canBookmark || !scope) return;
    let cancelled = false;
    const syncBookmarks = () => {
    void fetchSavedPapers(scope).then(async (saved) => {
      if (!saved || cancelled) return;
      // Re-read local/pending after fetch: an unbook made while the
      // fetch was in flight is in pending and must win over stale saved.
      const pending = loadPendingSaved(scope);
      const firstSync = !hasSyncedBookmarks(scope);
      // Guest bookmarks merge only through the explicit guest-merge
      // choice, never silently on first sync.
      const local = loadBookmarks(scope);
      const { merged, toSaveUp } = mergeSavedPapers(saved, local, pending, !firstSync);
      for (const id of toSaveUp) await setSavedPaper(id, true, scope);
      for (const [id, on] of Object.entries(pending)) {
        const result = await setSavedPaper(Number(id), on, scope);
        if (result === on && loadPendingSaved(scope)[Number(id)] === on) setPendingSaved(Number(id), null, scope);
      }
      if (cancelled) return;
      // Refetch before settling: a toggle during the awaits above may
      // already be confirmed + pending cleared, so settling from the
      // stale `merged` would resurrect an unbooked paper locally.
      const fresh = await fetchSavedPapers(scope);
      if (cancelled) return;
      const final = mergeSavedPapers(fresh ?? merged, loadBookmarks(scope), loadPendingSaved(scope), true).merged;
      setBookmarks(final); setLocalBookmarks(final, scope); markBookmarksSynced(scope);
    });
    };
    syncBookmarks();
    const onMerged = () => { setBookmarks(loadBookmarks(scope)); syncBookmarks(); };
    window.addEventListener(GUEST_MERGED_EVENT, onMerged);
    window.addEventListener('online', syncBookmarks);
    return () => {
      cancelled = true;
      window.removeEventListener(GUEST_MERGED_EVENT, onMerged);
      window.removeEventListener('online', syncBookmarks);
    };
  }, [canBookmark, scope]);
  const [pageCounts] = useState<Record<number, number>>(() => loadPageCounts(scope));
  const [toast, setToast] = useState('');
  const handleBookmark = (paper: StudentHubPaper) => {
    const on = applyBookmarkToggle(paper.id, canBookmark ? scope : null, bookmarks.includes(paper.id));
    setBookmarks(loadBookmarks(scope));
    setToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
    window.setTimeout(() => setToast(''), 1800);
  };
  // Restored as left (Jim, 29 Dec 2026): refresh keeps the toggle,
  // and the effect below loads the other courses when it restores ON.
  // Tri-state (#54): storedAll null = never toggled; the effective
  // showAll is derived below once my papers/catalogue are known.
  const [storedAll, setStoredAll] = useState(() => loadPapersAllCourses(userId ?? null));
  useEffect(() => { setStoredAll(loadPapersAllCourses(userId ?? null)); }, [userId]);
  // Campus filter (Jim, 29 Dec 2026): All, or one campus; the
  // course dropdowns then show only that campus's papers.
  // Remembered per account like the All courses toggle.
  const [campusFilter, setCampusFilter] = useState<CampusFilter>(() => loadPapersCampusFilter(userId ?? null));
  useEffect(() => { setCampusFilter(loadPapersCampusFilter(userId ?? null)); }, [userId]);
  const [courseQuery, setCourseQuery] = useState('');
  const [courseSearchOpen, setCourseSearchOpen] = useState(false);
  const [view, setView] = useState<'courses' | 'saved' | 'recent'>('courses');
  const [savedRows, setSavedRows] = useState<StudentHubPaper[]>([]);
  useEffect(() => {
    if (view !== 'saved' || !scope) return;
    let cancelled = false;
    void fetchSavedPaperRows(scope).then((rows) => {
      if (!cancelled && rows) setSavedRows(rows as StudentHubPaper[]);
    });
    return () => { cancelled = true; };
  }, [view, scope, bookmarks.length]);
  // Saved shows every bookmark, not only current-course papers:
  // union the by-course list, recent and the server's saved rows.
  const savedPapers = [...papers, ...recent, ...savedRows]
    .filter((paper, index, all) => bookmarks.includes(paper.id)
      && all.findIndex((other) => other.id === paper.id) === index);
  const [fetched, setFetched] = useState<Record<string, StudentHubPaper[]>>({});

  const myCodes = myCourses.map((c) => c.code.toUpperCase());
  const inCampus = (list: StudentHubPaper[]) =>
    list.filter((paper) => paperMatchesCampus(paper.campus, campusFilter));
  const myWithPapers = myCourses.filter((c) =>
    papers.some((p) => p.courseCode === c.code.toUpperCase()
      && paperMatchesCampus(p.campus, campusFilter)),
  );
  const otherCourses = allCourses.filter((c) => !myCodes.includes(c.courseCode));
  // Campus-filtered other courses: the catalogue carries per-campus
  // counts, so a course with none of that campus hides at once,
  // before its papers load. An old cached catalogue without
  // campusCounts keeps the course until its papers arrive and
  // settle it (fetched below when All is on).
  const campusCountFor = (course: StudentHubPaperCourse): number | null =>
    campusFilter === 'All' ? course.count
      : course.campusCounts ? course.campusCounts[campusFilter] ?? 0
        : fetched[course.courseCode] ? inCampus(fetched[course.courseCode]).length
          : null;
  const visibleOtherCourses = otherCourses.filter((c) => (campusCountFor(c) ?? 1) > 0);
  // Effective toggle (#54): an explicit stored choice always wins;
  // never toggled + catalogue loaded + no own papers (no section
  // picked, or my courses have none) auto-ons so the page is never
  // a blank "YOUR COURSES · 0". Derived only, never persisted —
  // tapping it off from auto-on saves an explicit false. Papers
  // and allCourses arrive together, so a non-empty catalogue also
  // means myWithPapers is settled (no auto-on flash beforehand).
  const showAll = storedAll ?? (allCourses.length > 0 && myWithPapers.length === 0);
  // All-courses search like Notes: my courses are searchable too
  // (marked Your course), pool deduped by code so a course never
  // shows twice; counts come from the catalogue / my papers.
  const courseResults = courseQuery.trim()
    ? searchNotesCourses(
      myCourses,
      CUI_BCS_COURSES,
      visibleOtherCourses.map((c) => ({
        code: c.courseCode,
        name: c.courseName ?? CUI_BCS_COURSES.find((x) => x.code === c.courseCode)?.name ?? c.courseCode,
      })),
      courseQuery,
    ).filter((course) => campusFilter === 'All'
      // Searching under a campus filter: only courses that
      // actually have that campus's papers, mine included.
      || (course.mine
        ? papers.some((p) => p.courseCode === course.code
          && paperMatchesCampus(p.campus, campusFilter))
        : visibleOtherCourses.some((c) => c.courseCode === course.code)))
    : [];
  const knownCountFor = (code: string, mine: boolean) => mine
    ? inCampus(papers.filter((p) => p.courseCode === code)).length
    : (() => {
      const course = allCourses.find((c) => c.courseCode === code);
      return course ? campusCountFor(course) ?? course.count : 0;
    })();

  // All courses on: load every other course's papers in one
  // request so counts/type counts are real at once, not fetched
  // card by card on expand (Jim, 28 Dec 2026).
  const loadAllOtherCourses = () => {
    const codes = otherCourses.map((c) => c.courseCode);
    if (codes.length === 0) return;
    // Server caps codes at 30 per request; chunk so no course
    // is silently left unloaded.
    for (let i = 0; i < codes.length; i += 30) {
      const chunk = codes.slice(i, i + 30);
      void fetchStudentHubPapers(chunk)
        .then((r) => setFetched((prev) => {
          const next = { ...prev };
          for (const code of chunk) next[code] = r.papers.filter((paper) => paper.courseCode === code);
          return next;
        }))
        .catch(() => {});
    }
  };

  // Restored/auto ON (or the catalogue arriving after restore):
  // load every other course once per code set, same as tapping it on.
  const allLoadedFor = useRef('');
  useEffect(() => {
    if (!showAll) { allLoadedFor.current = ''; return; }
    const codesKey = otherCourses.map((c) => c.courseCode).join(',');
    if (!codesKey || allLoadedFor.current === codesKey) return;
    allLoadedFor.current = codesKey;
    loadAllOtherCourses();
    // loadAllOtherCourses reads otherCourses, covered by codesKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAll, otherCourses]);

  const toggle = (code: string) => {
    if (expanded === code) {
      setExpanded(null);
      return;
    }
    setExpanded(code);
    if (!myCodes.includes(code) && !fetched[code]) {
      void fetchStudentHubPapers([code])
        .then((r) => setFetched((prev) => ({ ...prev, [code]: r.papers })))
        .catch(() => setFetched((prev) => ({ ...prev, [code]: [] })));
    }
  };
  const courseCard = (code: string, name: string | undefined, mine: boolean) => (
    <CourseCard
      key={code}
      code={code}
      name={name}
      mine={mine}
      knownCount={knownCountFor(code, mine)}
      papers={mine ? inCampus(papers.filter((p) => p.courseCode === code)) : fetched[code] ? inCampus(fetched[code]) : null}
      expanded={expanded === code}
      onToggle={() => toggle(code)}
      onOpen={onOpenPaper}
      bookmarks={bookmarks} onBookmark={canBookmark ? handleBookmark : undefined} pageCounts={pageCounts}
      isAdmin={isAdmin} onUploadClick={openPicker}
    />
  );

  return (
    <main>
      <header className="mb-4">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#172235]">Past papers</h1>
        <div className="flex shrink-0 items-center gap-2">
          {canBookmark && (
            <button type="button" aria-label="Saved papers" onClick={() => setView(view === 'saved' ? 'courses' : 'saved')}
              className={`relative flex h-9 w-9 items-center justify-center ${view === 'saved' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
              <Icon name="bookmark" className="h-[21px] w-[21px]" strokeWidth={2.2} />
              {bookmarks.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold text-white">{bookmarks.length}</span>}
            </button>
          )}
          {recent.length > 0 && (
            <button type="button" aria-label="Recently opened" onClick={() => setView(view === 'recent' ? 'courses' : 'recent')}
              className={`flex h-9 w-9 items-center justify-center ${view === 'recent' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
              <Icon name="clock" className="h-[21px] w-[21px]" strokeWidth={2.2} />
            </button>
          )}
          {isAdmin && (
            <>
              <input ref={fileInputRef} id="papers-upload-input" type="file" accept="application/pdf" multiple className="peer sr-only"
                onChange={(e) => { const picked = e.target.files ? [...e.target.files] : []; setStagedFiles(showForm ? picked.slice(0, 1) : picked); setUploadMsg(''); }} />
              <button type="button" disabled={uploading} onClick={openPicker}
                className="shrink-0 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#102958] disabled:opacity-60" style={{ minHeight: 0 }}>
                {uploading ? 'Uploading…' : 'Upload'}
              </button>
            </>
          )}
        </div>
        </div>
      </header>
      {toast && <p className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">{toast}</p>}
      {uploadMsg && <p className="mb-3 rounded-md bg-[#f2f6fd] px-3 py-2 text-xs text-[#344054]">{uploadMsg}</p>}
      {isAdmin && showForm && (
        <div className="mb-3 space-y-2.5 rounded-xl border border-[#dce4f2] bg-white px-3 py-3">
          <CourseSearchPicker value={formCourse} valueName={formCourseName}
            onChange={(code, name) => { setFormCourse(code); setFormCourseName(name); }} />
          <div className="flex gap-1 rounded-full bg-[#eef0ec] p-1">
            {(['FA', 'SP'] as const).map((season) => (
              <button key={season} type="button" onClick={() => setFormSeason(season)}
                className={`flex-1 rounded-full px-2 py-1.5 text-xs font-semibold ${formSeason === season ? 'bg-white text-[#172235] shadow-sm' : 'text-[#667085]'}`} style={{ minHeight: 0 }}>
                {season === 'FA' ? 'Fall' : 'Spring'}
              </button>
            ))}
            <input value={formYear} onChange={(e) => setFormYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
              inputMode="numeric" aria-label="Year" placeholder="Year"
              className="w-20 rounded-full bg-white px-3 py-1.5 text-center text-xs font-semibold text-[#172235] outline-none" style={{ minHeight: 0 }} />
          </div>
          <div className="flex gap-1 rounded-full bg-[#eef0ec] p-1">
            {(['Mid', 'Final', 'Quiz'] as const).map((type) => (
              <button key={type} type="button" onClick={() => setFormType(type)}
                className={`flex-1 rounded-full px-2 py-1.5 text-xs font-semibold ${formType === type ? 'bg-white text-[#172235] shadow-sm' : 'text-[#667085]'}`} style={{ minHeight: 0 }}>{type}</button>
            ))}
            {formType === 'Quiz' && (
              <input value={formQuizNo} onChange={(e) => setFormQuizNo(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))}
                inputMode="numeric" aria-label="Quiz number" placeholder="No."
                className="w-16 rounded-full bg-white px-3 py-1.5 text-center text-xs font-semibold text-[#172235] outline-none" style={{ minHeight: 0 }} />
            )}
          </div>
          <div className="flex gap-1 rounded-full bg-[#eef0ec] p-1">
            {([['', 'Extra: none'], ['Solved', 'Solved'], ['Lab', 'Lab']] as const).map(([extra, label]) => (
              <button key={label} type="button" onClick={() => setFormExtra(extra)}
                className={`flex-1 rounded-full px-2 py-1.5 text-xs font-semibold ${formExtra === extra ? 'bg-white text-[#172235] shadow-sm' : 'text-[#667085]'}`} style={{ minHeight: 0 }}>{label}</button>
            ))}
          </div>
          <OverlayPicker label="Campus" plain hideLabel value={formCampus}
            placeholder="Campus" onChange={setFormCampus}
            options={CAMPUSES.map((campus) => ({
              value: campus.name,
              label: `${campus.name} · ${campus.short}`,
              dotColor: campus.color,
            }))} />
          <input value={formExtraText} onChange={(e) => setFormExtraText(e.target.value)}
            aria-label="Extra title, e.g. teacher name" placeholder="Extra title (teacher name, optional)"
            className="w-full rounded-xl border border-[#dce4f2] px-3 py-2 text-sm text-[#172235] outline-none" style={{ minHeight: 0 }} />
          <div className="flex items-center gap-2">
            <label htmlFor="papers-upload-input"
              className="cursor-pointer rounded-full bg-[#e8edf7] px-4 py-2 text-xs font-bold text-[#16336d]">
              {stagedFiles.length ? 'Change PDF' : 'Choose PDF'}
            </label>
            <button type="button" onClick={() => { setShowForm(false); setStagedFiles([]); }}
              className="rounded-full px-3 py-2 text-xs font-bold text-red-600" style={{ minHeight: 0 }}>Cancel</button>
            <button type="button" onClick={openBulkPicker}
              className="ml-auto text-xs font-semibold text-[#667085]" style={{ minHeight: 0 }}>Bulk by filename</button>
          </div>
        </div>
      )}
      {stagedFiles.length > 0 && (
        <div className="mb-3 rounded-xl border border-[#dce4f2] bg-white px-3 py-2.5">
          {stagedFiles.map((f) => (
            <p key={f.name} className="truncate text-xs font-semibold text-[#344054]">{f.name}</p>
          ))}
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={uploading || (showForm && (!formCourse || formYear.length !== 4))} onClick={() => void handleFiles()}
              className="rounded-full bg-[#16336d] px-4 py-2 text-xs font-bold text-white disabled:opacity-50" style={{ minHeight: 0 }}>
              {uploading ? 'Uploading…' : `Upload ${stagedFiles.length} ${stagedFiles.length === 1 ? 'file' : 'files'}`}
            </button>
            <button type="button" disabled={uploading} onClick={() => setStagedFiles([])}
              className="rounded-full px-3 py-2 text-xs font-bold text-red-600" style={{ minHeight: 0 }}>Remove</button>
          </div>
        </div>
      )}

      {view !== 'courses' && (
        <section className="mb-4">
          {(view === 'saved' ? savedPapers : recent).length ? (
            <PaperRow grid papers={view === 'saved' ? savedPapers : recent} onOpen={onOpenPaper} showCourse bookmarks={bookmarks} onBookmark={canBookmark ? handleBookmark : undefined} pageCounts={pageCounts} />
          ) : (
            <p className="rounded-md bg-[#f2f6fd] px-3 py-2.5 text-sm text-[#344054]">Nothing saved yet. Tap the bookmark on a paper.</p>
          )}
        </section>
      )}


      {view === 'courses' && (
        <section className="mb-4">
          {/* Campus filter (Jim, 29 Dec 2026): own row above the
              YOUR COURSES / All courses row, picker right. */}
          <div className="mb-1 flex items-center justify-between gap-3">
            <span className="text-xs font-bold text-[#16336d]">Campus</span>
            <div className="w-48 shrink-0">
              <OverlayPicker label="Campus filter" plain hideLabel value={campusFilter}
                placeholder="All campuses"
                onChange={(value) => {
                  const next = value as CampusFilter;
                  setCampusFilter(next);
                  savePapersCampusFilter(userId ?? null, next);
                }}
                options={[
                  { value: 'All', label: 'All campuses' },
                  ...CAMPUSES.map((campus) => ({
                    value: campus.name,
                    label: `${campus.name} · ${campus.short}`,
                    dotColor: campus.color,
                  })),
                ]} />
            </div>
          </div>
          <div className="relative mb-1.5 flex items-center justify-between gap-3">
            <h2 className="text-xs font-semibold tracking-wide text-[#667085]">YOUR COURSES · {myWithPapers.length}</h2>
            <span className="flex items-center gap-2">
              {showAll && (
                <ExpandableSearch open={courseSearchOpen} value={courseQuery}
                  onOpenChange={setCourseSearchOpen} onChange={setCourseQuery}
                  placeholder="Search courses…" label="Search courses"
                  expandedWidth="min(720px, calc(100vw - 40px))"
                  className="absolute top-1/2 z-10 -translate-y-1/2"
                  style={{ right: courseSearchOpen ? 0 : 132 }} />
              )}
              <span className="text-xs font-bold text-[#16336d]">All courses</span>
              <button
                type="button"
                role="switch"
                aria-checked={showAll}
                aria-label="All courses"
                onClick={() => {
                  const next = !showAll;
                  if (next) loadAllOtherCourses();
                  setStoredAll(next);
                  savePapersAllCourses(userId ?? null, next);
                  setCourseQuery('');
                }}
                className={`notes-all-toggle relative h-7 w-12 shrink-0 rounded-full transition-colors ${showAll ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                style={{ minHeight: 0, minWidth: 0 }}
              >
                <span className={`notes-all-toggle-knob absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ${showAll ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </span>
          </div>
          {/* While searching, my courses step aside so results sit
              right under the search box (same as Notes). */}
          {!courseQuery.trim() && myWithPapers.length > 0 && (
            <div className="space-y-2">
              {myWithPapers.map((course) => courseCard(course.code.toUpperCase(), course.name, true))}
            </div>
          )}
          {showAll && !courseQuery.trim() && (
            visibleOtherCourses.length > 0 ? (
              <div className={`space-y-2 ${myWithPapers.length > 0 ? 'mt-2' : ''}`}>
                {visibleOtherCourses.map((course) => courseCard(
                  course.courseCode,
                  course.courseName ?? CUI_BCS_COURSES.find((c) => c.code === course.courseCode)?.name,
                  false,
                ))}
              </div>
            ) : (
              <p className={`rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085] ${myWithPapers.length > 0 ? 'mt-2' : ''}`}>
                {campusFilter === 'All'
                  ? 'No other courses have papers yet. Search to browse all courses.'
                  : `No ${campusShort(campusFilter)} papers in other courses yet.`}
              </p>
            )
          )}
          {showAll && courseQuery.trim() && (
            courseResults.length > 0 ? (
              <div className="space-y-2">
                {courseResults.map((course) => courseCard(course.code, course.name, course.mine))}
              </div>
            ) : (
              <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
                No matching courses.
              </p>
            )
          )}
        </section>
      )}

      {/* Explicit off with nothing of mine but others to browse:
          say so instead of a blank page under YOUR COURSES · 0. */}
      {view === 'courses' && campusFilter !== 'All' && !courseQuery.trim()
        && myWithPapers.length === 0 && (!showAll || visibleOtherCourses.length === 0) && (
        <p className="rounded-md bg-[#f2f6fd] px-3 py-2.5 text-sm text-[#344054]">
          No {campusShort(campusFilter)} papers yet{showAll ? '' : ' in your courses. Turn on All courses to browse everything'}.
        </p>
      )}
      {view === 'courses' && campusFilter === 'All' && storedAll === false && myWithPapers.length === 0 && otherCourses.length > 0 && (
        <p className="rounded-md bg-[#f2f6fd] px-3 py-2.5 text-sm text-[#344054]">
          No papers in your courses yet. Turn on All courses to browse everything.
        </p>
      )}
      {view === 'courses' && campusFilter === 'All' && !showAll && myWithPapers.length === 0 && otherCourses.length === 0 && (
        <p className="rounded-md bg-[#f2f6fd] px-3 py-2.5 text-sm text-[#344054]">
          No past papers yet.
        </p>
      )}
    </main>
  );
}
