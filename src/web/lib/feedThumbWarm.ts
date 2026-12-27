import {
  fetchFeedPage, loadCachedFeed, materialFileUrl, saveCachedFeed,
} from '@/components/notes/materialStore';
import { loadDocThumb } from './thumbnails';

// Load order (Jim, 27 Dec 2026): Home first, then feed thumbnails,
// then BFS prefetch of the rest. This runs right after Home is up —
// before the idle BFS queue starts — so opening the feed toggle
// shows thumbnails instead of placeholders. First feed page only
// (own courses, server-paginated); failures/offline fall back to
// the cached feed, and a cap keeps a hung network from holding the
// BFS queue forever (thumbnails keep loading in the background).
const WARM_CAP_MS = 15_000;

export async function warmFeedThumbs(courseCodes: string[], userId: string | null): Promise<void> {
  const warm = (async () => {
    let posts = loadCachedFeed(userId) ?? [];
    try {
      const page = await fetchFeedPage(courseCodes, null);
      posts = page.posts;
      saveCachedFeed(userId, posts);
    } catch { /* offline: cached feed stands */ }
    const files = posts.flatMap((post) => post.attachments).filter((m) => m.hasFile);
    await Promise.all(files.map((m) => loadDocThumb(`material:${m.id}`, materialFileUrl(m))));
  })();
  await Promise.race([
    warm.catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, WARM_CAP_MS)),
  ]);
}
