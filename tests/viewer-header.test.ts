import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(f:string)=>readFileSync(f,'utf8');
const viewer = readFileSync('src/web/components/papers/PaperViewer.tsx','utf8');
describe('viewer header', () => {
  it('light header, owner vertical menu', () => {
    assert.match(viewer, /py-1 pt-/);
    assert.doesNotMatch(viewer, /h-11 w-11 shrink-0 items-center justify-center rounded-\[10px\] border/);
    assert.match(viewer, /rotate-90/);
    assert.match(viewer, /<header className="relative z-30/);
    assert.match(viewer, /onEdit && <button/);
    assert.match(viewer, /text-red-600/);
  });
});

test('viewer save shows for notes materials and is not faded', () => {
  const read=(f:string)=>readFileSync(f,'utf8');
const viewer = read('src/web/components/papers/PaperViewer.tsx');
  assert.doesNotMatch(viewer, /text-\[#98a2b3\]/);
  assert.match(viewer, /onToggleBookmark/);
  for (const file of ['src/web/components/notes/NotesPage.tsx', 'src/web/components/feed/FeedPage.tsx']) {
    const src = read(file);
    assert.match(src, /canBookmark=\{canBookmark\}/);
    assert.match(src, /onToggleBookmark=/);
  }
});
