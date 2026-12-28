// Papers upload form + preset course names (Jim, 28 Dec 2026):
// course select / Fall-Spring / year / Mid-Final-Quiz / extra
// Solved-Lab builds the same CODE-TERM-TYPE name server-side;
// filename bulk upload unchanged; DSC300 name from preset_courses.
//   node --test tests/papers-upload-form.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
const route = readFileSync(new URL('../src/worker/routes/papers.ts', import.meta.url), 'utf8');

test('upload form picks course, season, year, type, extra', () => {
  assert.match(page, /CourseSearchPicker value=\{formCourse\}/);
  assert.match(page, /'FA', 'SP'/);
  assert.match(page, /aria-label="Year"/);
  assert.match(page, /'Mid', 'Final', 'Quiz'/);
  assert.match(page, /'Solved'.*'Lab'/);
  assert.match(page, /form\.append\('courseCode', formCourse\)/);
  // Staged only: file select never uploads by itself.
  assert.match(page, /setStagedFiles\(showForm \? picked\.slice\(0, 1\) : picked\)/);
  // Bulk by filename stays available.
  assert.match(page, /Bulk by filename/);
});

test('server builds the same key from form fields, filename path intact', () => {
  assert.match(route, /formMeta = \{/);
  assert.match(route, /term: `\$\{season\}\$\{year\.slice\(2\)\}`/);
  assert.match(route, /const m = formMeta \? null : file\.name\.match\(uploadPattern\)/);
  assert.match(route, /Pick a course, Fall\/Spring, a 4-digit year and Mid\/Final\/Quiz/);
});

test('course name comes from preset_courses first (DSC300)', () => {
  assert.match(route, /LEFT JOIN preset_courses pr/);
  assert.match(route, /courseName: r\.course_name/);
  assert.match(page, /course\.courseName \?\? CUI_BCS_COURSES/);
});
