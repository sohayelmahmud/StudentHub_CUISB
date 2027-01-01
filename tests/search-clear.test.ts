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

test('dark expanded search: opaque surface, no outline or ring (Jim, 1 Jan 2027)', () => {
    const css = read('src/web/index.css');
    // one opaque surface variable per mode feeds pill + gradient
    assert.match(css, /\.expandable-search \{ --search-surface: #ffffff; \}/);
    assert.match(css, /html\[data-mode="dark"\] \.expandable-search \{ --search-surface: #1a2130; \}/);
    assert.match(css, /\.expandable-search\.is-open \.notes-search \{\s*background-color: var\(--search-surface\) !important;/);
    assert.match(css, /\.expandable-search \.search-clear \{ --search-clear-bg: var\(--search-surface\); \}/);
    // no translucent dark surface left on the expandable pill
    assert.doesNotMatch(css, /--expandable-search-bg/);
    // input: no outline, no ring, no border in any theme/state
    assert.match(css, /\.expandable-search-input,\s*\.expandable-search-input:focus,\s*\.expandable-search-input:focus-visible \{[^}]*outline: none !important;[^}]*border: 0 !important;[^}]*box-shadow: none !important;/s);
});

test('collapsed search is icon only, no circle background (Jim, 1 Jan 2027)', () => {
    const css = read('src/web/index.css');
    assert.match(css, /\.expandable-search:not\(\.is-open\) \.notes-search \{[^}]*background-color: transparent !important;[^}]*box-shadow: none !important;[^}]*backdrop-filter: none !important;/s);
    // expanded pill keeps its opaque surface
    assert.match(css, /\.expandable-search\.is-open \.notes-search \{\s*background-color: var\(--search-surface\) !important;/);
});
