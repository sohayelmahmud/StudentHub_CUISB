import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  canManageMaterials, feedPosts, materialIsOpenable,
  type Material, type MaterialPost,
} from '@shared/materials';
import { mergeSavedPapers } from '@shared/savedPapers';
import { GUEST_MERGED_EVENT } from '@/lib/activeAccount';
import { Skeleton } from '../shared';
import type { NotesCourse } from '../notes/NotesPage';
import FeedPost, { kindLabel } from './FeedPost';
import PostForm from './PostForm';
import {
  applyMaterialBookmarkToggle, fetchFeedPage, fetchSavedMaterials, loadCachedFeed, saveCachedFeed,
  forgetMaterialBookmark, hasSyncedMaterialBookmarks, loadMaterialBookmarks,
  loadPendingMaterialSaved, markMaterialBookmarksSynced, materialFileUrl,
  rememberRecentMaterial, setLocalMaterialBookmarks, setPendingMaterialSaved,
  setSavedMaterial, deleteMaterial, updateMaterial,
} from '../notes/materialStore';

const PaperViewer = lazy(() => import('../papers/PaperViewer'));

// The feed lives on the Home toggle (Jim, 27 Dec 2026): the
// hero card goes, feed fills below the greeting. Posts come
// from the server, own courses only, 10 at a time, lazy on
// scroll — never every material.
export default function FeedPage({
  myCourses,
  isOwner,
  userId,
  userName,
  postSignal,
}: {
  myCourses: NotesCourse[];
  isOwner: boolean;
  userId: string | null;
  userName: string | null;
  // Header post button (in the profile slot) bumps this.
  postSignal: number;
}) {
  const canManage = canManageMaterials(isOwner);
  const canBookmark = Boolean(userId);
  const [feed, setFeed] = useState<MaterialPost[] | null>(() => loadCachedFeed(userId));
  const [feedCursor, setFeedCursor] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState('');
  const [postOpen, setPostOpen] = useState(false);
  const [openMaterial, setOpenMaterial] = useState<Material | null>(null);
  const [openSet, setOpenSet] = useState<Material[]>([]);
  const [bookmarks, setBookmarks] = useState<number[]>(() => loadMaterialBookmarks(userId));
  const feedSentinelRef = useRef<HTMLDivElement>(null);
  const myCodesKey = myCourses.map((course) => course.code.toUpperCase()).join(',');

  useEffect(() => {
    if (postSignal > 0 && canManage) setPostOpen(true);
  }, [postSignal, canManage]);

  useEffect(() => { setBookmarks(loadMaterialBookmarks(userId)); }, [userId]);
  useEffect(() => {
    if (!canBookmark || !userId) return;
    const scope = userId;
    let cancelled = false;
    const syncBookmarks = () => {
      void fetchSavedMaterials(scope).then(async (result) => {
        if (!result || cancelled) return;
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
        const fresh = await fetchSavedMaterials(scope);
        if (cancelled) return;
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

  const handleBookmark = (material: Material) => {
    const on = applyMaterialBookmarkToggle(material.id, userId, bookmarks.includes(material.id));
    setBookmarks(loadMaterialBookmarks(userId));
    setToast(on ? 'Saved to bookmarks' : 'Bookmark removed');
    window.setTimeout(() => setToast(''), 1800);
  };

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      setFeedLoading(true);
      void fetchFeedPage(myCodesKey ? myCodesKey.split(',') : [], null)
        .then((page) => {
          if (cancelled) return;
          setFeed(page.posts); setFeedCursor(page.nextCursor); setLoadError('');
          saveCachedFeed(userId, page.posts);
        })
        .catch(() => {
          if (!cancelled) {
            // Offline: cached feed stands, no error poster.
            const cached = loadCachedFeed(userId);
            setFeed((prev) => prev ?? cached ?? []);
            if (!cached?.length) setLoadError('Could not load the feed. Check your connection and reopen.');
          }
        })
        .finally(() => { if (!cancelled) setFeedLoading(false); });
    };
    refresh();
    window.addEventListener('online', refresh);
    return () => { cancelled = true; window.removeEventListener('online', refresh); };
  }, [myCodesKey, userId]);

  // Lazy feed: next page when the sentinel nears the viewport.
  useEffect(() => {
    const node = feedSentinelRef.current;
    if (!node || !feedCursor || feedLoading) return;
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
  }, [feedCursor, feedLoading, myCodesKey, feed?.length]);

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

  const handleOpen = (material: Material, siblings: Material[]) => {
    if (!materialIsOpenable(material)) {
      setToast(material.conversionStatus === 'failed'
        ? 'Conversion failed. The owner can retry it.'
        : 'Still converting to PDF. Try again in a moment.');
      window.setTimeout(() => setToast(''), 2400);
      return;
    }
    rememberRecentMaterial(material, userId);
    if (material.hasFile) {
      setOpenSet(siblings.filter((entry) => entry.hasFile));
      setOpenMaterial(material);
    } else if (material.linkUrl) {
      window.open(material.linkUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <section className="mt-3 pb-16">
      {loadError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{loadError}</p>
      )}
      {toast && (
        <p role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
      {feed === null ? <Skeleton rows={4} card /> : feed.length === 0 ? (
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
              courses={myCourses} uploaderName={userName}
              onEditPost={() => { void fetchFeedPage(myCourses.map((c) => c.code), null)
                .then((page) => { setFeed(page.posts); setFeedCursor(page.nextCursor); }).catch(() => {}); }}
              onDeletePost={(documents) => {
                setFeed((prev) => (prev ?? []).filter((item) => item.key !== post.key));
                if (documents) {
                  for (const m of post.attachments) forgetMaterialBookmark(m.id, userId);
                  setBookmarks(loadMaterialBookmarks(userId));
                }
              }}
              onOpen={(material) => handleOpen(material, post.attachments)} />
          ))}
          <div ref={feedSentinelRef} aria-hidden className="h-2" />
          {feedLoading && feedCursor && (
            <p className="py-3 text-center text-xs text-[#98a2b3]">Loading more…</p>
          )}
        </div>
      )}
      {postOpen && (
        <PostForm courses={myCourses} initialCourse={null} initialKind="slides"
          uploaderName={userName} onClose={() => setPostOpen(false)}
          onPosted={(posted) => {
            setFeed((prev) => [...feedPosts(posted, myCourses.map((c) => c.code)),
              ...(prev ?? []).filter((post) => !posted.some((m) => post.attachments.some((a) => a.id === m.id)))]);
            setPostOpen(false);
            setToast('Posted');
            window.setTimeout(() => setToast(''), 1800);
          }} />
      )}
      {openMaterial && (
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
            backLabel="Back to feed"
            onNavigate={(paper) => {
              const next = openSet.find((entry) => entry.id === paper.id);
              if (next) {
                rememberRecentMaterial(next, userId);
                setOpenMaterial(next);
              }
            }}
            onEdit={canManage ? async (title) => { const saved = await updateMaterial(openMaterial.id, {title, details: openMaterial.details ?? '', label: openMaterial.label ?? '', linkUrl: openMaterial.linkUrl ?? ''}); setOpenMaterial(saved); } : undefined}
            onDelete={canManage ? async () => { await deleteMaterial(openMaterial.id); closeViewer(); } : undefined}
            onBack={closeViewer}
          />
        </Suspense>
      )}
    </section>
  );
}
