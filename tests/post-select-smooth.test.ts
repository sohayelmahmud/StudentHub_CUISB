import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const postForm = readFileSync('src/web/components/feed/PostForm.tsx', 'utf8');
const thumbs = readFileSync('src/web/lib/thumbnails.ts', 'utf8');
const sw = readFileSync('public/sw.js', 'utf8');

// Jim, 27 Dec 2026: post file select lagged because feed
// thumbnails kept generating behind the form. Select is local
// only; upload happens on the final Post/Save click.
test('post form pauses thumbnail generation while open', () => {
  assert.match(postForm, /useEffect\(\(\) => pauseDocThumbs\(\), \[\]\)/);
  assert.match(thumbs, /export function pauseDocThumbs/);
  assert.match(thumbs, /controller\.abort\(\)/);
  assert.match(thumbs, /await waitWhilePaused\(\)/);
});

test('selecting files is local state only, multiple and reselectable', () => {
  const addFiles = postForm.slice(postForm.indexOf('const addFiles'), postForm.indexOf('const addLink'));
  assert.doesNotMatch(addFiles, /createMaterial|fetch\(|loadDocThumb/);
  assert.match(postForm, /type="file" multiple/);
  // Input cleared after each pick, so removing a file and picking
  // it (or another) again still fires onChange.
  assert.match(postForm, /addFiles\(e\.target\.files\); e\.target\.value = ''/);
  assert.match(sw, /studenthub-shell-v147/);
});
