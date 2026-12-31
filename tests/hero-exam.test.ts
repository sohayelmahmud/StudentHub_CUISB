// Hero exam rollover + no-timetable hero (Jim, 31 Dec 2026).
// EW final ended 11:30 but hero still said NEXT EXAM TODAY at
// 14:14; and a section with only an exam schedule (no timetable)
// never got a hero exam because permanent-off needs slots.
//   node --test tests/hero-exam.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isUpcomingExam, pktMinutes, upcomingExams } from '../src/shared/studyPlan.ts';
import { heroShowsExam } from '../src/shared/classExceptions.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 31 Dec 2026, 14:14 PKT = 09:14 UTC.
const afterEw = new Date('2026-12-31T09:14:00Z');
// 31 Dec 2026, 10:00 PKT, EW (8:30-11:30) still running.
const duringEw = new Date('2026-12-31T05:00:00Z');

const ew = { courseCode: 'HUM120', date: '2026-12-31', startTime: '08:30', endTime: '11:30' };
const bio = { courseCode: 'BIO310', date: '2027-01-02', startTime: '08:30', endTime: '11:30' };

test('pktMinutes reads Karachi time, not device time', () => {
    assert.equal(pktMinutes(afterEw), 14 * 60 + 14);
    assert.equal(pktMinutes(duringEw), 10 * 60);
});

test('finished today exam is no longer upcoming; hero rolls to next', () => {
    assert.equal(isUpcomingExam(ew, afterEw), false);
    assert.deepEqual(upcomingExams([ew, bio], afterEw), [bio]);
});

test('ongoing today exam stays upcoming', () => {
    assert.equal(isUpcomingExam(ew, duringEw), true);
    assert.deepEqual(upcomingExams([ew, bio], duringEw), [ew, bio]);
});

test('future exam upcoming, past exam not', () => {
    assert.equal(isUpcomingExam(bio, afterEw), true);
    assert.equal(isUpcomingExam({ date: '2026-12-30', endTime: '11:30' }, afterEw), false);
});

test('today exam with no end time stays upcoming through its day', () => {
    assert.equal(isUpcomingExam({ date: '2026-12-31', endTime: '' }, afterEw), true);
    assert.equal(isUpcomingExam({ date: '2026-12-31' }, afterEw), true);
    assert.equal(isUpcomingExam({ date: '2026-12-31', endTime: null }, afterEw), true);
});

test('end time in 12-hour form also rolls over', () => {
    assert.equal(isUpcomingExam({ date: '2026-12-31', endTime: '11:30 AM' }, afterEw), false);
    assert.equal(isUpcomingExam({ date: '2026-12-31', endTime: '3:00 PM' }, afterEw), true);
});

const slot = { id: 's1', course_code: 'CSC241', day_of_week: 'Monday', start_time: '08:30', end_time: '10:00', room: '1' };
const hybrid = { id: 'h1', course_code: 'HUM162', day_of_week: '', start_time: '', end_time: '', room: 'Hybrid', slot_type: 'Hybrid' };
const off = [{ id: 'e1', program: 'BCS', semester: 2, section: null, slotId: 's1', courseCode: 'CSC241', day: 'Mon', start: '08:30', end: '10:00', type: 'off' as const, startDate: '2026-12-27', endDate: null, permanent: true, note: '', link: '' }];

test('no timetable at all: hero shows exam', () => {
    assert.equal(heroShowsExam([], [], '2026-12-31'), true);
});

test('hybrid/undated only counts as no timetable', () => {
    assert.equal(heroShowsExam([hybrid], [], '2026-12-31'), true);
});

test('dated slots not permanent-off: class hero unchanged', () => {
    assert.equal(heroShowsExam([slot], [], '2026-12-31'), false);
    assert.equal(heroShowsExam([slot, hybrid], [], '2026-12-31'), false);
});

test('all dated slots permanent-off (date passed): hero shows exam', () => {
    assert.equal(heroShowsExam([slot, hybrid], off, '2026-12-27'), false);
    assert.equal(heroShowsExam([slot, hybrid], off, '2026-12-28'), true);
});

test('hero, rest list and papers/notes counts share the upcoming rule', () => {
    const today = read('src/web/components/schedule/TodayTab.tsx');
    assert.match(today, /heroShowsExam\(schedule\.slots, exceptions, todayIso\)/);
    assert.match(today, /filterUpcomingExams\(exams\)/);
    const card = read('src/web/components/exams/ExamCard.tsx');
    assert.match(card, /const upcoming = upcomingExams\(exams\);/);
    const hub = read('src/web/pages/StudentHub.tsx');
    assert.equal((hub.match(/upcomingExams\(exams/g) ?? []).length, 3);
    assert.doesNotMatch(hub, /\.filter\(\(x\) => x\.days >= 0\)/);
});
