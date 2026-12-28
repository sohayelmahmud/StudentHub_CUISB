import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DB_INDEXES, ensureDbIndexes } from '../src/worker/dbIndexes.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('expression indexes cover the UPPER/LOWER filters that full-scanned', () => {
    const all = DB_INDEXES.join('\n');
    for (const needle of [
        'users (LOWER(email))',
        'preset_courses (UPPER(code))',
        'papers (course_code, term, type)',
        'course_materials (UPPER(course_id), kind, created_at DESC)',
        'course_materials (post_id, id)',
        'teachers (LOWER(name))',
        'teacher_courses (UPPER(course_code), teacher_id)',
        'routine_slots (UPPER(program), semester, UPPER(section), UPPER(course_code)',
        'routine_options (term, UPPER(program), semester_no, UPPER(section_short), UPPER(course_code))',
        'makeup_classes (UPPER(program), semester, date, start_time)',
        'class_exceptions (UPPER(program), semester, start_date, start_time)',
        'tasks (scope, created_by, due_at)',
        'tasks (scope, program, semester, section, due_at)',
    ]) assert.ok(all.includes(needle), needle);
    assert.ok(DB_INDEXES.every((sql) => sql.startsWith('CREATE INDEX IF NOT EXISTS')));
    assert.equal(new Set(DB_INDEXES).size, DB_INDEXES.length);
});

test('migration 0032 carries the runtime list minus runtime-only tables', () => {
    const migration = read('migrations/0032_d1_indexes.sql');
    // post_id / teachers / teacher_courses / teacher_id exist
    // only via runtime ensures, so a migration-built database
    // cannot index them yet; the runtime ensure covers them.
    const runtimeOnly = ['idx_course_materials_post', 'idx_course_materials_feed',
        'idx_teachers_lower_name', 'idx_teacher_courses_upper_course', 'idx_routine_slots_teacher',
        // already created by migration 0030 itself
        'idx_user_paper_opens_paper', 'idx_papers_cached'];
    for (const sql of DB_INDEXES) {
        if (runtimeOnly.some((name) => sql.includes(name))) continue;
        assert.ok(migration.includes(`${sql};`), sql);
    }
});

test('ensureDbIndexes runs once per database and survives missing tables', async () => {
    const ran: string[] = [];
    const db = {
        prepare: (sql: string) => ({
            run: async () => {
                ran.push(sql);
                if (sql.includes('program_sections')) throw new Error('no such table');
            },
        }),
    } as unknown as D1Database;
    await ensureDbIndexes(db);
    await ensureDbIndexes(db);
    assert.equal(ran.length, DB_INDEXES.length);
});

test('hot lists are KV-cached and mutations clear the cache', () => {
    const papers = read('src/worker/routes/papers.ts');
    assert.match(papers, /papers:all-courses:v1/);
    assert.match(papers, /clearAllCoursesCache\(c\.env\)/);
    const materials = read('src/worker/routes/materials.ts');
    assert.match(materials, /materials:counts:v1/);
    assert.ok((materials.match(/clearCountsCache\(c\.env\)/g) ?? []).length >= 4);
    const routines = read('src/worker/routes/routines.ts');
    assert.match(routines, /teachers:v1/);
    assert.match(routines, /loadLegacyOptions\(c\.env\.gpa_db, program, semester\)/);
    assert.match(routines, /WHERE UPPER\(program\) = \? AND semester = \?/);
    assert.doesNotMatch(routines, /Load all options for the active term across all programs/);
    const preset = read('src/worker/routes/presetCourses.ts');
    assert.match(preset, /preset-courses:v1:/);
    const known = read('src/worker/utils/knownPrograms.ts');
    assert.match(known, /programs:v1:/);
});

test('index ensure is wired before routes on api and mcp', () => {
    const index = read('src/worker/index.ts');
    assert.match(index, /ensureDbIndexes\(c\.env\.gpa_db\)/);
    assert.ok(index.indexOf('ensureDbIndexes') < index.indexOf("app.route('/', authRoutes)"));
});
