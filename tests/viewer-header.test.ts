import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
