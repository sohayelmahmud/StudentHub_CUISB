import { Icon, type IconName } from '../shared';

// Next-exam resources (Jim, 28 Dec 2026): past papers and course
// materials share one row, half each. When only one side has
// anything it takes the full width; when neither does, no card.
export default function ExamResourceLinks({
  courseCode,
  papers,
  materials,
  onOpenPapers,
  onOpenNotes,
  variant,
}: {
  courseCode: string;
  papers: number;
  materials: number;
  onOpenPapers?: () => void;
  onOpenNotes?: () => void;
  variant: 'hero' | 'exam';
}) {
  const links = [
    papers > 0 && onOpenPapers ? {
      key: 'papers',
      icon: 'book' as IconName,
      title: 'Past papers',
      count: `${papers} ${papers === 1 ? 'paper' : 'papers'}`,
      onOpen: onOpenPapers,
    } : null,
    materials > 0 && onOpenNotes ? {
      key: 'notes',
      icon: 'note' as IconName,
      title: 'Notes',
      count: `${materials} ${materials === 1 ? 'material' : 'materials'}`,
      onOpen: onOpenNotes,
    } : null,
  ].filter((link) => link !== null);
  if (links.length === 0) return null;
  const split = links.length === 2;
  return (
    <div className={`mt-3 grid gap-2 ${split ? 'grid-cols-2' : 'grid-cols-1'}`}>
      {links.map((link) => (
        <button
          key={link.key}
          type="button"
          onClick={link.onOpen}
          className={`${variant === 'hero' ? 'hero-resource-card' : 'papers-subcard border'} flex min-w-0 items-center rounded-xl py-2.5 text-left transition-transform duration-200 active:scale-[0.98] ${split ? 'gap-2 px-2.5' : 'gap-2.5 px-3'}`}
          style={{ minHeight: 0 }}
        >
          <span className={`${variant === 'hero' ? 'hero-resource-tile' : 'papers-subcard-tile'} flex shrink-0 items-center justify-center rounded-[10px] ${split ? 'h-8 w-8' : 'h-9 w-9'}`}>
            <Icon name={link.icon} className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-sm font-semibold ${variant === 'hero' ? 'text-white' : 'text-[#16336d]'}`}>
              {link.title}
            </span>
            <span className={`mt-0.5 block truncate text-xs ${variant === 'hero' ? 'text-white/75' : 'text-[#667085]'}`}>
              {split ? link.count : `${courseCode} · ${link.count}`}
            </span>
          </span>
          <Icon name="chevron" className={`h-4 w-4 shrink-0 ${variant === 'hero' ? 'text-white/70' : 'text-[#98a2b3]'}`} />
        </button>
      ))}
    </div>
  );
}
