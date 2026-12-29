// Papers All-courses toggle + search, same pattern as Notes
// (Jim, 25 Dec 2026): switch, search includes my courses marked
// Your course, deduped by code, counts known before tap, tap
// expands the card. Source wiring + shared search pool.
// #54: tri-state stored toggle (null = never toggled) with a
// derived auto-on, so no section never blanks Papers/Notes.
//   node --test tests/papers-all-courses.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { searchNotesCourses } from '../src/shared/materials.ts';

const page = readFileSync(
  new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
const notesPage = readFileSync(
  new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
const materialStore = readFileSync(
  new URL('../src/web/components/notes/materialStore.ts', import.meta.url), 'utf8');
const hub = readFileSync(
  new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');

test('papers has the Notes All-courses switch and search', () => {
  assert.match(page, /role="switch"[\s\S]*?aria-label="All courses"/);
  assert.match(page, /notes-all-toggle relative h-7 w-12/);
  assert.match(page, /notes-all-toggle-knob/);
  assert.match(page, /placeholder="Search courses…"/);
  assert.doesNotMatch(page, /Show all/);
  // Toggling clears the query, like Notes, and is remembered
  // across refresh (Jim, 29 Dec 2026).
  assert.match(page, /setStoredAll\(next\);\s*savePapersAllCourses\(userId \?\? null, next\);\s*setCourseQuery\(''\);/);
});

test('search pool dedupes and marks my course', () => {
  const results = searchNotesCourses(
    [{ code: 'CSC241', name: 'Object Oriented Programming' }],
    [{ code: 'CSC241', name: 'OOP (catalogue)', aliases: ['oop'] },
     { code: 'CSC102', name: 'Discrete Structures', aliases: ['ds'] }],
    [{ code: 'CSC241', name: 'Object Oriented Programming' }],
    'oop',
  );
  assert.equal(results.length, 1, 'own course appears once');
  assert.equal(results[0].code, 'CSC241');
  assert.equal(results[0].mine, true);
  assert.equal(results[0].name, 'Object Oriented Programming', 'my name wins');
});

test('cards carry type counts only in the meta line, tap expands', () => {
  assert.match(page, /knownCountFor/);
  assert.match(page, /allCourses\.find\(\(c\) => c\.courseCode === code\)\?\.count \?\? 0/);
  assert.doesNotMatch(page, /Your course ·/);
  assert.match(page, /courseResults\.map\(\(course\) => courseCard\(course\.code, course\.name, course\.mine\)\)/);
  // Tap opens (expands + fetches other-course papers once).
  assert.match(page, /onToggle=\{\(\) => toggle\(code\)\}/);
  assert.match(page, /fetchStudentHubPapers\(\[code\]\)/);
  // No-query All list is the other courses under mine, no dupes.
  assert.match(page, /otherCourses\.map\(\(course\) => courseCard\(/);
});

test('papers list is never HTTP-cached, counts fresh after upload', () => {
  const route = readFileSync(new URL('../src/worker/routes/papers.ts', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../src/web/lib/studentHubApi.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(route, /Cache-Control', 'public, max-age=300/);
  assert.match(route, /Cache-Control', 'no-store'/);
  assert.match(api, /api\/studenthub\/papers\?\$\{query\.toString\(\)\}`, \{ cache: 'no-store' \}/);
  // Known count shows before the per-course fetch lands; the card
  // must not flash "No papers yet" for a course with papers.
  assert.match(page, /count > 0 \? `\$\{count\} \$\{count === 1 \? 'paper' : 'papers'\}` : 'No papers yet'/);
  // Upload clears the per-course fetched cache.
  assert.match(page, /setFetched\(\{\}\); setShowForm\(false\); onUploaded\?\.\(\)/);
});

test('All courses click loads all other courses at once', () => {
  assert.match(page, /loadAllOtherCourses/);
  assert.match(page, /fetchStudentHubPapers\(chunk\)/);
  // Turning it on loads them; the choice is remembered across
  // refresh and a restored ON loads them too (Jim, 29 Dec 2026).
  assert.match(page, /if \(next\) loadAllOtherCourses\(\);/);
  assert.match(page, /savePapersAllCourses\(userId \?\? null, next\)/);
});

test('#54 papers toggle store is tri-state: null until toggled', async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  const ps = await import('../src/web/components/papers/paperStore.ts');
  // Never toggled: null, not false — the page may auto-on.
  assert.equal(ps.loadPapersAllCourses('userA'), null);
  assert.equal(ps.loadPapersAllCourses(null), null);
  // Explicit choices round-trip and stay per account.
  ps.savePapersAllCourses('userA', false);
  assert.equal(ps.loadPapersAllCourses('userA'), false);
  assert.equal(ps.loadPapersAllCourses('userB'), null);
  ps.savePapersAllCourses('userA', true);
  assert.equal(ps.loadPapersAllCourses('userA'), true);
  // Corrupt / non-boolean stored values read as never toggled.
  store.set('studenthub_papers_all_courses_v1:userA', '"yes"');
  assert.equal(ps.loadPapersAllCourses('userA'), null);
  store.set('studenthub_papers_all_courses_v1:userA', 'not json');
  assert.equal(ps.loadPapersAllCourses('userA'), null);
});

test('#54 notes toggle store is tri-state like papers', () => {
  // materialStore imports @shared/@ aliases node cannot resolve,
  // so pin the same tri-state shape by source, like other tests.
  assert.match(materialStore,
    /export function loadNotesAllCourses\(ownerId: string \| null\): boolean \| null \{/);
  assert.match(materialStore,
    /const value = read<unknown>\(ownerScopedKey\(ALL_COURSES_KEY, ownerId\), null\);\s*return typeof value === 'boolean' \? value : null;/);
});

test('#54 auto-on: derived showAll, explicit off always respected', () => {
  // Papers: stored choice wins (??); never toggled auto-ons only
  // once the catalogue is in and no own course has papers.
  assert.match(page, /const \[storedAll, setStoredAll\] = useState\(\(\) => loadPapersAllCourses\(userId \?\? null\)\);/);
  assert.match(page,
    /const showAll = storedAll \?\? \(allCourses\.length > 0 && myWithPapers\.length === 0\);/);
  // Notes: same rule against counts / own materials.
  assert.match(notesPage, /const \[storedAll, setStoredAll\] = useState\(\(\) => loadNotesAllCourses\(userId\)\);/);
  assert.match(notesPage,
    /const showAll = storedAll \?\? \(counts\.length > 0 && myWithMaterials\.length === 0\);/);
  // Derived, never persisted: saving happens only in the tap
  // handler, and tapping from auto-on (showAll true, stored null)
  // saves an explicit false via next = !showAll.
  assert.equal(page.match(/savePapersAllCourses\(/g)?.length, 1);
  assert.equal(notesPage.match(/saveNotesAllCourses\(/g)?.length, 1);
  assert.match(page, /const next = !showAll;\s*if \(next\) loadAllOtherCourses\(\);\s*setStoredAll\(next\);/);
  assert.match(notesPage, /const next = !showAll;\s*setStoredAll\(next\);\s*saveNotesAllCourses\(userId, next\);/);
  // Auto-on triggers the same load as restored ON.
  assert.match(page, /if \(!showAll\) \{ allLoadedFor\.current = ''; return; \}/);
  assert.match(page, /\}, \[showAll, otherCourses\]\);/);
});

test('#54 no section still fetches the papers catalogue', () => {
  // The old early return cleared paperCourses and never fetched,
  // so even a manual All-on showed nothing.
  assert.doesNotMatch(hub, /if \(!myCourseCodesKey\) \{ setPapers\(\[\]\); setPaperCourses\(\[\]\); return; \}/);
  assert.match(hub, /const codes = myCourseCodesKey \? myCourseCodesKey\.split\(','\) : \[\];/);
  assert.match(hub, /const cached = loadCachedPapers\(codes\);/);
  assert.match(hub, /fetchStudentHubPapers\(codes\)/);
});

test('#54 empty states explain explicit-off / no section', () => {
  // Papers explicit off + no own papers + others exist.
  assert.match(page,
    /storedAll === false && myWithPapers\.length === 0 && otherCourses\.length > 0/);
  assert.match(page,
    /No papers in your courses yet\. Turn on All courses to browse everything\./);
  // Notes: no-section wording differs from courses-without-
  // materials, and neither says "Turn on" while already on.
  assert.match(notesPage, /myCourses\.length === 0/);
  assert.match(notesPage, /'No section selected yet\.'/);
  assert.match(notesPage,
    /'No section selected yet\. Turn on All courses to browse everything\.'/);
  assert.match(notesPage, /'No materials in your courses yet\.'/);
  assert.match(notesPage,
    /'No materials in your courses yet\. Turn on All courses to browse everything\.'/);
});
