import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('hero exam resources: papers and notes half each, full width alone, none when empty', () => {
  const links = read('src/web/components/exams/ExamResourceLinks.tsx');
  assert.match(links, /papers > 0 && onOpenPapers/);
  assert.match(links, /materials > 0 && onOpenNotes/);
  assert.match(links, /if \(links\.length === 0\) return null/);
  assert.match(links, /split \? 'grid-cols-2' : 'grid-cols-1'/);
  assert.match(links, /title: 'Past papers'/);
  assert.match(links, /title: 'Notes'/);
  assert.match(links, /material/);

  const today = read('src/web/components/schedule/TodayTab.tsx');
  assert.match(today, /variant="hero"/);
  assert.match(today, /materials=\{nextExamMaterials\}/);
  assert.match(today, /fetchMaterialCounts\(\)/);
  assert.match(today, /loadCachedCounts\(userId\)/);
  assert.doesNotMatch(today, /bg-white\/10 px-3 py-2\.5/);

  const examCard = read('src/web/components/exams/ExamCard.tsx');
  assert.match(examCard, /variant="exam"/);
  assert.match(examCard, /materials=\{nextExamMaterials\}/);
});

test('hero Notes opens that course materials page over the Notes list', () => {
  const app = read('src/web/pages/StudentHub.tsx');
  assert.match(app, /onOpenNotes=\{\(\) => \{/);
  assert.match(app, /selectTab\('Notes'\);/);
  assert.match(app, /tab=notes&course=\$\{encodeURIComponent\(upcoming\.exam\.courseCode\)\}/);
  assert.match(app, /notesDepth: 2/);
});

test('hero resource card has a dedicated surface in every theme and mode', () => {
  const css = read('src/web/index.css');
  assert.match(css, /\.hero-resource-card \{/);
  assert.match(css, /html\[data-theme="glass"\] \.hero-resource-card/);
  assert.match(css, /html\[data-mode="dark"\] \.hero-resource-card/);
  assert.match(css, /html\[data-theme="glass"\]\[data-mode="dark"\] \.hero-resource-card/);
  assert.match(css, /\.hero-resource-tile \{/);
  assert.match(read('public/sw.js'), /studenthub-shell-v154/);
});

test('Home greeting keeps natural spacing, date justified, header gaps, sizes unchanged', () => {
  const today = read('src/web/components/schedule/TodayTab.tsx');
  assert.match(today, /inline-flex max-w-full flex-col/);
  assert.match(today, /flex w-full gap-1 whitespace-nowrap text-xs/);
  assert.doesNotMatch(today, /justify-between gap-1\.5 whitespace-nowrap text-xs/);
  assert.match(today, /grid-cols-\[36px_1fr_36px_36px\] items-center gap-x-2/);
  assert.match(today, /flex w-full justify-between gap-1\.5 whitespace-nowrap text-\[24px\]/);
  assert.match(today, /today\.split\(' '\)/);
});

test('papers and notes cards always carry the chevron arrow, split included', () => {
  const links = read('src/web/components/exams/ExamResourceLinks.tsx');
  assert.match(links, /<Icon name="chevron"/);
  assert.doesNotMatch(links, /!split &&/);
});
