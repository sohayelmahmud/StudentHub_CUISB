import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  MATERIAL_KINDS, canManageMaterials, materialIsOpenable, searchNotesCourses, type Material, type MaterialKind } from '@shared/materials';
import { CUI_BCS_COURSES } from '@shared/cuiCourses';
import { mergeSavedPapers } from '@shared/savedPapers';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { Card, Icon } from '../shared';
import { kindLabel } from '../feed/FeedPost';
import CourseMaterials, { MaterialRow } from './CourseMaterials';
import ExpandableSearch from '../shared/ExpandableSearch';
import {
  applyMaterialBookmarkToggle, fetchCourseMaterials,
  fetchMaterialCounts, fetchRecentMaterials, fetchSavedMaterials, forgetMaterialBookmark, loadCachedCounts, saveCachedCounts,
  forgetRecentMaterial, hasSyncedMaterialBookmarks, loadCachedMaterials,
  loadMaterialBookmarks, loadPendingMaterialSaved,
  loadNotesAllCourses, loadRecentMaterials, markMaterialBookmarksSynced, materialFileUrl,
  saveNotesAllCourses,
  rememberRecentMaterial,
  saveCachedMaterials, saveRecentMaterials,
  setLocalMaterialBookmarks, setPendingMaterialSaved,
  setSavedMaterial, deleteMaterial, updateMaterial, type MaterialCourseCounts,
} from './materialStore';

const PaperViewer = lazy(() => import('../papers/PaperViewer'));

export interface NotesCourse { code: string; name: string }


export default function NotesPage({
  myCourses,
  isOwner,
  userId,
  userName,
}: {
  myCourses: NotesCourse[];
  isOwner: boolean;
  userId: string | null;
  userName: string | null;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const courseParam = params.get('course');
  const kindParam = params.get('kind');
  const [materials, setMaterials] = useState<Material[] | null>(
    () => loadCachedMaterials(userId),
  );
  const [loadError, setLoadError] = useState('');
  const [recents, setRecents] = useState<Material[]>(() => loadRecentMaterials(userId));
  const [openMaterial, setOpenMaterial] = useState<Material | null>(null);
  const [openSet, setOpenSet] = useState<Material[]>([]);
  const canManage = canManageMaterials(isOwner);
  // Saved/recent like Papers: bookmark only when signed in, clock
  // only when recents exist, views toggle back to courses.
  const canBookmark = Boolean(userId);
  const [bookmarks, setBookmarks] = useState<number[]>(() => loadMaterialBookmarks(userId));
  const [savedRows, setSavedRows] = useState<Material[]>([]);
  // Notes opens straight on the course list; the feed lives
  // under the Home hero now (Jim, 27 Dec 2026).
  const [view, setView] = useState<'courses' | 'saved' | 'recent'>('courses');
  const [counts, setCounts] = useState<MaterialCourseCounts[]>(() => loadCachedCounts(userId));
  const [courseSearchOpen, setCourseSearchOpen] = useState(false);
  // Restored as left (Jim, 29 Dec 2026): refresh keeps the toggle.
  // Tri-state (#54): storedAll null = never toggled; the effective
  // showAll is derived below once counts/my courses are known.
  const [storedAll, setStoredAll] = useState(() => loadNotesAllCourses(userId));
  useEffect(() => { setStoredAll(loadNotesAllCourses(userId)); }, [userId]);
  const [courseQuery, setCourseQuery] = useState('');
  const [toast, setToast] = useState('');
  useEffect(() => { setBookmarks(loadMaterialBookmarks(userId)); }, [userId]);
  useEffect(() => {
    if (!canBookmark || !userId) return;
    const scope = userId;
    let cancelled = false;
    const syncBookmarks = () => {
      void fetchSavedMaterials(scope).then(async (result) => {
        if (!result || cancelled) return;
        setSavedRows(result.materials);
        // Re-read local/pending after fetch: an unbook made while
        // the fetch was in flight is in pending and must win.
        const pending = loadPendingMaterialSaved(scope);
        const firstSync = !hasSyncedMaterialBookmarks(scope);
        const local = loadMaterialBookmarks(scope);
        const { merged, toSaveUp } = mergeSavedPapers(result.saved, local, pending, !firstSync);
        for (const id of toSaveUp) await setSavedMaterial(id, true, scope);
        for (const [id, on] of Object.entries(pending)) {
          const saved = await setSavedMaterial(Number(id), on, scope);
          if (saved === on && loadPendingMaterialSaved(scope)[Number(id)] === on) {
            setPendingMaterialSaved(Number(id), null, scope);
          }
        }
        if (cancelled) return;
        // Refetch before settling: a toggle during the awaits may
        // already be confirmed + pending cleared, so settling from
        // the stale `merged` would resurrect an unbooked material.
        const fresh = await fetchSavedMaterials(scope);
        if (cancelled) return;
        if (fresh) setSavedRows(fresh.materials);
        const final = mergeSavedPapers(
          fresh?.saved ?? merged, loadMaterialBookmarks(scope),
          loadPendingMaterialSaved(scope), true,
        ).merged;
        setBookmarks(final);
        setLocalMaterialBookmarks(final, scope);
        markMaterialBookmarksSynced(scope);
      });
    };
    syncBookmarks();
    const onMerged = () => { setBookmarks(loadMaterialBookmarks(scope)); syncBookmarks(); };
    window.addEventListener(GUEST_MERGED_EVENT, onMerged);
    window.addEventListener('online', syncBookmarks);
    return () => {
      cancelled = true;
      window.removeEventListener(GUEST_MERGED_EVENT, onMerged);
      window.removeEventListener('online', syncBookmarks);
    };
  }, [canBookmark, userId]);
  useEffect(() => {
    if (view !== 'saved' || !userId) return;
    let cancelled = false;
    void fetchSavedMaterials(userId).then((result) => {
      if (!cancelled && result) setSavedRows(result.materials);
    });
    return () => { cancelled = true; };
  }, [view, userId, bookmarks.length]);
  // Never strand the user in a view whose header button vanished
  // (signed out, or the last recent was deleted).
  useEffect(() => {
    if (view === 'saved' && !canBookmark) setView('courses');
    if (view === 'recent' && recents.length === 0) setView('courses');
  }, [view, canBookmark, recents.length]);
  const handleBookmark = (material: Material) => {
    const on = applyMaterialBookmarkToggle(material.id, userId, bookmarks.includes(material.id));
    setBookmarks(loadMaterialBookmarks(userId));
    setToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
    window.setTimeout(() => setToast(''), 1800);
  };

  const myCodesKey = myCourses.map((course) => course.code.toUpperCase()).join(',');
  useEffect(() => {
    setRecents(loadRecentMaterials(userId));
    let cancelled = false;
    const refresh = () => {
      void fetchMaterialCounts().then((rows) => { if (!cancelled && rows.length) { setCounts(rows); saveCachedCounts(userId, rows); } })
        .catch(() => { /* counts are a bonus until courses open */ });
      if (courseParam === 'all') {
        // All-courses page is the one place every material loads.
        void fetch('/api/materials', { credentials: 'include' })
          .then((r) => r.json() as Promise<{ materials?: Material[] }>).then((data) => {
            if (!cancelled) setMaterials(Array.isArray(data.materials) ? data.materials : []);
          }).catch(() => { if (!cancelled) setMaterials([]); });
      } else if (courseParam) {
        void fetchCourseMaterials(courseParam.toUpperCase())
          .then((rows) => {
            if (!cancelled) {
              setMaterials(rows); setLoadError('');
              const others = (loadCachedMaterials(userId) ?? [])
                .filter((m) => m.courseCode.toUpperCase() !== courseParam.toUpperCase());
              saveCachedMaterials(userId, [...rows, ...others]);
            }
          })
          .catch(() => {
            if (!cancelled) {
              const cached = (loadCachedMaterials(userId) ?? [])
                .filter((m) => m.courseCode.toUpperCase() === courseParam.toUpperCase());
              setMaterials(cached);
              if (!cached.length) setLoadError('Could not load notes. Check your connection and reopen.');
            }
          });
      }
      if (userId) {
        void fetchRecentMaterials(userId).then((serverRecents) => {
          if (cancelled || !serverRecents) return;
          setRecents(serverRecents);
          saveRecentMaterials(userId, serverRecents);
        });
      }
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => { cancelled = true; window.removeEventListener('online', refresh); };
  }, [userId, courseParam, myCodesKey]);

  // While a PPT/PPTX is converting, poll the list so the row
  // flips to ready/failed without reopening the page.
  const hasConverting = (materials ?? []).some(
    (material) => material.conversionStatus === 'converting');
  useEffect(() => {
    if (!hasConverting) return;
    const timer = window.setInterval(() => {
      if (courseParam && courseParam !== 'all') {
        void fetchCourseMaterials(courseParam.toUpperCase())
          .then((rows) => setMaterials(rows))
          .catch(() => { /* keep showing converting */ });
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasConverting, userId]);

  // Phone back closes the viewer first, like the paper viewer.
  const viewerTrapRef = useRef(false);
  useEffect(() => {
    if (!openMaterial) return;
    window.history.pushState({ materialViewer: true }, '');
    viewerTrapRef.current = true;
    const onPop = () => { viewerTrapRef.current = false; setOpenMaterial(null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openMaterial]);
  const closeViewer = () => {
    if (viewerTrapRef.current) window.history.back();
    else setOpenMaterial(null);
  };

  const list = materials ?? [];
  const otherCourses = useMemo(() => {
    const mine = new Set(myCourses.map((course) => course.code.toUpperCase()));
    return counts.filter((row) => !mine.has(row.code))
      .map((row) => ({ code: row.code, name: row.name }));
  }, [counts, myCourses]);
  const countsByCode = useMemo(
    () => new Map(counts.map((row) => [row.code, row])), [counts]);
  // All-courses search includes my own courses too (Jim, 25 Dec
  // 2026: typing "oop" showed No matching courses because CSC241
  // was excluded). No query keeps the old list: other courses
  // with materials under my courses.
  // Default list is own courses with materials only, like
  // Past Papers (Jim, 25 Dec 2026): empty course cards waste
  // space. All toggle searches every course.
  const myWithMaterials = myCourses.filter(
    (course) => (countsByCode.get(course.code.toUpperCase())?.total ?? 0) > 0,
  );
  // Effective toggle (#54): an explicit stored choice always wins;
  // never toggled + counts loaded + no own materials (no section
  // picked, or my courses have none) auto-ons so the page is never
  // a blank "YOUR COURSES · 0". Derived only, never persisted —
  // tapping it off from auto-on saves an explicit false.
  const showAll = storedAll ?? (counts.length > 0 && myWithMaterials.length === 0);
  const courseResults = courseQuery.trim()
    ? searchNotesCourses(myCourses, CUI_BCS_COURSES, otherCourses, courseQuery)
    : otherCourses.map((course) => ({ ...course, mine: false }));
  // Saved shows every bookmark: union list, recents, server rows.
  const savedMaterials = [...list, ...recents, ...savedRows]
    .filter((material, index, all) => bookmarks.includes(material.id)
      && all.findIndex((other) => other.id === material.id) === index);

  const openCourse = (code: string) => {
    navigate(`/?tab=notes&course=${encodeURIComponent(code)}`, {
      state: { activeTab: 'Notes', pairLevel: 1, seeded: true, notesDepth: 2 },
    });
  };

  const handleOpen = (material: Material, siblings: Material[]) => {
    // Converting/failed PPT/PPTX: placeholder row, no viewer and
    // no recents entry until the PDF exists. Guests and students
    // see the same placeholder, without any actions.
    if (!materialIsOpenable(material)) {
      setToast(material.conversionStatus === 'failed'
        ? 'Conversion failed. The owner can retry it.'
        : 'Still converting to PDF. Try again in a moment.');
      window.setTimeout(() => setToast(''), 2400);
      return;
    }
    setRecents(rememberRecentMaterial(material, userId));
    if (material.hasFile) {
      setOpenSet(siblings.filter((entry) => entry.hasFile));
      setOpenMaterial(material);
    } else if (material.linkUrl) {
      window.open(material.linkUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const applyList = (next: Material[]) => {
    setMaterials(next);
    saveCachedMaterials(userId, next);
  };

  const viewer = openMaterial && (
    <Suspense fallback={null}>
      <PaperViewer
        paper={{
          id: openMaterial.id,
          courseCode: openMaterial.courseCode,
          term: '',
          type: kindLabel(openMaterial.kind),
          title: openMaterial.title,
          sizeBytes: openMaterial.sizeBytes,
        }}
        set={openSet.map((entry) => ({
          id: entry.id,
          courseCode: entry.courseCode,
          term: '',
          type: kindLabel(entry.kind),
          title: entry.title,
          sizeBytes: entry.sizeBytes,
        }))}
        canBookmark={canBookmark}
        bookmarked={bookmarks.includes(openMaterial.id)}
        onToggleBookmark={() => { const on = applyMaterialBookmarkToggle(openMaterial.id, userId, bookmarks.includes(openMaterial.id)); setBookmarks(loadMaterialBookmarks(userId)); return on; }}
        userId={userId}
        fileUrl={materialFileUrl(openMaterial)}
        title={`${openMaterial.courseCode} · ${openMaterial.title}`}
        downloadName={`${openMaterial.courseCode}-${openMaterial.title}.pdf`}
        backLabel="Back to notes"
        onNavigate={(paper) => {
          const next = openSet.find((entry) => entry.id === paper.id);
          if (next) {
            setRecents(rememberRecentMaterial(next, userId));
            setOpenMaterial(next);
          }
        }}
        onEdit={canManage ? async (title) => { const saved = await updateMaterial(openMaterial.id, {title, details: openMaterial.details ?? '', label: openMaterial.label ?? '', linkUrl: openMaterial.linkUrl ?? ''}); setOpenMaterial(saved); } : undefined}
        onDelete={canManage ? async () => { await deleteMaterial(openMaterial.id); closeViewer(); } : undefined}
        onBack={closeViewer}
      />
    </Suspense>
  );

  if (courseParam) {
    const isAll = courseParam === 'all';
    const code = courseParam.toUpperCase();
    const courseMaterials = isAll
      ? list
      : list.filter((material) => material.courseCode.toUpperCase() === code);
    const myCourse = myCourses.find((course) => course.code.toUpperCase() === code);
    const name = isAll
      ? 'All courses'
      : myCourse?.name ?? courseMaterials[0]?.courseName
        ?? CUI_BCS_COURSES.find((course) => course.code.toUpperCase() === code)?.name ?? code;
    const courseId = courseMaterials[0]?.courseId ?? code;
    return (
      <>
        <CourseMaterials
          key={courseParam}
          title={name}
          subtitle={isAll ? 'Slides, notes and resources from every course' : ''}
          materials={courseMaterials}
          grouped={isAll}
          initialKind={(MATERIAL_KINDS.some((entry) => entry.kind === kindParam) ? kindParam : 'slides') as MaterialKind}
          canManage={canManage}
          canAdd={canManage && !isAll}
          courses={myCourses}
          courseCode={isAll ? null : code}
          userName={userName}
          userId={userId}
          courseId={courseId}
          loading={materials === null}
          bookmarks={bookmarks}
          onBookmark={canBookmark ? handleBookmark : undefined}
          onBack={() => navigate(-1)}
          onOpen={handleOpen}
          onChanged={(next) => applyList(
            isAll
              ? next
              : [...list.filter((material) => material.courseCode.toUpperCase() !== code), ...next],
          )}
          onDeleted={(id) => {
            applyList(list.filter((material) => material.id !== id));
            setRecents(forgetRecentMaterial(id, userId));
            setBookmarks(forgetMaterialBookmark(id, userId));
            setSavedRows((rows) => rows.filter((material) => material.id !== id));
          }}
        />
        {toast && (
          <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
            {toast}
          </p>
        )}
        {viewer}
      </>
    );
  }

  const courseCard = (course: NotesCourse & { mine?: boolean }) => {
    const row = countsByCode.get(course.code.toUpperCase());
    const courseCounts = row?.counts ?? { slides: 0, notes: 0, resources: 0 };
    const total = row?.total ?? 0;
    const parts = MATERIAL_KINDS
      .filter((entry) => courseCounts[entry.kind] > 0)
      .map((entry) => `${entry.label} ${courseCounts[entry.kind]}`);
    return (
      <Card key={course.code} flush className="overflow-hidden">
        <button
          type="button"
          onClick={() => openCourse(course.code.toUpperCase())}
          className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-[#fafbf9]"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
            <Icon name="note" className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-sm font-semibold leading-snug text-[#172235]">
              {course.code}
              <span> · {course.name}</span>
            </span>
            <span className="mt-0.5 block text-xs text-[#667085]">
              {course.mine ? 'Your course · ' : ''}
              {total === 0
                ? 'No materials yet'
                : `${total} ${total === 1 ? 'material' : 'materials'}${parts.length ? ` · ${parts.join(' · ')}` : ''}`}
            </span>
          </span>
          <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
        </button>
      </Card>
    );
  };

  return (
    <main>
      <header className="mb-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[27px] font-extrabold tracking-[-0.4px] text-[#172235]">Notes</h1>
          <div className="flex shrink-0 items-center gap-1">
            {canBookmark && (
              <button type="button" aria-label="Saved materials" onClick={() => setView(view === 'saved' ? 'courses' : 'saved')}
                className={`relative flex h-9 w-9 items-center justify-center ${view === 'saved' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
                <Icon name="bookmark" className="h-[21px] w-[21px]" strokeWidth={2.2} />
                {bookmarks.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold text-white">{bookmarks.length}</span>}
              </button>
            )}
            {recents.length > 0 && (
              <button type="button" aria-label="Recently opened" onClick={() => setView(view === 'recent' ? 'courses' : 'recent')}
                className={`flex h-9 w-9 items-center justify-center ${view === 'recent' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
                <Icon name="clock" className="h-[21px] w-[21px]" strokeWidth={2.2} />
              </button>
            )}
          </div>
        </div>
      </header>
      {loadError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</p>
      )}
      {toast && (
        <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
      {(view === 'saved' || view === 'recent') && (
        <section className="notes-list-view mb-4">
          <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">
            {view === 'saved' ? `SAVED · ${savedMaterials.length}` : `RECENTLY OPENED · ${recents.length}`}
          </h2>
          {(view === 'saved' ? savedMaterials : recents).length ? (
            <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
              {(view === 'saved' ? savedMaterials : recents).map((material, index) => (
                <MaterialRow
                  key={material.id}
                  material={material}
                  showCourse
                  mine={myCourses.some((c) => c.code.toUpperCase() === material.courseCode.toUpperCase())}
                  divided={index > 0}
                  bookmarked={bookmarks.includes(material.id)}
                  canManage={canManage}
                  onBookmark={canBookmark ? () => handleBookmark(material) : undefined}
                  onOpen={() => handleOpen(material, view === 'saved' ? savedMaterials : recents)}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
              Nothing saved yet. Tap the bookmark on a material.
            </p>
          )}
        </section>
      )}

      {view === 'courses' && (
        <section className="mb-4 pb-16">
          <div className="relative mb-1.5 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-[#667085]">
                YOUR COURSES · {myCourses.length}
              </h2>
            </span>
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
                  setStoredAll(next);
                  saveNotesAllCourses(userId, next);
                  setCourseQuery('');
                }}
                className={`notes-all-toggle relative h-7 w-12 shrink-0 rounded-full transition-colors ${showAll ? 'bg-[#16336d]' : 'bg-[#d0d5dd]'}`}
                style={{ minHeight: 0, minWidth: 0 }}
              >
                <span className={`notes-all-toggle-knob absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ${showAll ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </span>
          </div>
          {/* While searching other courses, my courses step aside so
              results sit right under the search box. */}
          {!courseQuery.trim() && (
            myWithMaterials.length > 0 ? (
              <div className="notes-course-grid space-y-2">{myWithMaterials.map(courseCard)}</div>
            ) : (
              <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
                {myCourses.length === 0
                  ? showAll
                    ? 'No section selected yet.'
                    : 'No section selected yet. Turn on All courses to browse everything.'
                  : showAll
                    ? 'No materials in your courses yet.'
                    : 'No materials in your courses yet. Turn on All courses to browse everything.'}
              </p>
            )
          )}
          {showAll && (
            courseResults.length > 0 ? (
              <div className={`notes-course-grid space-y-2 ${courseQuery.trim() ? '' : 'mt-2'}`}>
                {courseResults.map(courseCard)}
              </div>
            ) : (
              <p className={`rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085] ${courseQuery.trim() ? '' : 'mt-2'}`}>
                {courseQuery.trim()
                  ? 'No matching courses.'
                  : 'No other courses have materials yet. Search to browse all courses.'}
              </p>
            )
          )}
        </section>
      )}
      {viewer}
    </main>
  );
}

