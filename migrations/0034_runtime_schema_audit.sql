-- Runtime schema audit (issue #50, 29 Dec 2026): everything the
-- runtime ensures create that no migration recorded, so a fresh
-- database built from migrations alone reproduces the real schema.
-- Definitions are copied exactly from the runtime ensures:
--   material_posts / course_materials.post_id / teachers /
--     teacher_courses — src/worker/routes/materials.ts
--   teachers / teacher_courses / routine_slots.teacher_id —
--     src/worker/utils/teachers.ts
--   cr_applications.decided_at — src/worker/cr.ts
--   storage_settings.b2_max_upload_mb — src/worker/storageSettings.ts
--   indexes — src/worker/dbIndexes.ts (0032 could not carry the
--     ones on the runtime-only tables/columns above, and
--     idx_papers_cached was missed there entirely)
-- idx_mcp_activity_created_at existed nowhere in the repo: it was
-- created by hand in the live D1 console for the retention sweep
-- (DELETE ... WHERE created_at < cutoff in retention.ts, which
-- idx_mcp_activity_token cannot serve — token_id leads there).
-- It is now also ensured at runtime (dbIndexes.ts + mcpTokens.ts).
--
-- WARNING: SQLite has no ADD COLUMN IF NOT EXISTS, and wrangler
-- tracks applied migrations in its ledger, so the plain ALTERs
-- below are correct for a FRESH database built from migrations in
-- order. On the EXISTING production database those four columns
-- already exist (the runtime ensures added them), so applying
-- this file there will FAIL with "duplicate column name". Do not
-- run it against the existing DB as-is; either mark it applied in
-- the ledger without executing, or skip it there. The runtime
-- ensures remain the authority on production. (Same note as 0021.)
-- The tables and indexes are IF NOT EXISTS and safe anywhere.

CREATE TABLE IF NOT EXISTS material_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id TEXT NOT NULL, kind TEXT NOT NULL,
    caption TEXT, teacher_id INTEGER, teacher_name TEXT,
    uploader_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
    designation TEXT, email TEXT, office_room TEXT, department_id INTEGER);
CREATE TABLE IF NOT EXISTS teacher_courses (
    teacher_id INTEGER NOT NULL, course_code TEXT NOT NULL,
    PRIMARY KEY (teacher_id, course_code));

ALTER TABLE cr_applications ADD COLUMN decided_at TEXT;
ALTER TABLE course_materials ADD COLUMN post_id INTEGER;
ALTER TABLE routine_slots ADD COLUMN teacher_id INTEGER;
ALTER TABLE storage_settings ADD COLUMN b2_max_upload_mb INTEGER NOT NULL DEFAULT 50;

CREATE INDEX IF NOT EXISTS idx_course_materials_post ON course_materials (post_id, id);
CREATE INDEX IF NOT EXISTS idx_course_materials_feed ON course_materials (UPPER(course_id), post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_papers_cached ON papers (is_cached, last_accessed_at);
CREATE INDEX IF NOT EXISTS idx_teachers_lower_name ON teachers (LOWER(name));
CREATE INDEX IF NOT EXISTS idx_teacher_courses_upper_course ON teacher_courses (UPPER(course_code), teacher_id);
CREATE INDEX IF NOT EXISTS idx_routine_slots_teacher ON routine_slots (teacher_id);
CREATE INDEX IF NOT EXISTS idx_mcp_activity_created_at ON mcp_activity (created_at);
