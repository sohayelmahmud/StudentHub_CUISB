import { useState } from 'react';
import type { RoutineSlot, StudentHubSchedule } from '@/types/studentHub';
import { studentHubWeekDays } from '@/types/studentHub';
import { BackButton, Card, EmptyState, Icon, Skeleton } from '../shared';
import { formatStudentHubTime } from '@/lib/studentHubApi';

// Icon/avatar colour is constant per theme (Jim) — one navy chip.
const badgeStyles = ['bg-[#e8edf7] text-[#16336d]'];

function getCourseTitle(slot: RoutineSlot, schedule: StudentHubSchedule): string {
  return slot.course?.name ?? schedule.courses.find((course) => course.code === slot.course_code)?.name ?? slot.course_code;
}

export default function TeacherInfoPage({
  schedule,
  loading,
  error,
  onBack,
}: {
  schedule: StudentHubSchedule;
  loading: boolean;
  error: string;
  onBack: () => void;
}) {
  const [expandedTeacher, setExpandedTeacher] = useState<string | null>(null);
  const slotsByTeacher = new Map<string, RoutineSlot[]>();
  for (const slot of schedule.slots) {
    const teacher = slot.teacher_name;
    // Hybrid courses carry teacher_name "HYBRID" — a mode, not a person.
    if (!teacher || teacher.trim().toUpperCase() === 'HYBRID') continue;
    slotsByTeacher.set(teacher, [...(slotsByTeacher.get(teacher) ?? []), slot]);
  }
  // Hybrid teacher (Jim, 27 Dec 2026): shown with name/email/office,
  // no class time needed.
  const hybridTeachers = new Map<string, { email: string | null; office: string | null; courses: string[] }>();
  for (const slot of schedule.slots) {
    if (!slot.hybrid_teacher) continue;
    const entry = hybridTeachers.get(slot.hybrid_teacher.name)
      ?? { email: slot.hybrid_teacher.email, office: slot.hybrid_teacher.office, courses: [] };
    const title = `${getCourseTitle(slot, schedule)} (hybrid)`;
    if (!entry.courses.includes(title)) entry.courses.push(title);
    hybridTeachers.set(slot.hybrid_teacher.name, entry);
  }
  const teacherNames = [...slotsByTeacher.keys(), ...[...hybridTeachers.keys()].filter((name) => !slotsByTeacher.has(name))];

  return (
    <main className="min-h-[calc(100vh-48px)]">
      <header className="mb-3 flex items-center gap-3">
<BackButton onClick={onBack} aria-label="Back to You" />
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-[-0.035em] text-[#172235]">Teacher info</h1>
          <p className="mt-0.5 text-sm text-[#667085]">{teacherNames.length} {teacherNames.length === 1 ? 'teacher' : 'teachers'}</p>
        </div>
      </header>

      {loading ? <Skeleton rows={4} /> : error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2.5 text-sm text-red-800">{error}</p>
      ) : teacherNames.length ? (
        <div className="space-y-2">
          {teacherNames.map((teacher, index) => {
            const teacherSlots = slotsByTeacher.get(teacher) ?? [];
            const hybrid = hybridTeachers.get(teacher);
            const courseTitles = teacherSlots.length
              ? [...new Set(teacherSlots.map((slot) => getCourseTitle(slot, schedule)))]
              : hybrid?.courses ?? [];
            const email = teacherSlots.find((slot) => slot.teacher_email)?.teacher_email ?? hybrid?.email ?? null;
            const office = teacherSlots.find((slot) => slot.teacher_office)?.teacher_office ?? hybrid?.office ?? null;
            const expanded = expandedTeacher === teacher;

            return (
              <Card key={teacher} flush className="overflow-hidden">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedTeacher(expanded ? null : teacher)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition hover:bg-[#fafbf9]"
                >
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${badgeStyles[index % badgeStyles.length]}`}>
                    {teacher.replace(/^(dr|mr|mrs|ms|miss|prof)\.?\s+/i, '').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-[#172235]">{teacher}</span>
                    <span className="mt-1 block text-xs text-[#667085]">
                      {courseTitles.length ? courseTitles.map((title) => (
                        <span key={title} className="block truncate">{title}</span>
                      )) : 'No course listed'}
                    </span>
                      {email ? <span className="mt-0.5 block truncate text-xs text-[#667085]">{email}</span> : null}
                  </span>
                  <Icon name="arrow" className={`h-4 w-4 shrink-0 text-[#667085] transition-transform duration-150 ease-out ${expanded ? 'rotate-90' : ''}`} />
                </button>
                {expanded && (
                  <div className="space-y-3 border-t border-[#eef0ec] px-3 py-3">
                    <section>
                      <h2 className="text-[10px] font-semibold tracking-[0.14em] text-[#667085]">OFFICE</h2>
                      <p className="mt-1.5 text-sm text-[#344054]">{office ?? 'Not listed'}</p>
                    </section>
                    {teacherSlots.length ? (
                    <section>
                      <h2 className="text-[10px] font-semibold tracking-[0.14em] text-[#667085]">CLASSES</h2>
                      {teacherSlots.length ? (
                        <ul className="mt-2 space-y-2">
                          {[...teacherSlots]
                            .sort((a, b) =>
                              studentHubWeekDays.indexOf(a.day_of_week) - studentHubWeekDays.indexOf(b.day_of_week)
                              || a.start_time.localeCompare(b.start_time))
                            .map((slot) => (
                              <li key={slot.id} className="flex items-start justify-between gap-3 text-sm">
                                <span className="font-medium text-[#344054]">{slot.day_of_week}</span>
                                <span className="text-right text-[#667085]">
                                  {formatStudentHubTime(slot.start_time)}–{formatStudentHubTime(slot.end_time)}{slot.room ? ` (${slot.room})` : ''}
                                </span>
                              </li>
                            ))}
                        </ul>
                      ) : <p className="mt-1.5 text-sm text-[#667085]">No class times listed.</p>}
                    </section>
                    ) : null}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      ) : <EmptyState>No teacher information linked yet.</EmptyState>}
    </main>
  );
}
