// Issue #50: a fresh database built from migrations alone must
// reproduce the real schema — including the tables/columns/indexes
// that only runtime ensures used to create (migration 0034), and
// idx_mcp_activity_created_at, which existed only as a hand-run
// CREATE INDEX in the live D1 console.
//   node --test tests/migration-audit.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { DB_INDEXES } from '../src/worker/dbIndexes.ts';

const migrationFiles = readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort();
const readMigration = (file: string) =>
    readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');

function freshDb() {
    const db = new DatabaseSync(':memory:');
    for (const file of migrationFiles) db.exec(readMigration(file));
    return db;
}

test('fresh DB from all migrations has the runtime-only tables, columns and indexes', () => {
    const db = freshDb();
    const tables = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all() as any[]).map((r) => r.name));
    for (const table of ['material_posts', 'teachers', 'teacher_courses']) {
        assert.ok(tables.has(table), `missing table ${table}`);
    }

    const columns = (table: string) => new Set((db.prepare(
        `PRAGMA table_info(${table})`,
    ).all() as any[]).map((r) => r.name));
    assert.ok(columns('cr_applications').has('decided_at'), 'cr_applications.decided_at');
    assert.ok(columns('course_materials').has('post_id'), 'course_materials.post_id');
    assert.ok(columns('routine_slots').has('teacher_id'), 'routine_slots.teacher_id');
    assert.ok(columns('storage_settings').has('b2_max_upload_mb'), 'storage_settings.b2_max_upload_mb');

    const indexes = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index'",
    ).all() as any[]).map((r) => r.name));
    for (const index of [
        'idx_course_materials_post', 'idx_course_materials_feed',
        'idx_papers_cached', 'idx_teachers_lower_name',
        'idx_teacher_courses_upper_course', 'idx_routine_slots_teacher',
        'idx_mcp_activity_created_at', 'idx_preset_courses_upper_code',
        'idx_papers_course_campus',
    ]) assert.ok(indexes.has(index), `missing index ${index}`);
    db.close();
});

test('retention created_at sweep searches idx_mcp_activity_created_at', () => {
    const db = freshDb();
    // Same shape as retention.ts deleteBatch for mcp_activity.
    const plan = (db.prepare(
        `EXPLAIN QUERY PLAN DELETE FROM mcp_activity WHERE rowid IN (
            SELECT rowid FROM mcp_activity WHERE created_at < ? LIMIT ?
        )`,
    ).all(0, 500) as any[]).map((r) => r.detail).join('\n');
    assert.match(plan, /SEARCH .* USING (COVERING )?INDEX idx_mcp_activity_created_at/);
    db.close();
});

test('every runtime DB_INDEXES name appears in the migrations', () => {
    const inMigrations = new Set<string>();
    for (const file of migrationFiles) {
        // Strip comment lines so a mention is not a definition.
        const sql = readMigration(file).split('\n')
            .filter((line) => !line.trimStart().startsWith('--')).join('\n');
        for (const match of sql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g)) {
            inMigrations.add(match[1]);
        }
    }
    for (const sql of DB_INDEXES) {
        const name = sql.match(/CREATE INDEX IF NOT EXISTS (\w+)/)?.[1];
        assert.ok(name, sql);
        assert.ok(inMigrations.has(name), `${name} not in any migration`);
    }
});

test('papers catalogue GROUP BY uses idx_papers_course_campus, no temp B-tree (issue #56)', () => {
    const db = freshDb();
    // Exact catalogue shape from src/worker/routes/papers.ts.
    const plan = (db.prepare(
        `EXPLAIN QUERY PLAN
         SELECT p.course_code, p.campus, COUNT(*) AS n, MAX(pr.name) AS course_name
         FROM papers p
         LEFT JOIN preset_courses pr ON UPPER(pr.code) = UPPER(p.course_code)
         GROUP BY p.course_code, p.campus ORDER BY p.course_code`,
    ).all() as any[]).map((r) => r.detail).join('\n');
    assert.match(plan, /SCAN p USING COVERING INDEX idx_papers_course_campus/);
    assert.doesNotMatch(plan, /USE TEMP B-TREE FOR GROUP BY/);
    db.close();
});
