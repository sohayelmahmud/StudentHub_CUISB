// Search clear label (Jim, 1 Jan 2027): Papers search showed
// two identical X buttons — the browser's native type=search
// clear beside our close X. Native clear is hidden, a shared
// lowercase "clear" label overlays the box instead, and long
// text passes underneath it.
//   node --test tests/search-clear.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('native search clear button is hidden everywhere', () => {
    const css = read('src/web/index.css');
    assert.match(css, /input\[type="search"\]::-webkit-search-cancel-button \{[^}]*display: none;/s);
});

test('clear label is lowercase clear, overlay, text fades under it', () => {
    const clear = read('src/web/components/shared/SearchClear.tsx');
    assert.match(clear, />\s*clear\s*</);
    assert.doesNotMatch(clear, />\s*Clear\s*</);
    assert.match(clear, /absolute/);
    assert.match(clear, /aria-label="Clear search"/);
    // mousedown prevented so focus stays in the input
    assert.match(clear, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/);
    const css = read('src/web/index.css');
    assert.match(css, /\.search-clear \{\s*background: linear-gradient\(to right, transparent, var\(--search-clear-bg/);
});

test('expandable search: clear before close X, only with text, refocuses', () => {
    const src = read('src/web/components/shared/ExpandableSearch.tsx');
    assert.match(src, /\{open && value \? \(/);
    assert.match(src, /<SearchClear\s+className="right-10"/);
    assert.match(src, /onClear=\{\(\) => \{ onChange\(''\); inputRef\.current\?\.focus\(\); \}\}/);
    assert.match(src, /aria-label="Close search"/);
});

test('plain search boxes get the same clear label', () => {
    const timetable = read('src/web/components/schedule/TimetableTab.tsx');
    assert.match(timetable, /\{search \? \(/);
    assert.match(timetable, /<SearchClear/);
    const owner = read('src/web/components/you/OwnerSection.tsx');
    assert.match(owner, /\{courseQuery \? \(/);
    assert.match(owner, /<SearchClear/);
});
