import { useEffect, useRef, useState } from 'react';
import {
  MATERIAL_KINDS, formatMaterialSize, validateMaterialInput,
  type Material, type MaterialKind,
} from '@shared/materials';
import { Icon } from '../shared';
import { confirmDialog } from '../shared/ConfirmDialog';
import {
  createMaterial, createMaterialPost, deleteMaterial, fetchTeachers, updateMaterial, updateMaterialPost, type TeacherChoice,
} from './materialStore';
import type { NotesCourse } from './NotesPage';

interface Attachment {
  key: number;
  id?: number;
  title: string;
  label: string;
  details: string;
  file: File | null;
  linkUrl: string;
}
export interface EditPost {
  id: number; caption: string | null; course: string; kind: MaterialKind;
  teacherName: string | null; attachments: Material[];
}

let nextKey = 1;
const titleFromFile = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

// Full-page post form (Jim, 27 Dec 2026): like Facebook's New
// post, not a popup. Course + type small dropdowns side by side,
// Add teacher button, full-width caption, many documents/links
// each with its own title, fit-content bottom bar.
export default function PostForm({
  courses, initialCourse, initialKind, uploaderName, onClose, onPosted, editPost,
}: {
  courses: NotesCourse[];
  initialCourse: string | null;
  initialKind: MaterialKind;
  uploaderName: string | null;
  onClose: () => void;
  onPosted: (materials: Material[]) => void;
  editPost?: EditPost;
}) {
  const [course, setCourse] = useState(editPost?.course ?? initialCourse ?? courses[0]?.code ?? '');
  const [kind, setKind] = useState<MaterialKind>(editPost?.kind ?? initialKind);
  const [caption, setCaption] = useState(editPost?.caption ?? '');
  const [teacher, setTeacher] = useState<TeacherChoice | null>(null);
  // One field beside the icon (Jim, 27 Dec 2026): type to search,
  // or write a full name and it becomes a new teacher on post.
  const [teacherText, setTeacherText] = useState(editPost?.teacherName ?? '');
  const [teacherOpen, setTeacherOpen] = useState(false);
  const teacherBoxRef = useRef<HTMLDivElement>(null);
  const [teachers, setTeachers] = useState<TeacherChoice[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>(
    () => (editPost?.attachments ?? []).map((m) => ({
      key: nextKey++, id: m.id, title: m.title, label: m.label ?? '',
      details: m.details ?? '', file: null, linkUrl: m.linkUrl ?? '',
    })));
  const [error, setError] = useState('');
  const [posting, setPosting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceKey = useRef<number | null>(null);

  // Phone back closes the form, like a page.
  useEffect(() => {
    window.history.pushState({ postForm: true }, '');
    const onPop = () => onClose();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!teacherOpen) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchTeachers(course, teacher ? '' : teacherText).then((list) => {
        if (!cancelled) setTeachers(list);
      });
    }, 200);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [teacherOpen, course, teacherText, teacher]);

  useEffect(() => {
    if (!teacherOpen) return;
    const onDown = (event: PointerEvent) => {
      if (!teacherBoxRef.current?.contains(event.target as Node)) setTeacherOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [teacherOpen]);

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    setAttachments((prev) => [
      ...prev,
      ...[...files].map((file) => ({
        key: nextKey++, title: titleFromFile(file.name), label: '', details: '', file, linkUrl: '',
      })),
    ]);
  };
  const addLink = () => setAttachments((prev) => [
    ...prev, { key: nextKey++, title: '', label: '', details: '', file: null, linkUrl: '' },
  ]);

  const post = async () => {
    if (!course) { setError('Choose a course.'); return; }
    if (attachments.length === 0) { setError('Add at least one document or link.'); return; }
    for (const attachment of attachments) {
      const errors = validateMaterialInput({
        kind, title: attachment.title,
        linkUrl: attachment.linkUrl, file: attachment.file ?? (attachment.id ? new File(['x'], 'x.pdf') : null),
      });
      const first = errors.title ?? errors.file ?? errors.linkUrl;
      if (first) { setError(first); return; }
      if (attachment.linkUrl.trim() && !attachment.linkUrl.trim().startsWith('https://')) {
        setError('Links must start with https://.'); return;
      }
    }
    if (!teacher && teacherText.trim() && teacherText.trim() !== (editPost?.teacherName ?? '')) {
      const ok = await confirmDialog(
        `"${teacherText.trim()}" will be added as a new teacher and linked to this course.`,
        { title: 'New teacher', confirmLabel: editPost ? 'Save' : 'Post' });
      if (!ok) return;
    }
    if (!navigator.onLine) { setError('You are offline. Nothing was posted.'); return; }
    setPosting(true); setError('');
    const posted: Material[] = [];
    try {
      if (editPost) {
        await updateMaterialPost(editPost.id, {
          caption, courseId: course, kind,
          teacherId: teacher?.id ?? null,
          teacherName: teacher ? '' : teacherText.trim(),
        });
        const kept = new Set(attachments.map((a) => a.id).filter(Boolean));
        for (const old of editPost.attachments) {
          if (!kept.has(old.id)) await deleteMaterial(old.id);
        }
        for (const attachment of attachments) {
          if (attachment.id && attachment.file) {
            // Replace: old file deleted server/B2/KV, new uploaded.
            await deleteMaterial(attachment.id);
            posted.push(await createMaterial({
              postId: editPost.id, courseId: course, kind, title: attachment.title,
              details: attachment.details, label: attachment.label,
              linkUrl: '', file: attachment.file,
            }));
          } else if (attachment.id) {
            posted.push(await updateMaterial(attachment.id, {
              title: attachment.title, label: attachment.label,
              details: attachment.details, linkUrl: attachment.linkUrl,
              courseId: course, kind,
            }));
          } else {
            posted.push(await createMaterial({
              postId: editPost.id, courseId: course, kind, title: attachment.title,
              details: attachment.details, label: attachment.label,
              linkUrl: attachment.file ? '' : attachment.linkUrl, file: attachment.file,
            }));
          }
        }
        onPosted(posted);
        return;
      }
      const postId = await createMaterialPost({
        courseId: course, kind, caption,
        teacherId: teacher?.id ?? null,
        teacherName: teacher ? '' : teacherText.trim(),
      });
      for (const attachment of attachments) {
        posted.push(await createMaterial({
          postId, courseId: course, kind, title: attachment.title,
          details: attachment.details, label: attachment.label,
          linkUrl: attachment.file ? '' : attachment.linkUrl, file: attachment.file,
        }));
      }
      onPosted(posted);
    } catch (err) {
      if (posted.length) onPosted(posted);
      setError(err instanceof Error ? err.message : 'Could not post. Try again.');
      setPosting(false);
    }
  };

  const update = (key: number, patch: Partial<Attachment>) =>
    setAttachments((prev) => prev.map((a) => a.key === key ? { ...a, ...patch } : a));
  const selectClass = 'post-select min-w-0 appearance-none bg-transparent pr-5 text-sm font-bold text-[#172235]';
  return (
    <main className="post-form fixed inset-0 z-40 overflow-y-auto px-5 pb-32 pt-4">
      <div className="mx-auto max-w-[560px]">
        <div className="flex items-center">
          <button type="button" aria-label="Close" onClick={() => window.history.back()}
            className="flex h-9 w-9 items-center justify-center text-[#667085]" style={{ minHeight: 36, minWidth: 36 }}>
            <Icon name="x" className="h-5 w-5" />
          </button>
          <h1 className="flex-1 text-center text-[17px] font-extrabold text-[#172235]">{editPost ? 'Edit post' : 'New post'}</h1>
          <button type="button" disabled={posting} onClick={() => void post()}
            className="rounded-full bg-[#16336d] px-[18px] py-2 text-sm font-extrabold text-white disabled:opacity-50" style={{ minHeight: 0 }}>
            {posting ? 'Saving…' : editPost ? 'Save' : 'Post'}
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <span className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[#16336d] text-lg font-extrabold text-white">
            {(uploaderName ?? 'S').slice(0, 1).toUpperCase()}
          </span>
          <span>
            <span className="block text-[16.5px] font-bold text-[#172235]">{uploaderName ?? 'You'}</span>
            <span className="block text-[12.5px] text-[#667085]">Your courses can see this</span>
          </span>
        </div>

        <div className="mt-4 flex items-center gap-[22px] border-b border-[#e7e8e3] pb-[13px]">
          <span className="relative flex min-w-0 flex-1 items-center">
            <select aria-label="Course" value={course} onChange={(e) => setCourse(e.target.value)} className={`${selectClass} w-full truncate`}>
              {courses.map((entry) => (
                <option key={entry.code} value={entry.code}>{entry.name}</option>
              ))}
            </select>
            <Icon name="chevron-down" className="pointer-events-none absolute right-0 h-[15px] w-[15px] text-[#98a2b3]" />
          </span>
          <span className="relative flex shrink-0 items-center">
            <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as MaterialKind)} className={selectClass}>
              {MATERIAL_KINDS.map((entry) => (
                <option key={entry.kind} value={entry.kind}>{entry.label}</option>
              ))}
            </select>
            <Icon name="chevron-down" className="pointer-events-none absolute right-0 h-[15px] w-[15px] text-[#98a2b3]" />
          </span>
        </div>

        <div ref={teacherBoxRef} className="border-b border-[#e7e8e3]">
          <div className="flex items-center gap-[9px] py-[13px] text-[#16336d]">
            <Icon name="users" className="h-[19px] w-[19px] shrink-0" />
            <input value={teacherText} aria-label="Add teacher" placeholder="Add teacher"
              onFocus={() => setTeacherOpen(true)}
              onChange={(e) => { setTeacherText(e.target.value); setTeacher(null); setTeacherOpen(true); }}
              className="post-input min-w-0 flex-1 bg-transparent text-sm font-bold text-[#16336d] placeholder:font-bold placeholder:text-[#16336d]" />
            {teacherText && (
              <button type="button" aria-label="Clear teacher" style={{ minHeight: 0, minWidth: 0 }}
                onClick={() => { setTeacherText(''); setTeacher(null); }}>
                <Icon name="x" className="h-4 w-4 text-[#98a2b3]" />
              </button>
            )}
          </div>
          {teacherOpen && (
            <div className="max-h-52 overflow-y-auto pb-2">
              {teachers.map((entry) => (
                <button key={entry.id} type="button"
                  onClick={() => { setTeacher(entry); setTeacherText(entry.name); setTeacherOpen(false); }}
                  className="flex w-full items-center justify-between py-2 text-left text-sm font-semibold text-[#172235]" style={{ minHeight: 0 }}>
                  <span>{entry.name}</span>
                  {entry.linked && <span className="text-xs font-bold text-[#16336d]">This course</span>}
                </button>
              ))}
              {teachers.length === 0 && teacherText.trim() && (
                <p className="py-2 text-sm text-[#667085]">No teacher found. Posting will add “{teacherText.trim()}” as a new teacher.</p>
              )}
            </div>
          )}
        </div>

        <textarea value={caption} onChange={(e) => setCaption(e.target.value)}
          placeholder="Write a caption…" aria-label="Caption" rows={3}
          className="post-input mt-[18px] w-full resize-none bg-transparent text-[19px] font-medium leading-[1.45] text-[#172235] placeholder:text-[#98a2b3]" />

        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>}

        {attachments.length > 0 && (
          <p className="mb-0.5 mt-4 text-xs font-bold uppercase tracking-[0.06em] text-[#98a2b3]">
            {attachments.length} attachment{attachments.length === 1 ? '' : 's'}
          </p>
        )}
        <div>
          {attachments.map((attachment) => (
            <div key={attachment.key} className="flex items-start gap-[13px] border-b border-[#e7e8e3] py-[13px]">
              <span className={`flex h-16 w-[52px] shrink-0 items-center justify-center rounded-[9px] ${attachment.linkUrl && !attachment.file && !attachment.id ? 'border border-[#e7e8e3] text-[#16336d]' : 'bg-[#16336d] text-white'}`}>
                <Icon name={attachment.linkUrl && !attachment.file && !attachment.id ? 'link' : 'pdf'} className="h-6 w-6" />
              </span>
              <span className="min-w-0 flex-1">
                <input value={attachment.title} aria-label="Attachment title" placeholder="Title"
                  onChange={(e) => update(attachment.key, { title: e.target.value })}
                  className="post-input w-full bg-transparent text-[15px] font-bold leading-[1.3] text-[#172235] placeholder:text-[#98a2b3]" />
                <input value={attachment.label} aria-label="Attachment label" placeholder="Label"
                  onChange={(e) => update(attachment.key, { label: e.target.value })}
                  className="post-input mt-[3px] w-full bg-transparent text-[12.5px] text-[#667085] placeholder:text-[#98a2b3]" />
                <input value={attachment.details} aria-label="Attachment details" placeholder="Details"
                  onChange={(e) => update(attachment.key, { details: e.target.value })}
                  className="post-input mt-[3px] w-full bg-transparent text-[12.5px] text-[#98a2b3] placeholder:text-[#98a2b3]" />
                {attachment.file
                  ? <span className="block text-[12.5px] text-[#667085]">{attachment.file.name} · {formatMaterialSize(attachment.file.size)}</span>
                  : attachment.id && !attachment.linkUrl ? null : (
                    <input value={attachment.linkUrl} aria-label="Link" placeholder="https://…"
                      onChange={(e) => update(attachment.key, { linkUrl: e.target.value })}
                      className="post-input mt-[3px] w-full bg-transparent text-[12.5px] text-[#667085] placeholder:text-[#98a2b3]" />
                  )}
              </span>
              <span className="flex shrink-0 gap-3.5 pt-[3px] text-[#98a2b3]">
                {attachment.id && (
                  <button type="button" aria-label="Replace file" style={{ minHeight: 0, minWidth: 0 }}
                    onClick={() => { replaceKey.current = attachment.key; replaceRef.current?.click(); }}>
                    <Icon name="pencil" className="h-[17px] w-[17px]" />
                  </button>
                )}
                <button type="button" aria-label="Remove attachment" style={{ minHeight: 0, minWidth: 0 }}
                  onClick={() => setAttachments((prev) => prev.filter((a) => a.key !== attachment.key))}>
                  <Icon name="x" className="h-[17px] w-[17px]" />
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>

      <input ref={replaceRef} type="file" className="sr-only" aria-label="Replace file"
        accept={kind === 'slides' ? 'application/pdf,.pdf,.ppt,.pptx' : 'application/pdf,.pdf'}
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = '';
          if (file) update(replaceKey.current ?? -1, { file, linkUrl: '' }); }} />
      <input ref={fileRef} type="file" multiple className="sr-only" aria-label="Choose documents"
        accept={kind === 'slides' ? 'application/pdf,.pdf,.ppt,.pptx' : 'application/pdf,.pdf'}
        onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <div className="post-addbar fixed bottom-[calc(env(safe-area-inset-bottom)+16px)] left-1/2 flex -translate-x-1/2 items-center rounded-full border border-[#e7e8e3] bg-white p-[5px] shadow-[0_10px_26px_rgba(10,25,60,0.16)]">
        <button type="button" onClick={() => fileRef.current?.click()}
          className="flex items-center gap-[7px] px-[18px] py-2.5 text-[14.5px] font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          <Icon name="pdf" className="h-[17px] w-[17px]" /> Documents
        </button>
        <span aria-hidden className="h-6 w-px bg-[#e7e8e3]" />
        <button type="button" onClick={addLink}
          className="flex items-center gap-[7px] px-[18px] py-2.5 text-[14.5px] font-bold text-[#16336d]" style={{ minHeight: 0 }}>
          <Icon name="link" className="h-[17px] w-[17px]" /> Link
        </button>
      </div>
    </main>
  );
}
