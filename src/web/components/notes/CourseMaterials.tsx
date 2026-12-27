import { useEffect, useRef, useState, MouseEvent } from 'react';
import {
  MATERIAL_KINDS, MATERIAL_SORTS, formatMaterialSize,
  materialCounts, materialIconName, materialMeta, searchMaterials,
  sortMaterials, validateMaterialInput,
  type Material, type MaterialInputErrors, type MaterialKind, type MaterialSort,
} from '@shared/materials';
import { historyStateWith, isBottomSheetTrapEntry } from '@shared/backNavigation';
import { Icon, Skeleton } from '../shared';
import BottomSheet from '../shared/BottomSheet';
import PostForm from './PostForm';
import ExpandableSearch from '../shared/ExpandableSearch';
import { confirmDialog } from '../shared/ConfirmDialog';
import { FieldError, invalidFieldClass, invalidProps } from '../shared/FieldError';
import {
  createMaterial, deleteMaterial, loadMaterialSort, saveMaterialSort, updateMaterial } from './materialStore';
import { useMaterialPages } from './FeedPost';
import type { NotesCourse } from './NotesPage';

export function MaterialRow({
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

export default function CourseMaterials({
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
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#667085]">Notes</p>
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
      {subtitle && <p className="mt-0.5 text-sm text-[#667085]">{subtitle}</p>}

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
                    : 'font-semibold text-[#667085]'
                }`}
                style={{ minHeight: 0 }}
              >
                {entry.label}
                <span className="ml-[3px] text-xs font-bold text-[#98a2b3]">{counts[entry.kind]}</span>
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
          <label htmlFor="material-title" className="mb-1 block text-xs font-bold text-[#344054]">Title</label>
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
          <label htmlFor="material-details" className="mb-1 block text-xs font-bold text-[#344054]">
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
          <label htmlFor="material-label" className="mb-1 block text-xs font-bold text-[#344054]">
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
            <span className="mb-1 block text-xs font-bold text-[#344054]">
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
            <label htmlFor="material-link" className="mb-1 block text-xs font-bold text-[#344054]">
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
