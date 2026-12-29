// Issue #53: Add/Edit only listed the student's own program/
// semester because schedule GET options were narrowed in v147,
// and a cross-program Add then vanished from schedule GET (the
// override resolved only against the narrowed slice). Covers
// GET /api/studenthub/routine-options (full catalogue, KV
// cached) and the schedule companion fix, legacy + imported.
// Standalone like backend-fixes (not in package.json "test"):
//   node --test tests/routine-options.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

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

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort()) {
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
    store,
    puts,
    put: async (key: string, value: any, options?: any) => {
      store.set(key, value);
      puts.push({ key, options });
    },
    // Real KV 'json' reads come back parsed.
    get: async (key: string, type?: string) => {
      const value = store.get(key) ?? null;
      return type === 'json' && typeof value === 'string' ? JSON.parse(value) : value;
    },
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

const envFor = (h: any, kv: any = makeKv()) => ({
  gpa_db: h.db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
});

function addUser(h: any, id: string) {
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, 'hash-secret', 'salt-secret', ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, `${id}@x.test`, Date.now(),
  );
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, cookie: `session_id=sess-${id}` };
}

const req = (env: any, user: any, path: string, init: any = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env);
const jsonReq = (env: any, user: any, method: string, path: string, body: any) =>
  req(env, user, path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const SCHEDULE = '/api/studenthub/schedule?program=BCS&semester=2&section=2B';

test('legacy: routine-options lists cross-program/semester, KV-cached; cross Add shows in schedule', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const user = addUser(h, 'legacy-user');
  h.raw(`INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES
         ('CSC241', 'OOP', 4, 3), ('SEN301', 'Software Design', 3, 3),
         ('CSC499', 'Final Project', 3, 3), ('AAI101', 'AI Basics', 3, 3)`);
  const slot = (id: string, program: string, semester: number, section: string,
    code: string, day: string) => h.raw(
    `INSERT INTO routine_slots (id, program, semester, section, course_code, day_of_week, start_time, end_time, room, teacher_name, slot_type)
     VALUES (?, ?, ?, ?, ?, ?, '08:30', '10:00', '107', 'Dr X', 'Lecture')`,
    id, program, semester, section, code, day);
  slot('s1', 'BCS', 2, '2B', 'CSC241', 'Mon');
  slot('s2', 'BCS', 2, '2A', 'CSC241', 'Tue');
  slot('s3', 'BSE', 3, '3A', 'SEN301', 'Wed'); // cross-program + cross-semester
  slot('s4', 'BCS', 4, '4A', 'CSC499', 'Thu'); // cross-semester, own program

  // Guest can read the catalogue (public prefix, like schedule).
  let res = await req(env, null, '/api/studenthub/routine-options');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') ?? '', /public, max-age=300/);
  let body = await res.json();
  assert.equal(body.term, 'legacy');
  const codes = body.options.map((o: any) => o.courseCode);
  assert.ok(codes.includes('SEN301'), 'cross-program option listed');
  assert.ok(codes.includes('CSC499'), 'cross-semester option listed');
  const cross = body.options.find((o: any) => o.courseCode === 'SEN301');
  assert.equal(cross.id, 'legacy:BSE:3:BSE-3A:SEN301');
  assert.equal(cross.program, 'BSE');
  assert.equal(cross.semesterNo, 3);
  assert.equal(cross.slots.length, 1);

  // KV filled with a 300s TTL; a new D1 row does not appear on
  // the next read (served from KV, no second D1 load).
  assert.ok(kv.store.has('routine-options:v1:legacy'));
  assert.equal(
    kv.puts.find((p) => p.key === 'routine-options:v1:legacy')?.options?.expirationTtl, 300);
  slot('s5', 'BAI', 1, '1A', 'AAI101', 'Fri');
  res = await req(env, null, '/api/studenthub/routine-options');
  body = await res.json();
  assert.ok(!body.options.some((o: any) => o.courseCode === 'AAI101'),
    'KV hit serves the cached catalogue');
  // Junk / wrong-term cache payloads never serve: D1 is truth.
  kv.store.set('routine-options:v1:legacy', JSON.stringify({ term: 'FA26', options: [] }));
  res = await req(env, null, '/api/studenthub/routine-options');
  body = await res.json();
  assert.ok(body.options.some((o: any) => o.courseCode === 'AAI101'),
    'stale-term cache falls back to D1');

  // Schedule stays narrowed before any cross Add.
  res = await req(env, user, SCHEDULE);
  assert.equal(res.status, 200);
  body = await res.json();
  assert.ok(!body.options.some((o: any) => o.courseCode === 'SEN301'));
  assert.deepEqual(body.courses.map((c: any) => c.code), ['CSC241']);

  // Cross-program Add (POST already allowed it), then schedule
  // GET must show it in courses, slots, groups and options —
  // the companion bug made it vanish.
  res = await jsonReq(env, user, 'POST', '/api/studenthub/routine-overrides', {
    program: 'BCS', semester: 2, section: '2B',
    action: 'add', courseCode: 'SEN301', optionId: 'legacy:BSE:3:BSE-3A:SEN301',
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).action, 'added');

  res = await req(env, user, SCHEDULE);
  body = await res.json();
  assert.ok(body.courses.some((c: any) => c.code === 'SEN301'), 'added course in courses');
  assert.ok(body.slots.some((s: any) => s.course_code === 'SEN301' && s.day_of_week === 'Wed'),
    'added course slot in slots');
  const group = body.groups.find((g: any) => g.option.courseCode === 'SEN301');
  assert.equal(group?.status, 'added');
  assert.equal(group?.option.id, 'legacy:BSE:3:BSE-3A:SEN301');
  assert.ok(body.options.some((o: any) => o.id === 'legacy:BSE:3:BSE-3A:SEN301'),
    'cross option merged into schedule options');
  // Only the user's own cross option rides along, not the catalogue.
  assert.ok(!body.options.some((o: any) => o.courseCode === 'CSC499'));
  assert.ok(!body.options.some((o: any) => o.courseCode === 'AAI101'));
});

test('imported: routine-options lists cross-program, KV-cached; cross Add/Edit show in schedule', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const user = addUser(h, 'imported-user');
  h.raw(`INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES
         ('CSC241', 'OOP', 4, 3), ('SEN301', 'Software Design', 3, 3),
         ('AAI101', 'AI Basics', 3, 3)`);
  h.raw("INSERT INTO routine_terms (name, is_active, created_at) VALUES ('FA26', 1, 1)");
  const section = (program: string, semester: number, short: string, code: string) => h.raw(
    `INSERT INTO routine_sections (term, program, semester_no, section_short, section_code, is_split)
     VALUES ('FA26', ?, ?, ?, ?, 0)`, program, semester, short, code);
  section('BCS', 2, 'BCS-2B', '2B');
  section('BSE', 3, 'BSE-3A', '3A');
  const option = (id: string, code: string, short: string, program: string,
    semester: number, day: string) => {
    h.raw(`INSERT INTO routine_options (id, term, course_code, course_title, credit_hours, section_short, program, semester_no, theory_instructor, weekly_slot_count)
           VALUES (?, 'FA26', ?, ?, '3', ?, ?, ?, 'Dr X', 1)`,
      id, code, code, short, program, semester);
    h.raw(`INSERT INTO routine_option_slots (id, option_id, slot_order, day, from_time, to_time, slot_type, room)
           VALUES (?, ?, 1, ?, '08:30', '10:00', 'Lecture', '107')`, `${id}-slot`, id, day);
  };
  option('opt-bcs-csc241', 'CSC241', 'BCS-2B', 'BCS', 2, 'Monday');
  option('opt-bse-sen301', 'SEN301', 'BSE-3A', 'BSE', 3, 'Wednesday');
  option('opt-bse-csc241', 'CSC241', 'BSE-3A', 'BSE', 3, 'Thursday');

  let res = await req(env, null, '/api/studenthub/routine-options');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') ?? '', /public, max-age=300/);
  let body = await res.json();
  assert.equal(body.term, 'FA26');
  assert.deepEqual(
    body.options.map((o: any) => o.id).sort(),
    ['opt-bcs-csc241', 'opt-bse-csc241', 'opt-bse-sen301']);
  const cross = body.options.find((o: any) => o.id === 'opt-bse-sen301');
  assert.equal(cross.program, 'BSE');
  assert.equal(cross.semesterNo, 3);
  assert.equal(cross.slots[0].day, 'Wednesday');

  // KV hit: a later D1 option stays invisible until TTL/expiry.
  assert.ok(kv.store.has('routine-options:v1:FA26'));
  section('BAI', 1, 'BAI-1A', '1A');
  option('opt-bai-aai101', 'AAI101', 'BAI-1A', 'BAI', 1, 'Friday');
  res = await req(env, null, '/api/studenthub/routine-options');
  body = await res.json();
  assert.ok(!body.options.some((o: any) => o.id === 'opt-bai-aai101'),
    'KV hit serves the cached catalogue');

  // Schedule narrowed; cross Add then shows (companion fix).
  res = await req(env, user, SCHEDULE);
  body = await res.json();
  assert.deepEqual(body.options.map((o: any) => o.id), ['opt-bcs-csc241']);
  res = await jsonReq(env, user, 'POST', '/api/studenthub/routine-overrides', {
    program: 'BCS', semester: 2, section: '2B',
    action: 'add', courseCode: 'SEN301', optionId: 'opt-bse-sen301',
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).action, 'added');
  res = await req(env, user, SCHEDULE);
  body = await res.json();
  assert.ok(body.courses.some((c: any) => c.code === 'SEN301'));
  assert.ok(body.slots.some((s: any) => s.course_code === 'SEN301' && s.day_of_week === 'Wed'));
  assert.equal(body.groups.find((g: any) => g.option.courseCode === 'SEN301')?.status, 'added');
  assert.ok(body.options.some((o: any) => o.id === 'opt-bse-sen301'));
  assert.ok(!body.options.some((o: any) => o.id === 'opt-bai-aai101'),
    'only the user\'s own cross option rides along');

  // Cross-program Edit of a default course resolves too, instead
  // of silently falling back to the default option.
  res = await jsonReq(env, user, 'POST', '/api/studenthub/routine-overrides', {
    program: 'BCS', semester: 2, section: '2B',
    action: 'edit', courseCode: 'CSC241', optionId: 'opt-bse-csc241',
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).action, 'edited');
  res = await req(env, user, SCHEDULE);
  body = await res.json();
  const edited = body.groups.find((g: any) => g.option.courseCode === 'CSC241');
  assert.equal(edited?.status, 'edited');
  assert.equal(edited?.option.id, 'opt-bse-csc241');
  assert.ok(body.slots.some((s: any) => s.course_code === 'CSC241' && s.day_of_week === 'Thu'));
});

test('client wiring: editor fetches full catalogue on open, narrow fallback', () => {
  const api = readFileSync(new URL('../src/web/lib/studentHubApi.ts', import.meta.url), 'utf8');
  assert.match(api, /export function fetchRoutineOptions\(\)/);
  assert.match(api, /routineOptionsInFlight/);
  assert.match(api, /5 \* 60_000/);
  const tab = readFileSync(
    new URL('../src/web/components/schedule/TimetableTab.tsx', import.meta.url), 'utf8');
  assert.match(tab, /groupOptions\(fullOptions \?\? schedule\.options \?\? \[\]\)/);
  assert.match(tab, /if \(!editorMode \|\| fullOptions\) return;/);
  assert.match(tab, /Loading all courses/);
  const auth = readFileSync(new URL('../src/worker/middleware/auth.ts', import.meta.url), 'utf8');
  assert.match(auth, /'\/api\/studenthub\/routine-options',/);
});
