import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
test('27 Dec six fixes', () => {
  const papers = read('src/web/components/papers/PapersPage.tsx');
  assert.match(papers, /setStagedFiles/);
  assert.doesNotMatch(papers, /void handleFiles\(e\.target\.files\)/);
  assert.match(read('src/web/components/tasks/TasksCard.tsx'), /\(hasAny \|\| loadError\)/);
  assert.doesNotMatch(read('src/web/components/schedule/TimetableTab.tsx'), /No deadlines\{/);
  const today = read('src/web/components/schedule/TodayTab.tsx');
  assert.match(today, /allClassesOff/);
  assert.match(today, /restOnly=\{Boolean\(heroExam\)\}/);
  assert.match(read('src/web/components/exams/ExamCard.tsx'), /Rest of the exams/);
  const app = read('src/web/App.tsx');
  assert.doesNotMatch(app, /Continue offline/);
  assert.match(app, /last update/);
  const hub = read('src/web/pages/StudentHub.tsx');
  assert.match(hub, /BFS from Home/);
  assert.match(hub, /requestIdleCallback\(refresh/);
});

import { allClassesPermanentlyOffBefore } from '../src/shared/classExceptions.ts';

test('permanent off takes effect next day, not on the off date', () => {
  const slot = { id: 's1', course_code: 'CSC241', day_of_week: 'Monday', start_time: '08:30', end_time: '10:00', room: '1' };
  const ex = [{ id: 'e1', program: 'BCS', semester: 2, section: null, slotId: 's1', courseCode: 'CSC241', day: 'Mon', start: '08:30', end: '10:00', type: 'off' as const, startDate: '2026-12-27', endDate: null, permanent: true, note: '', link: '' }];
  assert.equal(allClassesPermanentlyOffBefore([slot], ex, '2026-12-27'), false);
  assert.equal(allClassesPermanentlyOffBefore([slot], ex, '2026-12-28'), true);
  assert.equal(allClassesPermanentlyOffBefore([], ex, '2026-12-28'), false);
  // Hybrid/undated slots get no bulk classes-off row, so they must
  // not block the hero exam switch (Jim, 28 Dec 2026).
  const hybrid = { id: 'h1', course_code: 'HUM162', day_of_week: '', start_time: '', end_time: '', room: 'Hybrid', slot_type: 'Hybrid' };
  const online = { id: 'o1', course_code: 'HUM120', day_of_week: '', start_time: '', end_time: '', room: '', slot_type: 'online' };
  assert.equal(allClassesPermanentlyOffBefore([slot, hybrid, online], ex, '2026-12-27'), false);
  assert.equal(allClassesPermanentlyOffBefore([slot, hybrid, online], ex, '2026-12-28'), true);
  assert.equal(allClassesPermanentlyOffBefore([hybrid, online], ex, '2026-12-28'), false);
  const uncovered = { ...slot, id: 's2', course_code: 'CSC102' };
  assert.equal(allClassesPermanentlyOffBefore([slot, uncovered, hybrid], ex, '2026-12-28'), false);
});

import { examGapLabel } from '../src/shared/studyPlan.ts';

test('exam gap counts full free days between exams', () => {
  assert.equal(examGapLabel('2026-12-31', '2027-01-02'), '1 day gap');
  assert.equal(examGapLabel('2027-01-02', '2027-01-05'), '2 days gap');
  assert.equal(examGapLabel('2027-01-05', '2027-01-06'), 'No gap');
  assert.equal(examGapLabel('2027-01-05', '2027-01-05'), 'Same day');
  const card = read('src/web/components/exams/ExamCard.tsx');
  assert.match(card, /examGapLabel\(previousExam\.date, exam\.date\)/);
  assert.match(card, /flex w-\[76px\] shrink-0 flex-col/);
  assert.match(card, /mt-auto block pt-1 text-\[10px\]/);
  assert.match(card, /whitespace-nowrap/);
  assert.match(read('src/web/index.css'), /font-variant-numeric: tabular-nums/);
});
