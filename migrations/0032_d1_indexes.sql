-- D1 rows-read guard: expression indexes for the UPPER()/LOWER()
-- filters SQLite otherwise full-scans. Same list as
-- src/worker/dbIndexes.ts, which also ensures them at runtime
-- because migrations do not run on deploy.
-- Five indexes on runtime-only tables/columns (post_id,
-- teachers, teacher_courses, routine_slots.teacher_id) live
-- only in the runtime ensure, not here.

CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_semesters_user_sort ON semesters (user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_courses_user_semester ON courses (user_id, semester_id);
CREATE INDEX IF NOT EXISTS idx_courses_user_code ON courses (user_id, UPPER(TRIM(COALESCE(code, ''))));
CREATE INDEX IF NOT EXISTS idx_marks_user_sort ON marks (user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_marks_course ON marks (course_id);
CREATE INDEX IF NOT EXISTS idx_grade_scale_user ON grade_scale (user_id, min_percent DESC);
CREATE INDEX IF NOT EXISTS idx_prev_sem_user ON previous_semesters (user_id);
CREATE INDEX IF NOT EXISTS idx_user_hidden_courses_user ON user_hidden_courses (user_id, course_code);
CREATE INDEX IF NOT EXISTS idx_user_removed_courses_user ON user_removed_courses (user_id, course_code);
CREATE INDEX IF NOT EXISTS idx_preset_courses_upper_code ON preset_courses (UPPER(code));
CREATE INDEX IF NOT EXISTS idx_preset_courses_approved ON preset_courses (approved, code);
CREATE INDEX IF NOT EXISTS idx_papers_course_term_type ON papers (course_code, term, type);
CREATE INDEX IF NOT EXISTS idx_papers_upper_course ON papers (UPPER(course_code));
CREATE INDEX IF NOT EXISTS idx_user_saved_papers_paper ON user_saved_papers (paper_id);
CREATE INDEX IF NOT EXISTS idx_course_materials_upper_course ON course_materials (UPPER(course_id), kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_course_materials_converting ON course_materials (conversion_status, updated_at);
CREATE INDEX IF NOT EXISTS idx_course_materials_cached ON course_materials (is_cached, last_accessed_at);
CREATE INDEX IF NOT EXISTS idx_user_recent_files_material ON user_recent_files (material_id);
CREATE INDEX IF NOT EXISTS idx_user_saved_materials_material ON user_saved_materials (material_id);
CREATE INDEX IF NOT EXISTS idx_routine_slots_upper_lookup ON routine_slots (UPPER(program), semester, UPPER(section), UPPER(course_code), day_of_week, start_time);
CREATE INDEX IF NOT EXISTS idx_routine_slots_upper_course ON routine_slots (UPPER(course_code));
CREATE INDEX IF NOT EXISTS idx_routine_slots_lower_teacher ON routine_slots (LOWER(teacher_name));
CREATE INDEX IF NOT EXISTS idx_routine_options_upper_lookup ON routine_options (term, UPPER(program), semester_no, UPPER(section_short), UPPER(course_code));
CREATE INDEX IF NOT EXISTS idx_routine_sections_upper_lookup ON routine_sections (term, UPPER(program), semester_no, UPPER(section_short));
CREATE INDEX IF NOT EXISTS idx_routine_option_slots_option ON routine_option_slots (option_id, slot_order);
CREATE INDEX IF NOT EXISTS idx_course_templates_program_semester ON course_templates (program, semester);
CREATE INDEX IF NOT EXISTS idx_program_sections_upper ON program_sections (UPPER(program), semester, section);
CREATE INDEX IF NOT EXISTS idx_user_routine_overrides_profile ON user_routine_overrides (user_id, term, program, semester_no, section_short);
CREATE INDEX IF NOT EXISTS idx_exam_slots_section ON exam_slots (term, program, semester_no, section_short, date);
CREATE INDEX IF NOT EXISTS idx_makeup_classes_section ON makeup_classes (UPPER(program), semester, date, start_time);
CREATE INDEX IF NOT EXISTS idx_class_exceptions_section ON class_exceptions (UPPER(program), semester, start_date, start_time);
CREATE INDEX IF NOT EXISTS idx_cr_permissions_user ON cr_permissions (user_id);
CREATE INDEX IF NOT EXISTS idx_cr_permissions_lower_email ON cr_permissions (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_cr_permissions_section ON cr_permissions (UPPER(program), semester, UPPER(section));
CREATE INDEX IF NOT EXISTS idx_cr_applications_user ON cr_applications (user_id);
CREATE INDEX IF NOT EXISTS idx_cr_applications_lower_email ON cr_applications (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_cr_applications_section_status ON cr_applications (UPPER(program), semester, UPPER(section), status);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id);
CREATE INDEX IF NOT EXISTS idx_messages_lower_email ON messages (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_tasks_personal ON tasks (scope, created_by, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_section ON tasks (scope, program, semester, section, due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_upper_section ON tasks (scope, UPPER(program), semester, UPPER(section), due_at);
CREATE INDEX IF NOT EXISTS idx_task_tags_personal ON task_tags (scope, created_by, title);
CREATE INDEX IF NOT EXISTS idx_task_tags_section ON task_tags (scope, program, semester, section, title);
CREATE INDEX IF NOT EXISTS idx_task_tags_upper_section ON task_tags (scope, UPPER(program), semester, UPPER(section), title);
CREATE INDEX IF NOT EXISTS idx_study_plans_user ON study_plans (user_id, archived, updated_at);
CREATE INDEX IF NOT EXISTS idx_study_plan_items_plan ON study_plan_items (plan_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user ON mcp_tokens (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_activity_token ON mcp_activity (token_id, created_at DESC);
