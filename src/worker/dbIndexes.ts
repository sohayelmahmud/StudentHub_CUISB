// D1 rows-read guard (29 Dec 2026): the daily free limit was
// burned by queries SQLite could not index — mostly UPPER()/
// LOWER() around a column, which silently turns an indexed
// lookup into a full table scan (the papers course-count join
// alone read 4.57M rows in 23 runs). Expression indexes match
// those exact expressions, so the queries keep their
// case-insensitive behaviour and stop scanning.
//
// Runtime ensure, same pattern as the other schema ensures:
// migrations do not run on deploy, so the indexes must create
// themselves. Once per isolate per database; every statement
// is IF NOT EXISTS and individually guarded, so a table that
// does not exist yet (fresh DB, tests) only skips its index.
// Migrations 0032 + 0034 + 0035 carry the same list for fresh databases.
export const DB_INDEXES: string[] = [
    // Auth: every login/register/reset looks users up by
    // LOWER(email); the UNIQUE index on email cannot serve it.
    'CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users (LOWER(email))',
    'CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at)',
    // GPA data, always read per user.
    'CREATE INDEX IF NOT EXISTS idx_semesters_user_sort ON semesters (user_id, sort_order)',
    'CREATE INDEX IF NOT EXISTS idx_courses_user_semester ON courses (user_id, semester_id)',
    "CREATE INDEX IF NOT EXISTS idx_courses_user_code ON courses (user_id, UPPER(TRIM(COALESCE(code, ''))))",
    'CREATE INDEX IF NOT EXISTS idx_marks_user_sort ON marks (user_id, sort_order)',
    'CREATE INDEX IF NOT EXISTS idx_marks_course ON marks (course_id)',
    'CREATE INDEX IF NOT EXISTS idx_grade_scale_user ON grade_scale (user_id, min_percent DESC)',
    'CREATE INDEX IF NOT EXISTS idx_prev_sem_user ON previous_semesters (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_user_hidden_courses_user ON user_hidden_courses (user_id, course_code)',
    'CREATE INDEX IF NOT EXISTS idx_user_removed_courses_user ON user_removed_courses (user_id, course_code)',
    // Catalogue: joins and lookups wrap code in UPPER() in
    // several routes; the PRIMARY KEY cannot serve those.
    'CREATE INDEX IF NOT EXISTS idx_preset_courses_upper_code ON preset_courses (UPPER(code))',
    'CREATE INDEX IF NOT EXISTS idx_preset_courses_approved ON preset_courses (approved, code)',
    // Papers: counts group by course, lists filter by course.
    'CREATE INDEX IF NOT EXISTS idx_papers_course_term_type ON papers (course_code, term, type)',
    'CREATE INDEX IF NOT EXISTS idx_papers_upper_course ON papers (UPPER(course_code))',
    // Papers catalogue groups by course_code + campus (issue
    // #56): covering index, so the GROUP BY needs no temp
    // B-tree. Jim created it by hand in live D1 on 29 Dec 2026;
    // this records it in code so a fresh DB gets it too.
    'CREATE INDEX IF NOT EXISTS idx_papers_course_campus ON papers (course_code, campus)',
    'CREATE INDEX IF NOT EXISTS idx_user_saved_papers_paper ON user_saved_papers (paper_id)',
    'CREATE INDEX IF NOT EXISTS idx_user_paper_opens_paper ON user_paper_opens (paper_id)',
    // Materials / feed: course lists, feed groups by post,
    // stuck-conversion sweep, counts by course+kind.
    'CREATE INDEX IF NOT EXISTS idx_course_materials_upper_course ON course_materials (UPPER(course_id), kind, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_course_materials_post ON course_materials (post_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_course_materials_feed ON course_materials (UPPER(course_id), post_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_course_materials_converting ON course_materials (conversion_status, updated_at)',
    'CREATE INDEX IF NOT EXISTS idx_course_materials_cached ON course_materials (is_cached, last_accessed_at)',
    'CREATE INDEX IF NOT EXISTS idx_papers_cached ON papers (is_cached, last_accessed_at)',
    'CREATE INDEX IF NOT EXISTS idx_user_recent_files_material ON user_recent_files (material_id)',
    'CREATE INDEX IF NOT EXISTS idx_user_saved_materials_material ON user_saved_materials (material_id)',
    // Teachers: name matching is case-insensitive; course
    // links are read by course as often as by teacher.
    'CREATE INDEX IF NOT EXISTS idx_teachers_lower_name ON teachers (LOWER(name))',
    'CREATE INDEX IF NOT EXISTS idx_teacher_courses_upper_course ON teacher_courses (UPPER(course_code), teacher_id)',
    // Routine: UPPER(program)/UPPER(section)/UPPER(course_code)
    // filters everywhere in schedule, CR and tasks routes.
    'CREATE INDEX IF NOT EXISTS idx_routine_slots_upper_lookup ON routine_slots (UPPER(program), semester, UPPER(section), UPPER(course_code), day_of_week, start_time)',
    'CREATE INDEX IF NOT EXISTS idx_routine_slots_upper_course ON routine_slots (UPPER(course_code))',
    'CREATE INDEX IF NOT EXISTS idx_routine_slots_teacher ON routine_slots (teacher_id)',
    'CREATE INDEX IF NOT EXISTS idx_routine_slots_lower_teacher ON routine_slots (LOWER(teacher_name))',
    'CREATE INDEX IF NOT EXISTS idx_routine_options_upper_lookup ON routine_options (term, UPPER(program), semester_no, UPPER(section_short), UPPER(course_code))',
    'CREATE INDEX IF NOT EXISTS idx_routine_sections_upper_lookup ON routine_sections (term, UPPER(program), semester_no, UPPER(section_short))',
    'CREATE INDEX IF NOT EXISTS idx_routine_option_slots_option ON routine_option_slots (option_id, slot_order)',
    'CREATE INDEX IF NOT EXISTS idx_course_templates_program_semester ON course_templates (program, semester)',
    'CREATE INDEX IF NOT EXISTS idx_program_sections_upper ON program_sections (UPPER(program), semester, section)',
    'CREATE INDEX IF NOT EXISTS idx_user_routine_overrides_profile ON user_routine_overrides (user_id, term, program, semester_no, section_short)',
    // Exams / makeup / class changes, read per section.
    'CREATE INDEX IF NOT EXISTS idx_exam_slots_section ON exam_slots (term, program, semester_no, section_short, date)',
    'CREATE INDEX IF NOT EXISTS idx_makeup_classes_section ON makeup_classes (UPPER(program), semester, date, start_time)',
    'CREATE INDEX IF NOT EXISTS idx_class_exceptions_section ON class_exceptions (UPPER(program), semester, start_date, start_time)',
    // CR / messages: per user, per email (case-insensitive),
    // per section.
    'CREATE INDEX IF NOT EXISTS idx_cr_permissions_user ON cr_permissions (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_cr_permissions_lower_email ON cr_permissions (LOWER(email))',
    'CREATE INDEX IF NOT EXISTS idx_cr_permissions_section ON cr_permissions (UPPER(program), semester, UPPER(section))',
    'CREATE INDEX IF NOT EXISTS idx_cr_applications_user ON cr_applications (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_cr_applications_lower_email ON cr_applications (LOWER(email))',
    'CREATE INDEX IF NOT EXISTS idx_cr_applications_section_status ON cr_applications (UPPER(program), semester, UPPER(section), status)',
    'CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id)',
    'CREATE INDEX IF NOT EXISTS idx_messages_lower_email ON messages (LOWER(email))',
    // Tasks: the list query ORs personal / own-section /
    // profile-section; each arm needs its own index for
    // SQLite's multi-index OR. Tags likewise.
    'CREATE INDEX IF NOT EXISTS idx_tasks_personal ON tasks (scope, created_by, due_at)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_section ON tasks (scope, program, semester, section, due_at)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_upper_section ON tasks (scope, UPPER(program), semester, UPPER(section), due_at)',
    'CREATE INDEX IF NOT EXISTS idx_task_tags_personal ON task_tags (scope, created_by, title)',
    'CREATE INDEX IF NOT EXISTS idx_task_tags_section ON task_tags (scope, program, semester, section, title)',
    'CREATE INDEX IF NOT EXISTS idx_task_tags_upper_section ON task_tags (scope, UPPER(program), semester, UPPER(section), title)',
    // Study plans / MCP tokens, per user.
    'CREATE INDEX IF NOT EXISTS idx_study_plans_user ON study_plans (user_id, archived, updated_at)',
    'CREATE INDEX IF NOT EXISTS idx_study_plan_items_plan ON study_plan_items (plan_id, scheduled_date)',
    'CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user ON mcp_tokens (user_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_mcp_activity_token ON mcp_activity (token_id, created_at DESC)',
    // Retention sweep deletes by created_at alone; the token
    // index cannot serve it (token_id leads). Also ensured in
    // mcpTokens.ts, since this list may run before the table
    // exists and swallow the failure.
    'CREATE INDEX IF NOT EXISTS idx_mcp_activity_created_at ON mcp_activity (created_at)',
];

const ensuredDbs = new WeakSet<object>();

export async function ensureDbIndexes(db: D1Database): Promise<void> {
    if (!db || ensuredDbs.has(db)) return;
    // Mark first: a concurrent request on this isolate must
    // not start a second copy of the same DDL.
    ensuredDbs.add(db);
    await Promise.all(DB_INDEXES.map(async (sql) => {
        try { await db.prepare(sql).run(); } catch { /* table not created yet */ }
    }));
}
