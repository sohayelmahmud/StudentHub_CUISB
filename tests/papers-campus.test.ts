// Paper campus + version (Jim, 29 Dec 2026): default Islamabad,
// existing rows ISB, other campus coexists, same identity again
// is v2/v3, MCP campus param + invalid rejection, card short
// form on every card, All courses toggle remembered across
// refresh (Papers + Notes). Fake B2 + KV only.
//   node --test tests/papers-campus.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { hashMcpToken } from '../src/worker/mcpTokens.ts';
import { parseMcpScopes, MCP_SCOPE_IDS } from '../src/shared/mcpScopes.ts';
import { CAMPUSES, campusColor, normalizeCampusFilter, paperMatchesCampus } from '../src/shared/campuses.ts';

let app: any;
let viteServer: any;
test.before(async () => {
  viteServer = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../src/worker/', import.meta.url)),
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  app = (await viteServer.ssrLoadModule('/index.ts')).default;
});
test.after(async () => { await viteServer?.close(); });

// ─── Harness (same shape as materials.test.ts) ───────────────────

function makeDb(skip: string[] = []) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql') && !skip.includes(f)).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  const norm = (args: any[]) => args.map((a) => (a === undefined ? null : a));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    run: async () => {
      const info: any = sqlite.prepare(sql).run(...norm(args));
      return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
    first: async () => {
      const row: any = sqlite.prepare(sql).get(...norm(args));
      return row ? { ...row } : null;
    },
    all: async () => ({
      results: (sqlite.prepare(sql).all(...norm(args)) as any[]).map((r) => ({ ...r })),
    }),
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const raw = (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...norm(args));
  const one = (sql: string, ...args: any[]) => {
    const row: any = sqlite.prepare(sql).get(...norm(args));
    return row ? { ...row } : null;
  };
  return { sqlite, db, raw, one };
}

function makeKv() {
  const store = new Map<string, any>();
  const puts: Array<{ key: string; options: any }> = [];
  return {
    store, puts,
    put: async (key: string, value: any, options?: any) => {
      puts.push({ key, options });
      store.set(key, value instanceof Uint8Array ? value.buffer.slice(
        value.byteOffset, value.byteOffset + value.byteLength) : value);
    },
    get: async (key: string) => store.get(key) ?? null,
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

// Fake B2: intercepts fetch to the endpoint, stores objects,
// honours Range. failPut injects an upload failure.
function fakeB2() {
  const objects = new Map<string, Uint8Array>();
  const state = { failPut: false };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (!u.startsWith('https://s3.us-east-005.backblazeb2.com/')) {
      return realFetch(url, init);
    }
    const key = decodeURIComponent(new URL(u).pathname.replace('/studenthub-cuisb-files/', ''));
    if (init.method === 'PUT') {
      if (state.failPut) return new Response('InternalError', { status: 500 });
      objects.set(key, new Uint8Array(init.body));
      return new Response(null, { status: 200 });
    }
    if (init.method === 'DELETE') {
      objects.delete(key);
      return new Response(null, { status: 204 });
    }
    const bytes = objects.get(key);
    if (!bytes) return new Response('NoSuchKey', { status: 404 });
    const range = init.headers?.Range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]);
      if (start >= bytes.length) {
        return new Response(null, {
          status: 416, headers: { 'Content-Range': `bytes */${bytes.length}` },
        });
      }
      const end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      return new Response(bytes.subarray(start, end + 1) as any, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
          'Content-Length': String(end - start + 1),
        },
      });
    }
    return new Response(bytes as any, { status: 200 });
  }) as any;
  return { objects, state, restore: () => { globalThis.fetch = realFetch; } };
}

const envFor = (h: any, kv: any = makeKv(), extra: any = {}) => ({
  gpa_db: h.db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
  B2_KEY_ID: 'test-key-id',
  B2_APPLICATION_KEY: 'test-application-key',
  B2_BUCKET: 'studenthub-cuisb-files',
  B2_ENDPOINT: 'https://s3.us-east-005.backblazeb2.com',
  B2_REGION: 'us-east-005',
  ...extra,
});

function addUser(h: any, id: string, email = `${id}@x.test`) {
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, 'hash-secret', 'salt-secret', ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, email, Date.now(),
  );
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, email, cookie: `session_id=sess-${id}` };
}

const req = (env: any, user: any, path: string, init: any = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env);

const PDF = new TextEncoder().encode('%PDF-1.7\npaper version one body\n%%EOF');
const PDF2 = new TextEncoder().encode('%PDF-1.7\npaper version two, corrected\n%%EOF');
const OLD = new TextEncoder().encode('%PDF-1.7\nold kv paper body\n%%EOF');

function uploadPapers(env: any, user: any, files: Array<{ name: string; bytes: Uint8Array }>) {
  const form = new FormData();
  for (const f of files) {
    form.append('files', new File([f.bytes as any], f.name, { type: 'application/pdf' }));
  }
  return req(env, user, '/api/admin/papers/upload', { method: 'POST', body: form });
}

async function uploadOne(env: any, owner: any, name = 'CSC241-FA25-Final.pdf', bytes = PDF) {
  const res = await uploadPapers(env, owner, [{ name, bytes }]);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.results[0].ok, true, JSON.stringify(body));
  return body;
}


function uploadForm(env: any, user: any, fields: Record<string, string>, bytes = PDF) {
  const form = new FormData();
  form.append('files', new File([bytes as any], 'paper.pdf', { type: 'application/pdf' }));
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return req(env, user, '/api/admin/papers/upload', { method: 'POST', body: form });
}

const FORM = { courseCode: 'CSC241', season: 'FA', year: '2025', type: 'Final' };

test('default campus ISB; other campus coexists; same identity again is v2', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    // Form upload, no campus sent: Islamabad v1, old key shape.
    let res = await uploadForm(env, owner, FORM);
    assert.equal((await res.json()).results[0].ok, true);
    let row = h.one('SELECT * FROM papers');
    assert.equal(row.campus, 'Islamabad');
    assert.equal(row.version, 1);
    assert.equal(row.file_key, 'CSC241/FA25-Final');

    // Same course/term/type, Lahore: a different paper, also v1.
    res = await uploadForm(env, owner, { ...FORM, campus: 'Lahore' }, PDF2);
    assert.equal((await res.json()).results[0].ok, true);
    row = h.one("SELECT * FROM papers WHERE campus = 'Lahore'");
    assert.equal(row.version, 1);
    assert.equal(row.file_key, 'CSC241/FA25-Final-Lhr');

    // Short form accepted too; Wah again is Wah v2.
    await uploadForm(env, owner, { ...FORM, campus: 'Wah' });
    await uploadForm(env, owner, { ...FORM, campus: 'wah' }, PDF2);
    const wah = h.sqlite.prepare(
      "SELECT version, file_key FROM papers WHERE campus = 'Wah' ORDER BY version").all();
    assert.deepEqual(wah.map((r: any) => [r.version, r.file_key]),
      [[1, 'CSC241/FA25-Final-Wah'], [2, 'CSC241/FA25-Final-Wah-v2']]);

    // List API carries campus + version for the card.
    const list = await (await req(env, null, '/api/studenthub/papers?codes=CSC241')).json();
    assert.equal(list.papers.length, 4);
    assert.deepEqual(list.papers.map((p: any) => [p.campus, p.version]).sort(),
      [['Islamabad', 1], ['Lahore', 1], ['Wah', 1], ['Wah', 2]].sort());

    // Unknown campus rejected, nothing stored.
    res = await uploadForm(env, owner, { ...FORM, campus: 'Vehari' });
    assert.equal(res.status, 400);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 4);
  } finally { b2.restore(); }
});

test('existing rows read back as Islamabad v1 (backfill by default)', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  h.raw(`INSERT INTO papers (course_code, term, type, title, file_key, size_bytes)
         VALUES ('CSC102', 'FA24', 'Mid', NULL, 'CSC102/FA24-Mid', 10)`);
  const list = await (await req(env, null, '/api/studenthub/papers?codes=CSC102')).json();
  assert.equal(list.papers[0].campus, 'Islamabad');
  assert.equal(list.papers[0].version, 1);
});

test('owner PATCH can fix campus; collision becomes next version', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    await uploadForm(env, owner, FORM);
    await uploadForm(env, owner, { ...FORM, campus: 'Lahore' }, PDF2);
    const isb = h.one("SELECT id FROM papers WHERE campus = 'Islamabad'");
    const patch = (body: any) => req(env, owner, `/api/admin/papers/${isb.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal((await patch({ title: '', campus: 'Vehari' })).status, 400);
    const res = await patch({ title: '', campus: 'Lhr' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.campus, 'Lahore');
    assert.equal(body.version, 2, 'Lahore already had this identity at v1');
    const row = h.one('SELECT campus, version FROM papers WHERE id = ?', isb.id);
    assert.deepEqual([row.campus, row.version], ['Lahore', 2]);
  } finally { b2.restore(); }
});

test('MCP upload_paper campus param, default ISB, invalid rejected', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const owner = addUser(h, 'owner');
  const b2 = fakeB2();
  try {
    const token = `sh_mcp_${'campusowner'.padEnd(32, 'x')}`;
    h.raw(
      `INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'campusowner', owner.id, 'campusowner', await hashMcpToken(token),
      token.slice(-4), JSON.stringify(['papers:read', 'papers:write']), Date.now(),
    );
    const callTool = async (args: any) =>
      (await (await req(env, null, '/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'upload_paper', arguments: args },
        }),
      })).json()).result;
    const b64 = Buffer.from(PDF).toString('base64');

    const isb = await callTool({ fileName: 'CSC241-FA25-Final.pdf', fileBase64: b64 });
    assert.equal(isb.isError, undefined, JSON.stringify(isb));
    assert.equal(h.one('SELECT campus FROM papers').campus, 'Islamabad');

    const atk = await callTool(
      { fileName: 'CSC241-FA25-Final.pdf', fileBase64: b64, campus: 'Atk' });
    assert.equal(atk.isError, undefined, JSON.stringify(atk));
    const atkRow = h.one("SELECT * FROM papers WHERE campus = 'Attock'");
    assert.equal(atkRow.file_key, 'CSC241/FA25-Final-Atk');
    assert.equal(atkRow.version, 1);

    const bad = await callTool(
      { fileName: 'CSC241-FA25-Final.pdf', fileBase64: b64, campus: 'Vehari' });
    assert.equal(bad.isError, true);
    assert.equal(h.one('SELECT COUNT(*) AS n FROM papers').n, 2);
  } finally { b2.restore(); }
});

test('card shows short form on every paper; form picker defaults ISB', () => {
  const page = readFileSync(
    new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /campusShort\(paper\.campus\)/);
  assert.match(page, /useState<string>\(DEFAULT_CAMPUS\)/);
  assert.match(page, /form\.append\('campus', formCampus\)/);
  assert.match(page, /OverlayPicker label="Campus" plain hideLabel/);
  const shared = readFileSync(
    new URL('../src/shared/campuses.ts', import.meta.url), 'utf8');
  for (const short of ['ISB', 'Lhr', 'Wah', 'Atk', 'Atd', 'Swl', 'Unknown']) {
    assert.ok(shared.includes(`short: '${short}'`), short);
  }
});

test('All courses toggle remembered across refresh, Papers and Notes', () => {
  const papers = readFileSync(
    new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
  assert.match(papers, /useState\(\(\) => loadPapersAllCourses\(userId \?\? null\)\)/);
  assert.match(papers, /savePapersAllCourses\(userId \?\? null, next\)/);
  // Restored ON actually loads the other courses, not just the switch.
  assert.match(papers, /if \(!showAll\) \{ allLoadedFor\.current = ''; return; \}/);
  assert.match(papers, /allLoadedFor\.current = codesKey;\s+loadAllOtherCourses\(\);/);
  const notes = readFileSync(
    new URL('../src/web/components/notes/NotesPage.tsx', import.meta.url), 'utf8');
  assert.match(notes, /useState\(\(\) => loadNotesAllCourses\(userId\)\)/);
  assert.match(notes, /saveNotesAllCourses\(userId, next\)/);
});

test('campus filter matching: All passes, one campus is exact, junk is All', () => {
  assert.equal(paperMatchesCampus('Islamabad', 'All'), true);
  assert.equal(paperMatchesCampus('Lahore', 'All'), true);
  assert.equal(paperMatchesCampus('Lahore', 'Lahore'), true);
  assert.equal(paperMatchesCampus('Islamabad', 'Lahore'), false);
  assert.equal(paperMatchesCampus(null, 'Islamabad'), true, 'pre-campus rows are ISB');
  assert.equal(paperMatchesCampus(null, 'Lahore'), false);
  assert.equal(normalizeCampusFilter('Lahore'), 'Lahore');
  assert.equal(normalizeCampusFilter('lhr'), 'Lahore');
  assert.equal(normalizeCampusFilter('Vehari'), 'All');
  assert.equal(normalizeCampusFilter(undefined), 'All');
});

test('catalogue carries per-campus counts for the filter', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const ins = (code: string, campus: string, key: string) => h.raw(
    `INSERT INTO papers (course_code, term, type, title, campus, version, file_key, size_bytes)
     VALUES (?, 'FA25', 'Final', NULL, ?, 1, ?, 10)`, code, campus, key);
  ins('CSC241', 'Islamabad', 'CSC241/FA25-Final');
  ins('CSC241', 'Islamabad', 'CSC241/FA25-Mid');
  ins('CSC241', 'Lahore', 'CSC241/FA25-Final-Lhr');
  ins('CSC102', 'Wah', 'CSC102/FA25-Final-Wah');
  const list = await (await req(env, null, '/api/studenthub/papers?codes=')).json();
  const byCode = Object.fromEntries(list.allCourses.map((c: any) => [c.courseCode, c]));
  assert.equal(byCode.CSC241.count, 3);
  assert.deepEqual(byCode.CSC241.campusCounts, { Islamabad: 2, Lahore: 1 });
  assert.deepEqual(byCode.CSC102.campusCounts, { Wah: 1 });
  // Cached under the v2 key so an old-shape catalogue never serves.
  assert.ok(kv.store.has('papers:all-courses:v2'));
});

test('campus tag sits on thumbnail bottom-left; filter picker + persistence wired', () => {
  const page = readFileSync(
    new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
  // Tag inside the thumbnail wrapper, bottom-left, version with it;
  // meta line no longer carries campus.
  assert.match(page, /absolute bottom-1 left-1 rounded-full px-1\.5 py-0\.5 text-\[9px\] font-bold text-white"\s+style=\{\{ backgroundColor: campusColor\(paper\.campus\) \}\}>\s*\{campusShort\(paper\.campus\)\}\{\(paper\.version \?\? 1\) > 1 \? ` · v\$\{paper\.version\}` : ''\}/);
  assert.doesNotMatch(page, /showCourse \? paper\.term : null, campusShort/);
  // Filter picker: All first, then Jim's campus order, plain style.
  assert.match(page, /OverlayPicker label="Campus filter" plain hideLabel value=\{campusFilter\}/);
  assert.match(page, /\{ value: 'All', label: 'All campuses' \},\s*\.\.\.CAMPUSES\.map/);
  // Dropdowns/counts/search all go through the filter.
  assert.match(page, /visibleOtherCourses\.map\(\(course\) => courseCard\(/);
  assert.match(page, /campusCountFor\(course\) \?\? course\.count/);
  assert.match(page, /paperMatchesCampus\(p\.campus, campusFilter\)/);
  // Remembered per account like the All toggle.
  assert.match(page, /useState<CampusFilter>\(\(\) => loadPapersCampusFilter\(userId \?\? null\)\)/);
  assert.match(page, /savePapersCampusFilter\(userId \?\? null, next\)/);
  const store = readFileSync(
    new URL('../src/web/components/papers/paperStore.ts', import.meta.url), 'utf8');
  assert.match(store, /studenthub_papers_campus_filter_v1/);
});

test('each campus tag has its own colour (Jim approved mock)', () => {
  // Exact mock palette, one source in the shared campus list.
  assert.deepEqual(Object.fromEntries(CAMPUSES.map((c) => [c.name, c.color])), {
    Abbottabad: '#0f766e',
    Attock: '#b45309',
    'Campus Not Identified': '#64748b',
    Islamabad: '#16336d',
    Lahore: '#15803d',
    Sahiwal: '#be123c',
    Wah: '#7c3aed',
  });
  // Every campus a different colour, ISB keeps the app navy.
  assert.equal(new Set(CAMPUSES.map((c) => c.color)).size, CAMPUSES.length);
  assert.equal(campusColor('Islamabad'), '#16336d');
  assert.equal(campusColor('Lahore'), '#15803d');
  // Unknown/old cached values fall back to ISB navy, like the short form.
  assert.equal(campusColor(null), '#16336d');
  assert.equal(campusColor('Vehari'), '#16336d');
  // Picker lists show the same colour as a small dot before the
  // name, in all three campus pickers; All campuses has no dot.
  const page = readFileSync(
    new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');
  const viewer = readFileSync(
    new URL('../src/web/components/papers/PaperViewer.tsx', import.meta.url), 'utf8');
  assert.equal(page.match(/dotColor: campus\.color/g)?.length, 2);
  assert.equal(viewer.match(/dotColor: campus\.color/g)?.length, 1);
  assert.match(page, /\{ value: 'All', label: 'All campuses' \},/);
  const picker = readFileSync(
    new URL('../src/web/components/shared/OverlayPicker.tsx', import.meta.url), 'utf8');
  assert.match(picker, /h-2 w-2 shrink-0 rounded-full/);
  assert.match(picker, /backgroundColor: option\.dotColor/);
});
