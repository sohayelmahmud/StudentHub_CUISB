import { useState } from 'react';
import {
  MATERIAL_KINDS, type Material, type MaterialKind, type MaterialPost } from '@shared/materials';
import { useDocThumb } from '@/lib/thumbnails';
import { Icon } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import PostForm from './PostForm';
import PopupMenu from '../shared/PopupMenu';
import {
  materialFileUrl,
  deleteMaterialPost } from '../notes/materialStore';

const AVATAR_COLOURS = ['#16336d', '#0e7490', '#9a3412', '#166534', '#6d28d9', '#b45309'];

export function kindLabel(kind: MaterialKind): string {
  return MATERIAL_KINDS.find((entry) => entry.kind === kind)?.label ?? kind;
}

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
export function useMaterialPages(material: Material, mine = true): number | null {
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
      <span className={`block font-bold leading-[1.3] text-[#172235] ${small ? 'min-h-[25px] text-[10.5px] leading-[1.2]' : 'text-sm'}`}>
        {material.title}
      </span>
      {stacked ? (<>
        <span className="mt-auto block pt-1">
        {label && <span className="block text-[11px] text-[#98a2b3]">{label}</span>}
        {tail && <span className="block text-[11px] text-[#98a2b3]">{tail}</span>}
        </span>
      </>) : (
        <span className={`mt-auto block pt-1 text-[#98a2b3] ${small ? 'text-[9.5px]' : 'text-[10.5px]'}`}>
          {[label, tail].filter(Boolean).join(' · ')}
        </span>
      )}
    </span>
  );
}

/** Feed post with thumbnails, mock 11-feed-thumbnails3 (Jim,
 *  27 Dec 2026): caption, details reference section, 1 = long
 *  row, 2 = side by side, 3+ = grid with smaller titles. */
export default function FeedPost({ post, bookmarked, onBookmark, onOpen, canManage, onEditPost, onDeletePost, courses, uploaderName }: {
  post: MaterialPost;
  bookmarked: boolean;
  onBookmark?: () => void;
  onOpen: (material: Material) => void;
  canManage?: boolean;
  onEditPost?: () => void;
  courses: { code: string; name: string }[];
  uploaderName: string | null;
  onDeletePost?: (documents: boolean) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const postId = post.attachments[0]?.postId ?? null;
  const name = post.uploaderName ?? 'StudentHub';
  const colour = AVATAR_COLOURS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_COLOURS.length];
  const detailed = post.attachments.filter((m) => m.details?.trim());
  const details = detailed.length > 0 && (
    <div className="mt-2 border-l-2 border-[rgba(10,42,107,0.25)] py-0.5 pl-2.5 text-[12.5px] leading-[1.45] text-[#667085]">
      <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-[0.1em] text-[#98a2b3]">Details</span>
      {post.attachments.length === 1
        ? <p>{detailed[0].details}</p>
        : detailed.map((m) => (
          <p key={m.id}><span className="font-bold text-[#344054]">{m.title}:</span> {m.details}</p>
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
          <span className="block truncate text-[15.5px] font-bold leading-normal text-[#172235]">{name}</span>
          <span className="block text-[12.5px] leading-normal text-[#667085]">{relativeTime(post.createdAt)}</span>
        </span>
        {canManage && postId && (
          <span className="relative">
            <button type="button" aria-label="Post options" onClick={() => setMenuOpen((v) => !v)}
              className="flex h-8 w-8 items-center justify-center text-[#667085]" style={{ minHeight: 32, minWidth: 32 }}>
              <Icon name="more" className="h-5 w-5" />
            </button>
            {menuOpen && (
              <PopupMenu onClose={() => setMenuOpen(false)}>
                <button type="button" className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-[#344054]"
                  style={{ minHeight: 0 }} onClick={() => { setMenuOpen(false); setEditing(true); }}>
                  <Icon name="pencil" className="h-[18px] w-[18px] shrink-0" /> Edit post
                </button>
                <button type="button" className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold text-red-600"
                  style={{ minHeight: 0 }} onClick={() => { setMenuOpen(false); setDeleting(true); }}>
                  <Icon name="trash" className="h-[18px] w-[18px] shrink-0" /> Delete
                </button>
              </PopupMenu>
            )}
          </span>
        )}
      </div>
      {post.caption && (
        <p className="mt-2 whitespace-pre-wrap text-[15px] leading-[1.45] text-[#172235]">{post.caption}</p>
      )}
      {!post.caption && details}
      <p className="mt-[5px] text-[12.5px] leading-normal text-[#667085]">
        <span className="font-bold text-[#16336d]">{courses.find((c) => c.code.toUpperCase() === post.courseCode.toUpperCase())?.name ?? post.courseCode}</span>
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
          className={`mt-[7px] flex items-center gap-1.5 text-[13px] font-bold ${bookmarked ? 'text-[#16336d]' : 'text-[#667085]'}`}
          style={{ minHeight: 0 }}>
          <Icon name="bookmark" className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} strokeWidth={2} />
          {bookmarked ? 'Saved' : 'Save'}
        </button>
      )}
      {editing && postId && (
        <PostForm courses={courses} initialCourse={post.courseCode} initialKind={post.kind}
          uploaderName={uploaderName} onClose={() => setEditing(false)}
          editPost={{ id: postId, caption: post.caption, course: post.courseCode,
            kind: post.kind, teacherName: post.teacherName, attachments: post.attachments }}
          onPosted={() => { setEditing(false); onEditPost?.(); }} />
      )}
      {deleting && postId && (
        <BottomSheet label="Delete post" onClose={() => setDeleting(false)}>
          <div className="p-4 pb-[calc(env(safe-area-inset-bottom)+88px)]">
            <h3 className="text-base font-bold text-[#172235]">Delete post?</h3>
            <p className="mt-1 text-sm text-[#667085]">Only the post, or the documents too?</p>
            <div className="mt-4 space-y-2">
              <button type="button" disabled={busy} className="block w-full rounded-xl border border-[#d0d5dd] px-3.5 py-3 text-left text-sm font-bold text-[#344054]" style={{minHeight:0}}
                onClick={async () => { setBusy(true); try { await deleteMaterialPost(postId, false); onDeletePost?.(false); } finally { setBusy(false); } }}>
                Delete post only
                <span className="block text-xs font-normal text-[#667085]">Documents stay in the course list</span>
              </button>
              <button type="button" disabled={busy} className="block w-full rounded-xl border border-[#f3c6c0] px-3.5 py-3 text-left text-sm font-bold text-red-600" style={{minHeight:0}}
                onClick={async () => { setBusy(true); try { await deleteMaterialPost(postId, true); onDeletePost?.(true); } finally { setBusy(false); } }}>
                Delete post and documents
                <span className="block text-xs font-normal text-[#667085]">Documents are removed everywhere</span>
              </button>
              <button type="button" className="block w-full py-2 text-center text-sm font-bold text-[#667085]" style={{minHeight:0}} onClick={() => setDeleting(false)}>Cancel</button>
            </div>
          </div>
        </BottomSheet>
      )}
    </article>
  );
}

