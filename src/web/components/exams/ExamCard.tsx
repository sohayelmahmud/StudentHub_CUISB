import { useState } from 'react';
import { formatStudentHubTime, type StudentHubExam } from '@/lib/studentHubApi';
import { Card, Icon } from '../shared';
import { diffDays, examGapLabel, pktToday } from '@shared/studyPlan';

function formatExamDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

function examDaysLabel(iso: string): string {
  // Exam dates are campus (PKT) dates, not device-local.
  const days = diffDays(pktToday(), iso);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

export default function ExamCard({ exams, nextExamPapers, onOpenPapers, restOnly = false }: { exams: StudentHubExam[]; nextExamPapers?: { courseCode: string; days: number; papers: number } | null; onOpenPapers?: () => void; restOnly?: boolean }) {
  const [showAllExams, setShowAllExams] = useState(false);
  const todayIso = pktToday();
  const upcoming = exams.filter((exam) => exam.date >= todayIso);
  const nextExam = upcoming[0];
  if (!nextExam) return null;
  // Hero already shows the next exam: golden card = the rest.
  const shown = restOnly ? upcoming.slice(1) : upcoming;
  if (restOnly && shown.length === 0) return null;
  return (
    <Card compact dense className="exam-surface mt-2 border">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#172235]">
        <Icon name="calendar" className="h-4 w-4" />
        {restOnly ? 'Rest of the exams' : `Next exam · ${examDaysLabel(nextExam.date)}`}
      </h2>
      {!restOnly && upcoming.length > 1 && (
        <button
          type="button"
          onClick={() => setShowAllExams((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-full px-2 text-xs font-semibold text-[#16336d]"
        >
          {showAllExams ? 'Hide' : `All ${upcoming.length} exams`}
        </button>
      )}
    </div>
    <div className="mt-2 space-y-2">
      {(restOnly ? shown : showAllExams ? upcoming : [nextExam]).map((exam, index) => {
        const previousExam = restOnly ? upcoming[index] : upcoming[index - 1];
        const past = exam.date < todayIso;
        return (
          <div key={`${exam.courseCode}-${exam.date}-${exam.startTime}`} className={`flex items-stretch gap-2 exam-divider border-t pt-2 first:border-0 first:pt-0 ${past ? 'opacity-50' : ''}`}>
            <div className="w-[76px] shrink-0 whitespace-nowrap text-xs font-semibold text-[#16336d]">
              {formatExamDate(exam.date)}
              <span className="mt-0.5 block text-[11px] font-normal text-[#667085]">
                {formatStudentHubTime(exam.startTime)}
              </span>
              {restOnly && previousExam && (
                <span className="mt-0.5 block text-[10px] font-semibold text-[#a06a2c]">
                  {examGapLabel(previousExam.date, exam.date)}
                </span>
              )}
            </div>
            <span aria-hidden="true" className="w-1 shrink-0 rounded-md bg-[#b8864b]" />
            <div className="min-w-0 flex-1">
              <p className="break-words text-xs font-semibold text-[#172235]">
                {exam.courseCode} · {exam.courseTitle}
              </p>
              <p className="mt-0.5 break-words text-[11px] text-[#667085]">
                {formatStudentHubTime(exam.startTime)} – {formatStudentHubTime(exam.endTime)}
                {exam.teacher ? ` · ${exam.teacher}` : ''}
              </p>
              {exam.rooms.length > 0 && (
                <span className="mt-1 inline-flex items-center gap-1 exam-rooms rounded-full border px-2 py-0.5 text-[11px] font-semibold">
                  <Icon name="pin" className="h-3 w-3 shrink-0" />
                  {exam.rooms.join(' / ')}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
    {!restOnly && nextExamPapers && nextExamPapers.papers > 0 && onOpenPapers && (
      <button type="button" onClick={onOpenPapers} className="papers-subcard mt-2 flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center papers-subcard-tile rounded-[10px]"><Icon name="book" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#16336d]">Past papers</span>
          <span className="mt-0.5 block text-xs text-[#667085]">{nextExamPapers.courseCode} · {nextExamPapers.papers} {nextExamPapers.papers === 1 ? 'paper' : 'papers'}</span>
        </span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-[#98a2b3]" />
      </button>
    )}
  </Card>
  );
}
