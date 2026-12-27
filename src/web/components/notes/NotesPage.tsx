import { Suspense, lazy, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  MATERIAL_KINDS, MATERIAL_SORTS, canManageMaterials, formatMaterialSize,
  materialCounts, materialIconName, materialIsOpenable, materialMeta, searchMaterials,
  feedPosts, searchNotesCourses, sortMaterials, validateMaterialInput,
  type Material, type MaterialInputErrors, type MaterialKind, type MaterialPost, type MaterialSort,
} from '@shared/materials';
import { CUI_BCS_COURSES } from '@shared/cuiCourses';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';
import { mergeSavedPapers } from '@shared/savedPapers';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { useDocThumb } from '@/lib/thumbnails';
import { Card, Icon, Skeleton } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import PostForm from './PostForm';
import ExpandableSearch from '../shared/ExpandableSearch';
import { confirmDialog } from '../shared/ConfirmDialog';
import { FieldError, invalidFieldClass, invalidProps } from '../shared/FieldError';
import {
  applyMaterialBookmarkToggle, createMaterial, deleteMaterial, fetchCourseMaterials,
  fetchFeedPage, fetchMaterialCounts, fetchRecentMaterials, fetchSavedMaterials, forgetMaterialBookmark,
  forgetRecentMaterial, hasSyncedMaterialBookmarks, loadCachedMaterials,
  loadMaterialBookmarks, loadMaterialSort, loadPendingMaterialSaved,
  loadRecentMaterials, markMaterialBookmarksSynced, materialFileUrl,
  rememberRecentMaterial,
  saveCachedMaterials, saveMaterialSort, saveRecentMaterials,
  setLocalMaterialBookmarks, setPendingMaterialSaved,
  setSavedMaterial, updateMaterial, updateMaterialPost, deleteMaterialPost, type MaterialCourseCounts,
} from './materialStore';

const PaperViewer = lazy(() => import('../papers/PaperViewer'));

export interface NotesCourse { code: string; name: string }

function kindLabel(kind: MaterialKind): string {
  return MATERIAL_KINDS.find((entry) => entry.kind === kind)?.label ?? kind;
}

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
  const [view, setView] = useState<'feed' | 'courses' | 'saved' | 'recent'>(
    () => (params.get('view') === 'courses' ? 'courses' : 'feed'));
  // Feed -> courses is a real history entry (Jim, 27 Dec 2026):
  // phone back from the course list returns to the feed, and
  // back from a course returns to the course list, never out
  // to the previous tab.
  const prevViewParamRef = useRef(params.get('view'));
  useEffect(() => {
    const viewParam = new URLSearchParams(location.search).get('view');
    if (viewParam !== prevViewParamRef.current) {
      prevViewParamRef.current = viewParam;
      if (!courseParam) setView(viewParam === 'courses' ? 'courses' : 'feed');
    }
  }, [location.search, courseParam]);
  // Feed pages come from the server (own courses only, 10 posts
  // at a time, lazy on scroll) — never every material (Jim,
  // 27 Dec 2026). Course counts are a separate aggregate.
  const [feed, setFeed] = useState<MaterialPost[] | null>(null);
  const [feedCursor, setFeedCursor] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const feedSentinelRef = useRef<HTMLDivElement>(null);
  const [counts, setCounts] = useState<MaterialCourseCounts[]>([]);
  const [navHidden, setNavHidden] = useState(false);
  useEffect(() => {
    const onNav = (event: Event) => setNavHidden(Boolean((event as CustomEvent).detail));
    window.addEventListener('studenthub-nav-hidden', onNav);
    return () => window.removeEventListener('studenthub-nav-hidden', onNav);
  }, []);
  const [postOpen, setPostOpen] = useState(false);
  const [courseSearchOpen, setCourseSearchOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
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
    if (view === 'saved' && !canBookmark) setView('feed');
    if (view === 'recent' && recents.length === 0) setView('feed');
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
      void fetchMaterialCounts().then((rows) => { if (!cancelled) setCounts(rows); })
        .catch(() => { /* counts are a bonus until courses open */ });
      if (!courseParam) {
        setFeedLoading(true);
        void fetchFeedPage(myCodesKey ? myCodesKey.split(',') : [], null)
          .then((page) => {
            if (cancelled) return;
            setFeed(page.posts); setFeedCursor(page.nextCursor); setLoadError('');
          })
          .catch(() => {
            if (!cancelled) {
              setFeed((prev) => prev ?? []);
              setLoadError('Could not load notes. Check your connection and reopen.');
            }
          })
          .finally(() => { if (!cancelled) setFeedLoading(false); });
      } else if (courseParam === 'all') {
        // All-courses page is the one place every material loads.
        void fetch('/api/materials', { credentials: 'include' })
          .then((r) => r.json() as Promise<{ materials?: Material[] }>).then((data) => {
            if (!cancelled) setMaterials(Array.isArray(data.materials) ? data.materials : []);
          }).catch(() => { if (!cancelled) setMaterials([]); });
      } else {
        void fetchCourseMaterials(courseParam.toUpperCase())
          .then((rows) => { if (!cancelled) { setMaterials(rows); setLoadError(''); } })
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

  // Lazy feed: next page when the sentinel nears the viewport.
  useEffect(() => {
    const node = feedSentinelRef.current;
    if (!node || view !== 'feed' || !feedCursor || feedLoading) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setFeedLoading(true);
      void fetchFeedPage(myCodesKey ? myCodesKey.split(',') : [], feedCursor)
        .then((page) => {
          setFeed((prev) => [...(prev ?? []),
            ...page.posts.filter((post) => !(prev ?? []).some((p) => p.key === post.key))]);
          setFeedCursor(page.nextCursor);
        })
        .catch(() => { /* keep cursor; scrolling again retries */ })
        .finally(() => setFeedLoading(false));
    }, { rootMargin: '600px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [view, feedCursor, feedLoading, myCodesKey, feed?.length]);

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
  const courseResults = courseQuery.trim()
    ? searchNotesCourses(myCourses, CUI_BCS_COURSES, otherCourses, courseQuery)
    : otherCourses.map((course) => ({ ...course, mine: false }));
  // Saved shows every bookmark: union list, recents, server rows.
  const savedMaterials = [...list, ...(feed ?? []).flatMap((post) => post.attachments), ...recents, ...savedRows]
    .filter((material, index, all) => bookmarks.includes(material.id)
      && all.findIndex((other) => other.id === material.id) === index);

  const openCourse = (code: string) => {
    navigate(`/?tab=notes&course=${encodeURIComponent(code)}`, {
      state: { activeTab: 'Notes', pairLevel: 1, seeded: true },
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
        canBookmark={false}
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
          <h1 className="text-[27px] font-extrabold tracking-[-0.4px] text-[#16233f]">Notes</h1>
          <div className="flex shrink-0 items-center gap-1">
            {canBookmark && (
              <button type="button" aria-label="Saved materials" onClick={() => setView(view === 'saved' ? 'feed' : 'saved')}
                className={`relative flex h-9 w-9 items-center justify-center ${view === 'saved' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
                <Icon name="bookmark" className="h-[21px] w-[21px]" strokeWidth={2.2} />
                {bookmarks.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold text-white">{bookmarks.length}</span>}
              </button>
            )}
            {recents.length > 0 && (
              <button type="button" aria-label="Recently opened" onClick={() => setView(view === 'recent' ? 'feed' : 'recent')}
                className={`flex h-9 w-9 items-center justify-center ${view === 'recent' ? 'text-[#16336d]' : 'text-[#344054]'}`} style={{ minHeight: 0 }}>
                <Icon name="clock" className="h-[21px] w-[21px]" strokeWidth={2.2} />
              </button>
            )}
            {canManage && (
              <button type="button" onClick={() => setPostOpen(true)}
                className="ml-1 shrink-0 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm" style={{ minHeight: 0 }}>
                + Add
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
      {view === 'feed' && feed === null && <Skeleton rows={4} card />}

      {view === 'feed' && feed !== null && (
        <section className="mb-4 pb-16">
          {/* Thumb-reachable Courses pill; slides down with the
              navbar when it hides, back up when it returns
              (Jim, 27 Dec 2026). */}
          {!openMaterial && !postOpen && (
          <button type="button" onClick={() => navigate('/?tab=notes&view=courses', {
            state: { activeTab: 'Notes', pairLevel: 1, seeded: true },
          })}
            className="fixed right-[18px] z-40 flex items-center gap-1.5 rounded-full border border-[rgba(160,175,200,0.45)] bg-white/80 px-[15px] py-[9px] text-sm font-bold text-[#26334d] shadow-[0_6px_20px_rgba(22,51,109,0.14)] backdrop-blur transition-[bottom] duration-300"
            style={{ minHeight: 0, bottom: navHidden
              ? 'calc(env(safe-area-inset-bottom) + 20px)'
              : 'calc(env(safe-area-inset-bottom) + 96px)' }}>
            Courses <Icon name="chevron" className="h-4 w-4" />
          </button>
          )}
          {feed.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#667085]">
              Nothing new in your courses yet.
            </p>
          ) : (
            <div>
              {feed.map((post) => (
                <FeedPost key={post.key} post={post}
                  bookmarked={post.attachments.length > 0
                    && post.attachments.every((m) => bookmarks.includes(m.id))}
                  onBookmark={canBookmark ? () => {
                    const all = post.attachments.every((m) => bookmarks.includes(m.id));
                    for (const m of post.attachments) {
                      if (bookmarks.includes(m.id) === all) handleBookmark(m);
                    }
                  } : undefined}
                  canManage={canManage}
                  onEditPost={(caption) => setFeed((prev) => (prev ?? []).map((item) =>
                    item.key === post.key ? { ...item, caption: caption || null } : item))}
                  onDeletePost={(documents) => {
                    setFeed((prev) => (prev ?? []).filter((item) => item.key !== post.key));
                    if (documents) void fetchMaterialCounts().then(setCounts).catch(() => {});
                  }}
                  onOpen={(material) => handleOpen(material, post.attachments)} />
              ))}
              <div ref={feedSentinelRef} aria-hidden className="h-2" />
              {feedLoading && feedCursor && (
                <p className="py-3 text-center text-xs text-[#98a2b3]">Loading more…</p>
              )}
            </div>
          )}
        </section>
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
          {/* Mirror of the feed Courses pill, left side (Jim,
              27 Dec 2026): back to the feed. */}
          {!openMaterial && !postOpen && (
          <button type="button" onClick={() => navigate('/?tab=notes', {
            state: { activeTab: 'Notes', pairLevel: 1, seeded: true },
          })}
            className="fixed left-[18px] z-40 flex items-center gap-1.5 rounded-full border border-[rgba(160,175,200,0.45)] bg-white/80 px-[15px] py-[9px] text-sm font-bold text-[#26334d] shadow-[0_6px_20px_rgba(22,51,109,0.14)] backdrop-blur transition-[bottom] duration-300"
            style={{ minHeight: 0, bottom: navHidden
              ? 'calc(env(safe-area-inset-bottom) + 20px)'
              : 'calc(env(safe-area-inset-bottom) + 96px)' }}>
            <Icon name="chevron-left" className="h-4 w-4" /> Feed
          </button>
          )}
          <div className="relative mb-1.5 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <button type="button" aria-label="Back to feed" onClick={() => navigate(-1)}
                className="flex h-7 w-7 items-center justify-center text-[#16336d]" style={{ minHeight: 28, minWidth: 28 }}>
                <Icon name="chevron-left" className="h-5 w-5" strokeWidth={2.2} />
              </button>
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
                  setShowAll((prev) => !prev);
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
                No materials in your courses yet. Turn on All courses to browse everything.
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
      {postOpen && (
        <PostForm courses={myCourses} initialCourse={null} initialKind="slides"
          uploaderName={userName} onClose={() => setPostOpen(false)}
          onPosted={(posted) => {
            setFeed((prev) => [...feedPosts(posted, myCourses.map((c) => c.code)),
              ...(prev ?? []).filter((post) => !posted.some((m) => post.attachments.some((a) => a.id === m.id)))]);
            void fetchMaterialCounts().then(setCounts).catch(() => {});
            setPostOpen(false);
            setToast('Posted');
            window.setTimeout(() => setToast(''), 1800);
          }} />
      )}
      {viewer}
    </main>
  );
}

const AVATAR_COLOURS = ['#16336d', '#0e7490', '#9a3412', '#166534', '#6d28d9', '#b45309'];
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 60) return mins <= 1 ? 'Just now' : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
/** Attachment thumbnail (Jim, 27 Dec 2026): first page from the
 *  local cache, light placeholder until ready, no PPT/PDF tag. */
function AttachmentThumb({ material, className }: { material: Material; className: string }) {
  const thumb = useDocThumb(`material:${material.id}`,
    material.hasFile ? materialFileUrl(material) : null, material.hasFile);
  return (
    <span className={`relative block overflow-hidden bg-white ${className}`}>
      {thumb
        ? <img src={thumb.src} alt="" className="absolute inset-0 h-full w-full object-cover object-top" />
        : <span className="absolute inset-0 flex items-center justify-center bg-[linear-gradient(160deg,#ffffff,#eef3ff)] text-[15px] font-extrabold text-[#98a2b3]">
            {material.linkUrl ? '↗' : '···'}
          </span>}
    </span>
  );
}
function useMaterialPages(material: Material, mine = true): number | null {
  const thumb = useDocThumb(`material:${material.id}`,
    material.hasFile ? materialFileUrl(material) : null, material.hasFile && mine);
  return thumb?.pages ?? material.pageCount ?? null;
}
function AttachmentFoot({ material, small, stacked }: {
  material: Material; small?: boolean; stacked?: boolean;
}) {
  const pages = useMaterialPages(material);
  const label = material.label?.trim() || null;
  const tail = material.conversionStatus === 'converting' ? 'Converting…'
    : material.conversionStatus === 'failed' ? 'Conversion failed'
    : pages ? `${pages}p` : material.linkUrl ? 'Link' : null;
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={`block font-bold leading-[1.3] text-[#16233f] ${small ? 'min-h-[25px] text-[10.5px] leading-[1.2]' : 'text-sm'}`}>
        {material.title}
      </span>
      {stacked ? (<>
        <span className="mt-auto block pt-1">
        {label && <span className="block text-[11px] text-[#8a97ad]">{label}</span>}
        {tail && <span className="block text-[11px] text-[#8a97ad]">{tail}</span>}
        </span>
      </>) : (
        <span className={`mt-auto block pt-1 text-[#8a97ad] ${small ? 'text-[9.5px]' : 'text-[10.5px]'}`}>
          {[label, tail].filter(Boolean).join(' · ')}
        </span>
      )}
    </span>
  );
}

/** Feed post with thumbnails, mock 11-feed-thumbnails3 (Jim,
 *  27 Dec 2026): caption, details reference section, 1 = long
 *  row, 2 = side by side, 3+ = grid with smaller titles. */
function FeedPost({ post, bookmarked, onBookmark, onOpen, canManage, onEditPost, onDeletePost }: {
  post: MaterialPost;
  bookmarked: boolean;
  onBookmark?: () => void;
  onOpen: (material: Material) => void;
  canManage?: boolean;
  onEditPost?: (caption: string) => void;
  onDeletePost?: (documents: boolean) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(post.caption ?? '');
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const postId = post.attachments[0]?.postId ?? null;
  const name = post.uploaderName ?? 'StudentHub';
  const colour = AVATAR_COLOURS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_COLOURS.length];
  const detailed = post.attachments.filter((m) => m.details?.trim());
  const details = detailed.length > 0 && (
    <div className="mt-2 border-l-2 border-[rgba(10,42,107,0.25)] py-0.5 pl-2.5 text-[12.5px] leading-[1.45] text-[#5b6b86]">
      <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-[#8a97ad]">Details</span>
      {post.attachments.length === 1
        ? <p>{detailed[0].details}</p>
        : detailed.map((m) => (
          <p key={m.id}><span className="font-bold text-[#26334d]">{m.title}:</span> {m.details}</p>
        ))}
    </div>
  );
  const card = 'overflow-hidden rounded-2xl border border-[rgba(160,175,200,0.35)] bg-white/[0.72] text-left';
  return (
    <article className="relative border-t border-[rgba(100,120,160,0.14)] px-[2px] pb-[9px] pt-[11px] first:border-t-0 first:pt-1.5">
      <div className="flex items-center gap-[11px]">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[17px] font-extrabold text-white"
          style={{ backgroundColor: colour }}>
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15.5px] font-bold leading-normal text-[#16233f]">{name}</span>
          <span className="block text-[12.5px] leading-normal text-[#7a879c]">{relativeTime(post.createdAt)}</span>
        </span>
        {canManage && postId && (
          <span className="relative">
            <button type="button" aria-label="Post options" onClick={() => setMenuOpen((v) => !v)}
              className="flex h-8 w-8 items-center justify-center text-[#5b6b86]" style={{ minHeight: 32, minWidth: 32 }}>
              <Icon name="more" className="h-5 w-5" />
            </button>
            {menuOpen && (
              <span className="absolute right-0 top-9 z-20 block w-36 overflow-hidden rounded-xl border border-[rgba(160,175,200,0.4)] bg-white shadow-[0_10px_30px_rgba(22,51,109,0.16)]">
                <button type="button" className="block w-full px-3.5 py-2.5 text-left text-sm font-semibold text-[#26334d]"
                  style={{ minHeight: 0 }} onClick={() => { setMenuOpen(false); setCaptionDraft(post.caption ?? ''); setEditing(true); }}>
                  Edit post
                </button>
                <button type="button" className="block w-full px-3.5 py-2.5 text-left text-sm font-semibold text-[#b42318]"
                  style={{ minHeight: 0 }} onClick={() => { setMenuOpen(false); setDeleting(true); }}>
                  Delete
                </button>
              </span>
            )}
          </span>
        )}
      </div>
      {post.caption && (
        <p className="mt-2 whitespace-pre-wrap text-[15px] leading-[1.45] text-[#1c2a47]">{post.caption}</p>
      )}
      {!post.caption && details}
      <p className="mt-[5px] text-[12.5px] leading-normal text-[#7a879c]">
        <span className="font-bold text-[#0a2a6b]">{post.courseCode}</span>
        {' · '}{kindLabel(post.kind)}
        {post.teacherName ? ` · ${post.teacherName}` : ''}
      </p>
      {post.caption && details}
      {post.attachments.length === 1 ? (
        <button type="button" onClick={() => onOpen(post.attachments[0])}
          className={`${card} mt-2 flex w-full items-stretch`} style={{ minHeight: 0 }}>
          <AttachmentThumb material={post.attachments[0]} className="h-[104px] w-32 shrink-0" />
          <span className="flex min-w-0 flex-1 px-3.5 py-2.5">
            <AttachmentFoot material={post.attachments[0]} stacked />
          </span>
        </button>
      ) : post.attachments.length === 2 ? (
        <div className="mt-2 grid items-stretch grid-cols-2 gap-2">
          {post.attachments.map((material) => (
            <button key={material.id} type="button" onClick={() => onOpen(material)}
              className={`${card} flex h-full flex-col`} style={{ minHeight: 0 }}>
              <AttachmentThumb material={material} className="h-[132px] w-full shrink-0" />
              <span className="flex flex-1 border-t border-[rgba(100,120,160,0.12)] px-2.5 pb-[9px] pt-2">
                <AttachmentFoot material={material} />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-2 grid items-stretch grid-cols-3 gap-2">
          {post.attachments.map((material) => (
            <button key={material.id} type="button" onClick={() => onOpen(material)}
              className={`${card} flex h-full flex-col rounded-[14px]`} style={{ minHeight: 0 }}>
              <AttachmentThumb material={material} className="h-[86px] w-full shrink-0" />
              <span className="flex flex-1 border-t border-[rgba(100,120,160,0.12)] px-2 pb-[7px] pt-1.5">
                <AttachmentFoot material={material} small />
              </span>
            </button>
          ))}
        </div>
      )}
      {onBookmark && (
        <button type="button" onClick={onBookmark}
          className={`mt-[7px] flex items-center gap-1.5 text-[13px] font-bold ${bookmarked ? 'text-[#0a2a6b]' : 'text-[#5b6b86]'}`}
          style={{ minHeight: 0 }}>
          <Icon name="bookmark" className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} strokeWidth={2} />
          {bookmarked ? 'Saved' : 'Save'}
        </button>
      )}
      {editing && postId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-4 sm:items-center" role="dialog" aria-label="Edit post">
          <div className="w-full max-w-md rounded-2xl bg-white p-4">
            <h3 className="text-base font-bold text-[#16233f]">Edit post</h3>
            <textarea value={captionDraft} onChange={(e) => setCaptionDraft(e.target.value)} rows={4}
              placeholder="Caption" className="mt-3 w-full rounded-xl border border-[#d0d5dd] p-3 text-sm outline-none" />
            <div className="mt-3 flex justify-end gap-4">
              <button type="button" className="text-sm font-bold text-[#b42318]" style={{minHeight:0}} onClick={() => setEditing(false)}>Cancel</button>
              <button type="button" disabled={busy} className="text-sm font-bold text-[#0a2a6b]" style={{minHeight:0}}
                onClick={async () => { setBusy(true); try { await updateMaterialPost(postId, captionDraft.trim()); onEditPost?.(captionDraft.trim()); setEditing(false); } finally { setBusy(false); } }}>Save</button>
            </div>
          </div>
        </div>
      )}
      {deleting && postId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-4 sm:items-center" role="dialog" aria-label="Delete post">
          <div className="w-full max-w-md rounded-2xl bg-white p-4">
            <h3 className="text-base font-bold text-[#16233f]">Delete post?</h3>
            <p className="mt-1 text-sm text-[#5b6b86]">Only the post, or the documents too?</p>
            <div className="mt-4 space-y-2">
              <button type="button" disabled={busy} className="block w-full rounded-xl border border-[#d0d5dd] px-3.5 py-3 text-left text-sm font-bold text-[#26334d]" style={{minHeight:0}}
                onClick={async () => { setBusy(true); try { await deleteMaterialPost(postId, false); onDeletePost?.(false); } finally { setBusy(false); } }}>
                Delete post only
                <span className="block text-xs font-normal text-[#7a879c]">Documents stay in the course list</span>
              </button>
              <button type="button" disabled={busy} className="block w-full rounded-xl border border-[#f3c6c0] px-3.5 py-3 text-left text-sm font-bold text-[#b42318]" style={{minHeight:0}}
                onClick={async () => { setBusy(true); try { await deleteMaterialPost(postId, true); onDeletePost?.(true); } finally { setBusy(false); } }}>
                Delete post and documents
                <span className="block text-xs font-normal text-[#7a879c]">Documents are removed everywhere</span>
              </button>
              <button type="button" className="block w-full py-2 text-center text-sm font-bold text-[#5b6b86]" style={{minHeight:0}} onClick={() => setDeleting(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function MaterialRow({
  material, showCourse, divided, canManage, bookmarked, onBookmark, onOpen, onEdit, onDelete, mine,
}: {
  material: Material; mine?: boolean;
  showCourse?: boolean;
  divided?: boolean;
  canManage?: boolean;
  bookmarked?: boolean;
  onBookmark?: () => void;
  onOpen: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const menuOpen = menuPos !== null;
  const toggleMenu = (event: MouseEvent<HTMLButtonElement>) => {
    if (menuOpen) { setMenuPos(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - rect.right);
    // Menu is ~104px tall; flip above the row when it would run
    // past the viewport bottom (fixed, so the card cannot clip it).
    setMenuPos(rect.bottom + 112 > window.innerHeight - 96
      ? { bottom: window.innerHeight - rect.top + 4, right }
      : { top: rect.bottom + 4, right });
  };
  const pages = useMaterialPages(material, mine);
  const metaRest = [showCourse ? material.courseCode : null,
    materialMeta({ ...material, label: '', pageCount: pages }) || null].filter(Boolean).join(' · ');
  return (
    <div className={`relative flex items-center ${divided ? 'border-t border-[#eef2f8]' : ''}`}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-[13px] text-left"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] notes-tile bg-[#e3ecfb] text-[#16336d]">
          <Icon name={materialIconName(material)} className="h-[22px] w-[22px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-snug text-[#172235]">
            {material.title}
          </span>
          {material.details?.trim() && (
            <span className="mt-0.5 block line-clamp-2 text-[12.5px] text-[#667085]">{material.details}</span>
          )}
          {(material.label?.trim() || metaRest) && (
            <span className="mt-0.5 block text-[12.5px] text-[#667085]">
              {material.label?.trim() && (
                <span className="font-bold text-[#16336d]">{material.label.trim()}</span>
              )}
              {material.label?.trim() && metaRest ? ' · ' : ''}
              {metaRest}
            </span>
          )}
        </span>
        {!onBookmark && !canManage && (
          <Icon name="chevron" className="h-[19px] w-[19px] shrink-0 text-[#a5b2c6]" />
        )}
      </button>
      {onBookmark && (
        <button
          type="button"
          aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark material'}
          onClick={onBookmark}
          className={`flex h-10 w-10 shrink-0 items-center justify-center bg-transparent ${bookmarked ? 'text-amber-500' : 'text-[#344054]'}`}
          style={{ minHeight: 40, minWidth: 40 }}
        >
          <Icon name="bookmark" className={`h-5 w-5 ${bookmarked ? 'fill-current' : ''}`} strokeWidth={2.2} />
        </button>
      )}
      {canManage && onEdit && onDelete && (
        <>
          <button
            type="button"
            aria-label={`Options for ${material.title}`}
            aria-expanded={menuOpen}
            onClick={toggleMenu}
            className="mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#667085]"
            style={{ minHeight: 40, minWidth: 40 }}
          >
            <Icon name="more" className="h-5 w-5" />
          </button>
          {menuOpen && (
            <>
              <button
                type="button"
                aria-hidden
                tabIndex={-1}
                className="fixed inset-0 z-30 cursor-default"
                style={{ minHeight: 0, minWidth: 0 }}
                onClick={() => setMenuPos(null)}
              />
              <div className="picker-overlay fixed z-40 w-44 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl" style={menuPos}>
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold"
                  onClick={() => { setMenuPos(null); onEdit(); }}
                >
                  <Icon name="pencil" className="h-4 w-4" /> Edit
                </button>
                <button
                  type="button"
                  className="picker-option flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold text-red-600"
                  onClick={() => { setMenuPos(null); onDelete(); }}
                >
                  <Icon name="trash" className="h-4 w-4" /> Delete
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function CourseMaterials({
  title, subtitle, materials, grouped, initialKind, canManage, canAdd,
  courses, courseCode, userName,
  userId, courseId, loading, bookmarks, onBookmark, onBack, onOpen, onChanged, onDeleted,
}: {
  title: string;
  subtitle: string;
  materials: Material[];
  grouped: boolean;
  initialKind: MaterialKind;
  canManage: boolean;
  canAdd: boolean;
  courses: NotesCourse[];
  courseCode: string | null;
  userName: string | null;
  userId: string | null;
  courseId: string;
  loading: boolean;
  bookmarks: number[];
  onBookmark?: (material: Material) => void;
  onBack: () => void;
  onOpen: (material: Material, siblings: Material[]) => void;
  onChanged: (next: Material[]) => void;
  onDeleted: (id: number) => void;
}) {
  const [kind, setKind] = useState<MaterialKind>(initialKind);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [postOpen, setPostOpen] = useState(false);
  const [sheet, setSheet] = useState<{ editing: Material | null } | null>(null);
  const [toast, setToast] = useState('');
  // Sort (Jim, 25 Dec 2026): recent first unless the user picks
  // otherwise; the choice is remembered per account on this
  // device. Saved/Recent views keep their own order.
  const [sort, setSort] = useState<MaterialSort>(() => loadMaterialSort(userId));
  const [sortOpen, setSortOpen] = useState(false);
  useEffect(() => { setSort(loadMaterialSort(userId)); }, [userId]);
  const chooseSort = (next: MaterialSort) => {
    setSort(next);
    saveMaterialSort(userId, next);
    setSortOpen(false);
  };
  // Phone back closes the sort menu first; closing any other way
  // pops the trap so entries never stack (GridMenu pattern).
  const sortTrapId = useRef(`material-sort-${Math.random().toString(36).slice(2)}`);
  const sortTrapActive = useRef(false);
  useEffect(() => {
    if (!sortOpen) return;
    window.history.pushState(
      historyStateWith(window.history.state, { bottomSheetTrap: sortTrapId.current }), '',
    );
    sortTrapActive.current = true;
    const onPop = () => {
      if (isBottomSheetTrapEntry(window.history.state, sortTrapId.current)) return;
      sortTrapActive.current = false;
      setSortOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (sortTrapActive.current && isBottomSheetTrapEntry(window.history.state, sortTrapId.current)) {
        sortTrapActive.current = false;
        window.history.back();
      }
    };
  }, [sortOpen]);
  const closeSort = () => setSortOpen(false);
  const counts = materialCounts(materials);
  const inKind = sortMaterials(
    materials.filter((material) => material.kind === kind),
    sort,
  );
  const visible = searchMaterials(inKind, query);
  const activeEntry = MATERIAL_KINDS.find((entry) => entry.kind === kind) ?? MATERIAL_KINDS[0];

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2200);
  };

  const handleDelete = async (material: Material) => {
    const ok = await confirmDialog(
      `Delete “${material.title}”? Students will no longer see it.`,
      { title: 'Delete material', confirmLabel: 'Delete', danger: true },
    );
    if (!ok) return;
    try {
      await deleteMaterial(material.id);
      onDeleted(material.id);
      showToast('Deleted');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete. Try again.');
    }
  };

  const groups = grouped
    ? [...new Map(visible.map((material) => [material.courseCode, visible.filter((m) => m.courseCode === material.courseCode)])).entries()]
    : [[title, visible] as [string, Material[]]];

  return (
    <main className="notes-course-page">
      <div className="relative flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to notes courses"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/75 text-[#16336d] shadow-[0_1px_4px_rgba(22,51,109,0.10)]"
          style={{ minHeight: 32, minWidth: 32 }}
        >
          <Icon name="chevron-left" className="h-5 w-5" strokeWidth={2.2} />
        </button>
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#5b6b84]">Notes</p>
        <span className="relative ml-auto flex items-center gap-1">
          <ExpandableSearch open={searchOpen} value={query}
            onOpenChange={setSearchOpen} onChange={setQuery}
            placeholder={grouped ? 'Search all courses' : 'Search in this course'}
            label={grouped ? 'Search all courses' : 'Search in this course'}
            expandedWidth="min(720px, calc(100vw - 40px))"
            className="absolute top-1/2 z-10 -translate-y-1/2"
            style={{ right: searchOpen ? 0 : canAdd ? 118 : 0 }} />
        {canAdd && (
          <button
            type="button"
            onClick={() => setPostOpen(true)}
            className="ml-auto shrink-0 rounded-full bg-[#16336d] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#102958]"
            style={{ minHeight: 0 }}
          >
            {activeEntry.addLabel}
          </button>
        )}
        </span>
      </div>
      <h1 className="mt-[7px] text-[25px] font-semibold leading-[1.15] tracking-[-0.02em] text-[#172235]">{title}</h1>
      {subtitle && <p className="mt-0.5 text-sm text-[#5b6b84]">{subtitle}</p>}

      <div className="relative mb-3 mt-3.5 flex items-stretch gap-2">
        <div
          role="tablist"
          aria-label="Material type"
          className="notes-seg relative flex min-w-0 flex-1 rounded-full bg-[#e2eaf6]/85 p-[5px] shadow-[inset_0_1px_3px_rgba(22,51,109,0.06)]"
        >
          <span
            aria-hidden
            className="notes-seg-thumb absolute bottom-[5px] top-[5px] rounded-full bg-white shadow-[0_2px_8px_rgba(22,51,109,0.14)] transition-transform duration-300 ease-out"
            style={{
              left: 5,
              width: `calc((100% - 10px) / ${MATERIAL_KINDS.length})`,
              transform: `translateX(${Math.max(0, MATERIAL_KINDS.findIndex((entry) => entry.kind === kind)) * 100}%)`,
            }}
          />
          {MATERIAL_KINDS.map((entry) => {
            const selected = kind === entry.kind;
            return (
              <button
                key={entry.kind}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setKind(entry.kind)}
                className={`relative z-10 min-w-0 flex-1 whitespace-nowrap rounded-full px-0.5 py-2.5 text-[14.5px] leading-none transition-colors duration-300 ${
                  selected
                    ? 'notes-seg-on font-bold text-[#172235]'
                    : 'font-semibold text-[#5b6b84]'
                }`}
                style={{ minHeight: 0 }}
              >
                {entry.label}
                <span className="ml-[3px] text-xs font-bold text-[#8a97ab]">{counts[entry.kind]}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="Sort materials"
          aria-haspopup="menu"
          aria-expanded={sortOpen}
          onClick={() => (sortOpen ? closeSort() : setSortOpen(true))}
          className="notes-sort-btn notes-sort-default flex w-11 shrink-0 items-center justify-center rounded-full bg-[#e2eaf6]/85 text-[#16336d] shadow-[inset_0_1px_3px_rgba(22,51,109,0.06)]"
          style={{ minHeight: 0, minWidth: 44 }}
        >
          <Icon name="sort" className="h-5 w-5" />
        </button>
        {sortOpen && (
          <>
            <button
              type="button"
              aria-hidden
              tabIndex={-1}
              className="fixed inset-0 z-30 cursor-default"
              style={{ minHeight: 0, minWidth: 0 }}
              onClick={closeSort}
            />
            <div
              role="menu"
              aria-label="Sort materials"
              className="picker-overlay absolute right-0 top-full z-40 mt-2 w-52 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl"
            >
              {MATERIAL_SORTS.map((entry) => {
                const selected = sort === entry.sort;
                return (
                  <button
                    key={entry.sort}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className="picker-option flex w-full items-center justify-between gap-2.5 px-4 py-3 text-left text-sm font-semibold"
                    onClick={() => chooseSort(entry.sort)}
                  >
                    {entry.label}
                    {selected && (
                      <span className="text-[#16336d]">
                        <Icon name="check" className="h-4 w-4" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>


      {loading && <Skeleton rows={3} card />}
      {!loading && visible.length === 0 && (
        <p className="rounded-[20px] border border-[#e7e8e3] bg-white px-4 py-4 text-center text-sm text-[#667085]">
          {query.trim()
            ? `Nothing matches “${query.trim()}” in ${activeEntry.label.toLowerCase()}.`
            : grouped
              ? `No ${activeEntry.label.toLowerCase()} yet.`
              : activeEntry.emptyLabel}
        </p>
      )}

      {groups.map(([groupTitle, rows]) => rows.length > 0 && (
        <section key={groupTitle} className={grouped ? 'mb-4' : ''}>
          {grouped && (
            <h2 className="mb-1.5 text-xs font-semibold tracking-wide text-[#667085]">
              {groupTitle} · {rows[0]?.courseName}
            </h2>
          )}
          <div className="overflow-hidden rounded-[20px] border border-[#e7e8e3] bg-white shadow-[0_3px_14px_rgba(22,51,109,0.06)]">
            {rows.map((material, index) => (
              <MaterialRow
                key={material.id}
                material={material}
                mine={courses.some((c) => c.code.toUpperCase() === material.courseCode.toUpperCase())}
                divided={index > 0}
                canManage={canManage}
                bookmarked={bookmarks.includes(material.id)}
                onBookmark={onBookmark ? () => onBookmark(material) : undefined}
                onOpen={() => onOpen(material, inKind)}
                onEdit={() => setSheet({ editing: material })}
                onDelete={() => void handleDelete(material)}
              />
            ))}
          </div>
        </section>
      ))}

      {toast && (
        <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}

      {postOpen && courseCode && (
        <PostForm
          courses={courses.some((c) => c.code.toUpperCase() === courseCode)
            ? courses : [{ code: courseCode, name: title }, ...courses]}
          initialCourse={courseCode} initialKind={kind} uploaderName={userName}
          onClose={() => setPostOpen(false)}
          onPosted={(posted) => {
            onChanged([...posted, ...materials.filter((m) => !posted.some((p) => p.id === m.id))]);
            setPostOpen(false);
            showToast('Posted');
          }} />
      )}
      {sheet && (
        <MaterialSheet
          kind={kind}
          courseId={courseId}
          editing={sheet.editing}
          onClose={() => setSheet(null)}
          onSaved={(saved, isNew) => {
            onChanged(isNew ? [saved, ...materials] : materials.map((m) => (m.id === saved.id ? saved : m)));
            setSheet(null);
            showToast(saved.conversionStatus === 'converting' ? 'Converting to PDF…' : isNew ? 'Added' : 'Saved');
          }}
        />
      )}
    </main>
  );
}

function MaterialSheet({
  kind, courseId, editing, onClose, onSaved,
}: {
  kind: MaterialKind;
  courseId: string;
  editing: Material | null;
  onClose: () => void;
  onSaved: (material: Material, isNew: boolean) => void;
}) {
  const effectiveKind = editing?.kind ?? kind;
  const [title, setTitle] = useState(editing?.title ?? '');
  const [details, setDetails] = useState(editing?.details ?? '');
  const [label, setLabel] = useState(editing?.label ?? '');
  const [linkUrl, setLinkUrl] = useState(editing?.linkUrl ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<MaterialInputErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const entry = MATERIAL_KINDS.find((item) => item.kind === effectiveKind) ?? MATERIAL_KINDS[0];
  const inputClass = 'w-full rounded-xl border border-[#dce4f2] bg-white px-3.5 py-2.5 text-sm text-[#172235] outline-none focus:border-[#16336d]';

  const save = async () => {
    const nextErrors = validateMaterialInput({
      kind: effectiveKind,
      title,
      label,
      linkUrl: effectiveKind === 'resources' ? linkUrl : '',
      file,
      editing: Boolean(editing),
      hasFile: Boolean(editing?.hasFile),
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (!navigator.onLine) {
      setFormError('You are offline. Connect to the internet, then try again — nothing was uploaded.');
      return;
    }
    // Resource PDF -> link: a new/changed link replaces the PDF
    // (server deletes it), so confirm before it is gone.
    if (editing?.hasFile && effectiveKind === 'resources' && !file
      && linkUrl.trim() && linkUrl.trim() !== (editing.linkUrl ?? '')) {
      const ok = await confirmDialog(
        'Replace the attached PDF with this link? The PDF will be deleted.',
        { title: 'Switch to link', confirmLabel: 'Replace PDF', danger: true },
      );
      if (!ok) return;
    }
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        const saved = await updateMaterial(editing.id, {
          title, details, label, linkUrl: effectiveKind === 'resources' ? linkUrl : (editing.linkUrl ?? ''),
        }, effectiveKind === 'resources' ? file : null);
        onSaved(saved, false);
      } else {
        const saved = await createMaterial({
          courseId, kind: effectiveKind, title, details, label,
          linkUrl: effectiveKind === 'resources' ? linkUrl : '', file,
        });
        onSaved(saved, true);
      }
    } catch (error) {
      setFormError(
        !navigator.onLine
          ? 'You went offline. Nothing was uploaded — try again when connected.'
          : error instanceof Error ? error.message : 'Could not save. Try again.',
      );
      setSaving(false);
    }
  };

  return (
    <BottomSheet label={editing ? `Edit ${entry.label.toLowerCase()}` : entry.addLabel} onClose={onClose}>
      {/* Save/Cancel keep focus on mousedown (TaskForm pattern):
          blurring first closes the keyboard, the sheet drops, and
          the tap misses Save / lands on the backdrop, closing the
          sheet unsaved — Jim's title edit that did not add. */}
      <div className="flex items-center justify-between px-1 pb-1 pt-1">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
          className="text-sm font-bold text-red-600"
          style={{ minHeight: 0 }}
        >
          Cancel
        </button>
        <h2 className="text-[15px] font-bold text-[#172235]">
          {editing ? 'Edit' : entry.addLabel}
        </h2>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void save()}
          disabled={saving}
          className="text-sm font-bold text-[#16336d] disabled:opacity-50"
          style={{ minHeight: 0 }}
        >
          {saving ? 'Saving…' : editing ? 'Save' : 'Add'}
        </button>
      </div>

      <div className="space-y-3 px-1 pb-2 pt-2">
        {formError && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">
            {formError}
          </p>
        )}
        <div>
          <label htmlFor="material-title" className="mb-1 block text-xs font-bold text-[#475467]">Title</label>
          <input
            id="material-title"
            data-autofocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={effectiveKind === 'slides' ? 'Lecture 17 — Abstract classes' : 'Unit 3 — Inheritance'}
            className={`${inputClass} ${errors.title ? invalidFieldClass : ''}`}
            {...invalidProps('material-title', errors.title)}
          />
          <FieldError id="material-title-error" message={errors.title} />
        </div>
        <div>
          <label htmlFor="material-details" className="mb-1 block text-xs font-bold text-[#475467]">
            Details <span className="font-semibold text-[#98a2b3]">(optional)</span>
          </label>
          <textarea
            id="material-details"
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder="What this covers…"
            rows={3}
            className={`${inputClass} resize-none`}
          />
        </div>
        <div>
          <label htmlFor="material-label" className="mb-1 block text-xs font-bold text-[#475467]">
            Label <span className="font-semibold text-[#98a2b3]">(optional)</span>
          </label>
          <input
            id="material-label"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Lectures 11–17"
            className={inputClass}
          />
        </div>

        {(!editing || effectiveKind === 'resources') && (
          <div>
            <span className="mb-1 block text-xs font-bold text-[#475467]">
              {editing ? 'PDF file (instead of the link)' : effectiveKind === 'resources' ? 'PDF file or link'
                : effectiveKind === 'slides' ? 'PDF, PPT or PPTX file' : 'PDF file'}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept={effectiveKind === 'slides'
                ? 'application/pdf,.pdf,.ppt,.pptx,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation'
                : 'application/pdf,.pdf'}
              className="sr-only"
              aria-label={effectiveKind === 'slides' ? 'Choose PDF, PPT or PPTX file' : 'Choose PDF file'}
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                setFile(chosen);
                if (chosen) {
                  const fileErrors = validateMaterialInput({
                    kind: effectiveKind, title: title || 'x', file: chosen,
                  });
                  setErrors((prev) => ({ ...prev, file: fileErrors.file }));
                }
              }}
            />
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
              className={`flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3.5 py-3 text-left text-sm font-semibold ${
                errors.file ? 'border-[#d92d20] text-red-700' : 'border-[#aebfd9] text-[#16336d]'
              }`}
              {...invalidProps('material-file', errors.file)}
            >
              <Icon name="upload" className="h-5 w-5 shrink-0" />
              <span className="min-w-0 break-words">
                {file ? `${file.name} · ${formatMaterialSize(file.size)}`
                  : effectiveKind === 'slides' ? 'Choose PDF, PPT or PPTX (max 10 MB)' : 'Choose PDF (max 10 MB)'}
              </span>
            </button>
            <FieldError id="material-file-error" message={errors.file} />
          </div>
        )}

        {editing?.hasFile && (
          <p className="rounded-xl bg-[#eef2fa] px-3 py-2 text-xs font-semibold text-[#16336d]">
            {editing.originalFormat
              ? `${editing.originalFormat.toUpperCase()} attached${editing.conversionStatus === 'converting' ? ' · converting to PDF…' : editing.conversionStatus === 'failed' ? ' · conversion failed' : ' · converted to PDF'}. Delete and re-add to replace the file.`
              : `PDF attached${editing.sizeBytes ? ` · ${formatMaterialSize(editing.sizeBytes)}` : ''}.${effectiveKind === 'resources' ? ' Choose a new PDF above to replace it, or paste a link below to switch to a link.' : ' Delete and re-add to replace the file.'}`}
          </p>
        )}

        {effectiveKind === 'resources' && (
          <div>
            <label htmlFor="material-link" className="mb-1 block text-xs font-bold text-[#475467]">
              Link <span className="font-semibold text-[#98a2b3]">(instead of a PDF)</span>
            </label>
            <input
              id="material-link"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder="https://…"
              inputMode="url"
              className={`${inputClass} ${errors.linkUrl ? invalidFieldClass : ''}`}
              {...invalidProps('material-link', errors.linkUrl)}
            />
            <FieldError id="material-link-error" message={errors.linkUrl} />
          </div>
        )}

      </div>
    </BottomSheet>
  );
}
