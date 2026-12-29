import { getCookie } from 'hono/cookie';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../types';
import { ensureProgramSchedule } from '../utils/programSchedule.ts';
import { CUI_BCS_COURSES, repairCatalogueCourse } from '../../shared/cuiCourses.ts';
import { canonSection } from '../../shared/crSections.ts';
import { matchTeachers } from '../../shared/teacherMatch.ts';
import { ensureCrTables } from '../cr.ts';
import { getKnownPrograms } from '../utils/knownPrograms.ts';
import {
    parseProgramSectionsCache,
    sectionCacheKey,
    SECTION_CACHE_TTL_SECONDS,
    type ProgramSectionsCache,
} from '../../shared/sectionCache.ts';

export const routineRoutes = new Hono<AppContext>();

const shortDayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
type ShortDay = (typeof shortDayOrder)[number];

const dayCodeSchema = z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_-]+$/.test(value), 'Invalid code');

type SectionRow = {
    section_short: string;
    section_code: string | null;
};

type RoutineOptionRow = {
    id: string;
    term: string;
    course_code: string;
    course_title: string;
    credit_hours: string;
    section_short: string;
    program: string;
    semester_no: number;
    theory_instructor: string;
    lab_instructor: string;
    weekly_slot_count: number;
    slot_order: number | null;
    slot_id: string | null;
    day: string | null;
    from_time: string | null;
    to_time: string | null;
    slot_type: string | null;
    room: string | null;
    preset_aliases?: string | null;
};

type RoutineOption = {
    id: string;
    term: string;
    courseCode: string;
    courseTitle: string;
    creditHours: string;
    sectionShort: string;
    program: string;
    semesterNo: number;
    theoryInstructor: string;
    labInstructor: string;
    weeklySlotCount: number;
    aliases: string[];
    slots: Array<{ id?: string; day: string; from: string; to: string; type: string; room: string }>;
};

function normalizeShortDay(day: string): ShortDay {
    const cleaned = day.trim().slice(0, 3).toLowerCase();
    const map: Record<string, ShortDay> = {
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
    };
    return map[cleaned] ?? (day.trim().slice(0, 3) as ShortDay);
}

function compareShortDays(a: string, b: string): number {
    const idxA = shortDayOrder.indexOf(a as ShortDay);
    const idxB = shortDayOrder.indexOf(b as ShortDay);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
}

// Avoid duplicating semester prefix when section already starts with it (e.g., "2B" in semester 2)
function formatSectionShort(program: string, semester: number, section: string | null): string {
    const clean = section?.trim().toUpperCase() || '';
    if (!clean) return `${program}-${semester}`;
    const suffix = clean.startsWith(String(semester)) ? clean : `${semester}${clean}`;
    return `${program}-${suffix}`;
}

async function getActiveTerm(db: D1Database): Promise<string | null> {
    const row = await db
        .prepare('SELECT name FROM routine_terms WHERE is_active = 1 LIMIT 1')
        .first<{ name: string }>();
    return row?.name ?? null;
}

// Registry tables (programs / program_sections) may not exist yet;
// every read is guarded and simply adds nothing when missing.
async function registryPrograms(db: D1Database): Promise<Array<{ code: string; semesters: number }>> {
    try {
        const rows = await db
            .prepare('SELECT code, semesters FROM programs')
            .all<{ code: string; semesters: number }>();
        return rows.results
            .map((row) => ({ code: row.code.trim().toUpperCase(), semesters: Number(row.semesters) || 0 }))
            .filter((row) => row.code);
    } catch {
        return [];
    }
}

async function getAvailablePrograms(env: AppContext['Bindings'], term: string | null): Promise<string[]> {
    // KV-cached UNION (knownPrograms.ts): this ran on every
    // schedule/availability load and full-scanned ~1k rows.
    return getKnownPrograms(env, term);
}

async function getAvailableSemesters(
    db: D1Database,
    term: string | null,
    program?: string,
): Promise<number[]> {
    const rows = program
        ? await db
            .prepare(
                `SELECT DISTINCT semester FROM (
                    SELECT semester_no AS semester FROM routine_sections WHERE term = ? AND program = ?
                    UNION SELECT semester_no AS semester FROM routine_options WHERE term = ? AND program = ?
                    UNION SELECT semester FROM course_templates WHERE program = ?
                    UNION SELECT semester FROM routine_slots WHERE program = ?
                 )
                 WHERE semester IS NOT NULL
                 ORDER BY semester`,
            )
            .bind(term, program, term, program, program, program)
            .all<{ semester: number }>()
        : await db
            .prepare(
                `SELECT DISTINCT semester FROM (
                    SELECT semester_no AS semester FROM routine_sections WHERE term = ?
                    UNION SELECT semester_no AS semester FROM routine_options WHERE term = ?
                    UNION SELECT semester FROM course_templates
                    UNION SELECT semester FROM routine_slots
                 )
                 WHERE semester IS NOT NULL
                 ORDER BY semester`,
            )
            .bind(term, term)
            .all<{ semester: number }>();
    const semesters = new Set(
        rows.results.map((row) => Number(row.semester)).filter((n) => Number.isInteger(n) && n > 0),
    );
    if (program) {
        const entry = (await registryPrograms(db)).find((row) => row.code === program);
        for (let n = 1; n <= (entry?.semesters ?? 0); n += 1) semesters.add(n);
    }
    return [...semesters].sort((a, b) => a - b);
}

async function getSectionChoices(
    db: D1Database,
    term: string | null,
    program: string,
    semester: number,
): Promise<SectionRow[]> {
    if (term) {
        const configured = await db
            .prepare(
                `SELECT section_short, section_code
                 FROM routine_sections
                 WHERE term = ? AND program = ? AND semester_no = ?
                 ORDER BY section_code, section_short`,
            )
            .bind(term, program, semester)
            .all<SectionRow>();
        if (configured.results.length) {
            const sectionPrefix = `${program}-${semester}`;
            const choices = configured.results.map((choice) => ({
                ...choice,
                section_code: choice.section_code ?? (
                    choice.section_short.startsWith(sectionPrefix)
                        ? choice.section_short.slice(sectionPrefix.length) || null
                        : null
                ),
            }));
            return mergeRegistrySections(db, program, semester, choices);
        }
    }

    const legacy = await db
        .prepare(
            `SELECT DISTINCT section
             FROM routine_slots
             WHERE program = ? AND semester = ?
             ORDER BY section`,
        )
        .bind(program, semester)
        .all<{ section: string | null }>();
    return mergeRegistrySections(db, program, semester, legacy.results.map(({ section }) => {
        const sectionCode = section?.trim().toUpperCase() || null;
        return {
            section_short: formatSectionShort(program, semester, section),
            section_code: sectionCode,
        };
    }));
}

// Union registry sections (canonical "2B" / "1") into the choices,
// deduped by canonical form so "B" and "2B" never both appear.
async function mergeRegistrySections(
    db: D1Database,
    program: string,
    semester: number,
    choices: SectionRow[],
): Promise<SectionRow[]> {
    let merged = choices;
    try {
        const rows = await db
            .prepare(
                `SELECT section FROM program_sections
                 WHERE UPPER(program) = ? AND semester = ? ORDER BY section`,
            )
            .bind(program, semester)
            .all<{ section: string }>();
        const known = new Set(
            choices.map((choice) => canonSection(choice.section_code, semester)),
        );
        merged = [...choices];
        for (const row of rows.results) {
            const canon = canonSection(row.section, semester);
            if (!canon || known.has(canon)) continue;
            known.add(canon);
            merged.push({ section_short: `${program}-${canon}`, section_code: canon });
        }
    } catch {
        // Registry not present yet; existing choices stand.
    }
    return dropPhantomSectionChoice(merged);
}

// Shared (null-section) slots produce a no-section choice (e.g. BCS-2)
// beside the real sections (BCS-2A/B); picking it empties the timetable.
// Drop it when real sections exist. Single-section programmes keep it —
// there it is the only choice.
function dropPhantomSectionChoice(choices: SectionRow[]): SectionRow[] {
    return choices.some((choice) => choice.section_code)
        ? choices.filter((choice) => choice.section_code)
        : choices;
}

async function getSessionUserId(c: Context<AppContext>): Promise<string | null> {
    // MCP dispatch authenticates by token and sets c.user, with no
    // session cookie; without this, routine-override drops were
    // skipped for MCP and dropped courses leaked into get_schedule.
    const contextUser = (c as any).get?.('user') as { id?: string } | undefined;
    if (contextUser?.id) return contextUser.id;
    const sessionId = getCookie(c, 'session_id');
    if (!sessionId) return null;
    const row = await c.env.gpa_db
        .prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?')
        .bind(sessionId, Date.now())
        .first<{ user_id: string }>();
    return row?.user_id ?? null;
}

function parsePresetAliases(value: string | null | undefined): string[] {
    if (!value) return [];
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.filter((a): a is string => typeof a === 'string') : [];
    } catch {
        return [];
    }
}

const ROUTINE_OPTION_SELECT = `SELECT o.id, o.term, o.course_code,
                    COALESCE(p.name, o.course_title) AS course_title,
                    COALESCE(CAST(p.credits AS TEXT), o.credit_hours) AS credit_hours,
                    p.aliases AS preset_aliases,
                    o.section_short, o.program, o.semester_no, o.theory_instructor,
                    o.lab_instructor, o.weekly_slot_count, s.id AS slot_id, s.slot_order, s.day,
                    s.from_time, s.to_time, s.slot_type, s.room
             FROM routine_options o
             LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(o.course_code)
             LEFT JOIN routine_option_slots s ON s.option_id = o.id`;

async function queryRoutineOptions(
    db: D1Database,
    where: string,
    binds: Array<string | number>,
): Promise<RoutineOption[]> {
    const rows = await db
        .prepare(
            `${ROUTINE_OPTION_SELECT}
             WHERE ${where}
             ORDER BY o.program, o.semester_no, o.course_code, o.section_short, s.slot_order`,
        )
        .bind(...binds)
        .all<RoutineOptionRow>();

    const grouped = new Map<string, RoutineOption>();
    for (const row of rows.results) {
        let option = grouped.get(row.id);
        if (!option) {
            option = {
                id: row.id,
                term: row.term,
                // POST uppercases the request code; keep option codes
                // uppercase so mixed-case DB rows still match.
                courseCode: row.course_code.trim().toUpperCase(),
                courseTitle: row.course_title,
                creditHours: row.credit_hours,
                sectionShort: row.section_short,
                program: row.program.trim().toUpperCase(),
                semesterNo: row.semester_no,
                theoryInstructor: row.theory_instructor,
                labInstructor: row.lab_instructor,
                weeklySlotCount: row.weekly_slot_count,
                aliases: parsePresetAliases(row.preset_aliases),
                slots: [],
            };
            grouped.set(row.id, option);
        }
        if (row.slot_order !== null && row.day && row.from_time && row.to_time && row.slot_type) {
            option.slots.push({
                id: row.slot_id ?? undefined,
                day: row.day,
                from: row.from_time,
                to: row.to_time,
                type: row.slot_type,
                room: row.room ?? '',
            });
        }
    }
    return [...grouped.values()];
}

// Schedule loads pass program+semester: only that slice, loading
// every program's options on each Home load burned D1 rows read
// (29 Dec 2026 limit). The routine-options endpoint omits both
// for the full editor catalogue, KV-cached instead (issue #53).
async function loadRoutineOptions(
    db: D1Database,
    term: string,
    program?: string,
    semester?: number,
): Promise<RoutineOption[]> {
    const predicates = ['o.term = ?'];
    const binds: Array<string | number> = [term];
    if (program) {
        predicates.push('UPPER(o.program) = ?');
        binds.push(program);
    }
    if (semester) {
        predicates.push('o.semester_no = ?');
        binds.push(semester);
    }
    return queryRoutineOptions(db, predicates.join(' AND '), binds);
}

// Just the options a user's overrides point at outside their own
// program/semester slice (cross-program Add/Edit): a handful of
// rows by primary key, only when such an override exists.
async function loadRoutineOptionsByIds(
    db: D1Database,
    term: string,
    ids: string[],
): Promise<RoutineOption[]> {
    if (!ids.length) return [];
    return queryRoutineOptions(
        db,
        `o.term = ? AND o.id IN (${ids.map(() => '?').join(',')})`,
        [term, ...ids],
    );
}

const LEGACY_TERM = 'legacy';

// One term decision for every route: an active term with no imported
// options behaves as legacy everywhere. GET used to serve legacy while
// POST/DELETE wrote under the empty active term, so the editor showed
// but Add/Edit/Drop 404'd and Restore/Reset silently no-oped.
async function resolveEffectiveTerm(db: D1Database): Promise<string> {
    const activeTerm = await getActiveTerm(db);
    if (!activeTerm) return LEGACY_TERM;
    const row = await db
        .prepare('SELECT COUNT(*) AS count FROM routine_options WHERE term = ?')
        .bind(activeTerm)
        .first<{ count: number }>();
    return row && row.count > 0 ? activeTerm : LEGACY_TERM;
}

// Build editor options from legacy routine_slots so Add/Edit works even
// when no routine term has been imported. Shared (null-section) slots
// merge into each section's option for the same course.
async function loadLegacyOptions(
    db: D1Database,
    program?: string,
    semester?: number,
): Promise<RoutineOption[]> {
    // Filtered when the caller knows the section (schedule
    // load): the unfiltered form full-scanned routine_slots,
    // preset_courses and course_templates on every Home load.
    // The unfiltered form stays for Add, which may pick an
    // option from any program/semester.
    const slotRows = await (program && semester
        ? db.prepare(
            `SELECT id, program, semester, section, course_code, day_of_week,
                    start_time, end_time, room, teacher_name, slot_type
             FROM routine_slots
             WHERE UPPER(program) = ? AND semester = ?
             ORDER BY program, semester, section, course_code, day_of_week, start_time`,
        ).bind(program, semester)
        : db.prepare(
            `SELECT id, program, semester, section, course_code, day_of_week,
                    start_time, end_time, room, teacher_name, slot_type
             FROM routine_slots
             ORDER BY program, semester, section, course_code, day_of_week, start_time`,
        ))
        .all<{
            id: string;
            program: string; semester: number; section: string | null;
            course_code: string; day_of_week: string; start_time: string;
            end_time: string; room: string; teacher_name: string; slot_type: string;
        }>();
    const neededCodes = [...new Set(slotRows.results.map((r) => r.course_code.trim().toUpperCase()))];
    const presetRows = program && semester
        ? (neededCodes.length
            ? await db.prepare(
                `SELECT code, name, credits, aliases FROM preset_courses
                 WHERE UPPER(code) IN (${neededCodes.map(() => '?').join(',')})`,
            ).bind(...neededCodes).all<{ code: string; name: string; credits: number; aliases: string | null }>()
            : { results: [] as Array<{ code: string; name: string; credits: number; aliases: string | null }> })
        : await db
            .prepare('SELECT code, name, credits, aliases FROM preset_courses')
            .all<{ code: string; name: string; credits: number; aliases: string | null }>();
    const presetInfo = new Map(presetRows.results.map((row) => [
        row.code.toUpperCase(),
        { name: row.name, credits: row.credits, aliases: parsePresetAliases(row.aliases) },
    ]));
    const templateRows = program && semester
        ? await db.prepare(
            'SELECT program, semester, courses_json FROM course_templates WHERE UPPER(program) = ? AND semester = ?',
        ).bind(program, semester).all<{ program: string; semester: number; courses_json: string }>()
        : await db
            .prepare('SELECT program, semester, courses_json FROM course_templates')
            .all<{ program: string; semester: number; courses_json: string }>();
    const courseInfo = new Map<string, { name: string; credits: number }>();
    for (const row of templateRows.results) {
        try {
            const courses = JSON.parse(row.courses_json) as Array<Record<string, unknown>>;
            for (const course of courses) {
                courseInfo.set(`${row.program.trim().toUpperCase()}:${row.semester}:${String(course.code).trim().toUpperCase()}`, {
                    name: String(course.name ?? course.title ?? course.code),
                    credits: Number(course.credits ?? 0),
                });
            }
        } catch {
            // Skip malformed template; slot codes still work as titles.
        }
    }

    const dayNames: Record<string, string> = {
        Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday',
        Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday',
    };
    const options = new Map<string, RoutineOption>();
    const sharedSlots: typeof slotRows.results = [];
    const addSlot = (option: RoutineOption, slot: (typeof slotRows.results)[number]) => {
        // Same class stored as section slot + shared slot: keep one copy.
        // Exact duplicate, or shorter slot contained in a longer same-start slot.
        const day = dayNames[normalizeShortDay(slot.day_of_week)] ?? slot.day_of_week;
        const duplicate = option.slots.some((s) => s.day === day && s.from === slot.start_time && s.to >= slot.end_time);
        if (duplicate) return;
        option.slots = option.slots.filter((s) => !(s.day === day && s.from === slot.start_time && s.to <= slot.end_time));
        option.slots.push({
            id: slot.id,
            day: dayNames[normalizeShortDay(slot.day_of_week)] ?? slot.day_of_week,
            from: slot.start_time,
            to: slot.end_time,
            type: slot.slot_type,
            room: slot.room ?? '',
        });
        option.weeklySlotCount = option.slots.length;
        if (slot.teacher_name && slot.slot_type.toLowerCase().includes('lab')) {
            if (!option.labInstructor) option.labInstructor = slot.teacher_name;
        } else if (!option.theoryInstructor && slot.teacher_name) {
            option.theoryInstructor = slot.teacher_name;
        }
    };
    const getOption = (slot: (typeof slotRows.results)[number], section: string | null) => {
        // Normalise once: POST uppercases the request code, so a raw
        // mixed-case DB code (csc241) never matched and Add/Edit/Drop
        // 404'd. Program likewise, it is compared to the uppercased
        // request program.
        const program = slot.program.trim().toUpperCase();
        const courseCode = slot.course_code.trim().toUpperCase();
        const sectionShort = formatSectionShort(program, slot.semester, section);
        const id = `legacy:${program}:${slot.semester}:${sectionShort}:${courseCode}`;
        let option = options.get(id);
        if (!option) {
            const preset = presetInfo.get(courseCode);
            // Fall back to the built-in catalogue: courses missing from
            // preset_courses/templates (e.g. MTH092) showed code as
            // title and 0 credits.
            const catalogue = CUI_BCS_COURSES.find(
                (course) => course.code.toUpperCase() === courseCode,
            );
            const rawInfo = preset
                ?? courseInfo.get(`${program}:${slot.semester}:${courseCode}`)
                ?? (catalogue
                    ? { name: catalogue.name, credits: catalogue.credits, aliases: catalogue.aliases ?? [] }
                    : undefined);
            // A template row can shadow the catalogue with junk
            // (name = code, 0 credits); repair those two fields.
            const info = rawInfo
                ? { ...rawInfo, ...repairCatalogueCourse({ code: courseCode, name: rawInfo.name, credits: rawInfo.credits }) }
                : undefined;
            option = {
                id,
                term: LEGACY_TERM,
                courseCode,
                courseTitle: info?.name ?? courseCode,
                creditHours: String(info?.credits ?? 0),
                sectionShort,
                program,
                semesterNo: slot.semester,
                theoryInstructor: '',
                labInstructor: '',
                weeklySlotCount: 0,
                aliases: (info && 'aliases' in info ? info.aliases : undefined) ?? [],
                slots: [],
            };
            options.set(id, option);
        }
        return option;
    };

    for (const slot of slotRows.results) {
        if (!slot.section) {
            sharedSlots.push(slot);
            continue;
        }
        addSlot(getOption(slot, slot.section), slot);
    }
    for (const slot of sharedSlots) {
        const matching = [...options.values()].filter(
            (option) =>
                option.program === slot.program.trim().toUpperCase()
                && option.semesterNo === slot.semester
                && option.courseCode === slot.course_code.trim().toUpperCase(),
        );
        if (matching.length) {
            for (const option of matching) addSlot(option, slot);
        } else {
            addSlot(getOption(slot, null), slot);
        }
    }
    return [...options.values()];
}

// Default options for a section: its own options, plus shared-only
// courses (no-section option, e.g. BCS-2) that have no option in this
// section — a course taught to the whole semester is a default for
// every section, not invisible until manually Added. Courses with a
// section option are not duplicated. For a single-section programme
// sectionShort is the no-section key itself, so nothing changes.
function defaultOptionsFor(
    options: RoutineOption[],
    program: string,
    semester: number,
    sectionShort: string,
): RoutineOption[] {
    const sharedShort = formatSectionShort(program, semester, null);
    const own = options.filter(
        (option) =>
            option.program === program
            && option.semesterNo === semester
            && option.sectionShort === sectionShort,
    );
    if (sectionShort === sharedShort) return own;
    const ownCodes = new Set(own.map((option) => option.courseCode));
    const sharedOnly = options.filter(
        (option) =>
            option.program === program
            && option.semesterNo === semester
            && option.sectionShort === sharedShort
            && !ownCodes.has(option.courseCode),
    );
    return [...own, ...sharedOnly];
}

function makeCourse(option: RoutineOption) {
    const credits = Number.parseFloat(option.creditHours);
    return {
        code: option.courseCode,
        name: option.courseTitle,
        credits: Number.isFinite(credits) ? credits : 0,
        has_lab: option.slots.some((slot) => slot.type.toLowerCase().includes('lab')),
    };
}

// Section choices per program, cached in KV: the profile picker
// felt slow because every program/semester tap re-ran the UNION
// queries below. Cache miss falls back to D1 and refills the cache;
// the key is deleted whenever sections change, TTL is only a
// safety net, and a term change invalidates by payload check.
async function getProgramSections(
    c: Context<AppContext>,
    term: string,
    program: string,
): Promise<ProgramSectionsCache> {
    const kv = c.env.PAPERS;
    if (kv) {
        try {
            const cached = parseProgramSectionsCache(
                await kv.get(sectionCacheKey(program), 'json'),
                term,
            );
            if (cached) return cached;
        } catch {
            // Cache unreadable; D1 below is the truth.
        }
    }
    const semesters = await getAvailableSemesters(c.env.gpa_db, term, program);
    const sections: ProgramSectionsCache['sections'] = {};
    for (const semester of semesters) {
        sections[String(semester)] = await getSectionChoices(c.env.gpa_db, term, program, semester);
    }
    const fresh: ProgramSectionsCache = { term, semesters, sections };
    if (kv) {
        const put = kv.put(sectionCacheKey(program), JSON.stringify(fresh), {
            expirationTtl: SECTION_CACHE_TTL_SECONDS,
        }).catch(() => undefined);
        try {
            c.executionCtx.waitUntil(put);
        } catch {
            void put;
        }
    }
    return fresh;
}

routineRoutes.get('/api/studenthub/availability', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const rawProgram = c.req.query('program');
    const parsedProgram = rawProgram ? dayCodeSchema.safeParse(rawProgram) : null;
    if (parsedProgram && !parsedProgram.success) {
        return c.json({ error: 'Choose a valid program.' }, 400);
    }
    const requestedProgram = parsedProgram?.success ? parsedProgram.data : '';

    const rawSemester = c.req.query('semester');
    const requestedSemester = rawSemester ? Number(rawSemester) : NaN;
    if (rawSemester && (!Number.isInteger(requestedSemester) || requestedSemester <= 0)) {
        return c.json({ error: 'Choose a valid semester.' }, 400);
    }

    const term = await resolveEffectiveTerm(c.env.gpa_db);
    const availablePrograms = await getAvailablePrograms(c.env, term);
    const programSections = requestedProgram
        ? await getProgramSections(c, term, requestedProgram)
        : null;
    const semesters = programSections?.semesters ?? [];
    const sectionChoices = programSections && Number.isInteger(requestedSemester) && requestedSemester > 0
        ? programSections.sections[String(requestedSemester)] ?? []
        : [];

    // Public catalogue data, identical for every student (unlike
    // /schedule below, which merges personal overrides).
    c.header('Cache-Control', 'public, max-age=300, s-maxage=300');
    return c.json({
        programs: availablePrograms,
        semesters,
        sectionChoices,
    });
});

// Full editor catalogue (issue #53): every program/semester option
// for the active term, same element shape as schedule.options.
// Schedule GET stays narrowed to the student's own slice for Home;
// the Add/Edit editor fetches this once when it first opens.
// D1 cost: one indexed term-prefix query per KV miss (5 min TTL;
// legacy term: the unfiltered slot scan loadLegacyOptions already
// did for Add), shared by all students — not per Home load, not
// per editor open. Term resolve is two tiny indexed reads.
routineRoutes.get('/api/studenthub/routine-options', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const term = await resolveEffectiveTerm(c.env.gpa_db);
    const cacheKey = `routine-options:v1:${term}`;
    try {
        const raw: unknown = await c.env.PAPERS?.get(cacheKey, 'json');
        const cached = (typeof raw === 'string' ? JSON.parse(raw) : raw) as
            { term?: unknown; options?: unknown } | null;
        if (
            cached && cached.term === term && Array.isArray(cached.options)
            && cached.options.every((option) => {
                const o = option as Partial<RoutineOption> | null;
                return Boolean(o) && typeof o!.id === 'string'
                    && typeof o!.courseCode === 'string'
                    && typeof o!.program === 'string'
                    && typeof o!.semesterNo === 'number'
                    && Array.isArray(o!.slots);
            })
        ) {
            c.header('Cache-Control', 'public, max-age=300, s-maxage=300');
            return c.json(cached);
        }
    } catch {
        // Cache unreadable; D1 below is the truth.
    }
    const options = term === LEGACY_TERM
        ? await loadLegacyOptions(c.env.gpa_db)
        : await loadRoutineOptions(c.env.gpa_db, term);
    const payload = { term, options };
    try {
        await c.env.PAPERS?.put(cacheKey, JSON.stringify(payload), { expirationTtl: 300 });
    } catch { /* next editor open refills */ }
    // Public catalogue data, identical for every student, like
    // availability above.
    c.header('Cache-Control', 'public, max-age=300, s-maxage=300');
    return c.json(payload);
});

routineRoutes.get('/api/studenthub/schedule', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsedProgram = dayCodeSchema.safeParse(c.req.query('program') ?? '');
    const program = parsedProgram.success ? parsedProgram.data : '';
    const semester = Number(c.req.query('semester'));
    const rawSection = c.req.query('section');
    const parsedSection = rawSection ? dayCodeSchema.safeParse(rawSection) : null;
    if (parsedSection && !parsedSection.success) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }
    const requestedSection = parsedSection?.success ? parsedSection.data : null;

    if (!program || !Number.isInteger(semester) || semester <= 0) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const term = await resolveEffectiveTerm(c.env.gpa_db);
    const availablePrograms = await getAvailablePrograms(c.env, term);
    if (availablePrograms.length && !availablePrograms.includes(program)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    // KV-cached semesters/sections (same cache availability
    // uses): the UNION + section queries otherwise ran on
    // every schedule load.
    const programSections = await getProgramSections(c, term, program);
    const availableSemesters = programSections.semesters;
    if (availableSemesters.length && !availableSemesters.includes(semester)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const sectionChoices = programSections.sections[String(semester)] ?? [];
    if (
        requestedSection &&
        sectionChoices.length &&
        !sectionChoices.some((choice) => choice.section_code === requestedSection)
    ) {
        return c.json({ error: 'That section is not available for this program and semester.' }, 400);
    }

    // No imported term (or empty): synthesise options from legacy slots
    // so the timetable editor (Add/Edit/Drop/Restore) fully works.
    // resolveEffectiveTerm makes the same call in POST/DELETE.
    const effectiveTerm = term;
    let options = effectiveTerm === LEGACY_TERM
        ? await loadLegacyOptions(c.env.gpa_db, program, semester)
        : await loadRoutineOptions(c.env.gpa_db, effectiveTerm, program, semester);

    const selectedChoice = requestedSection
        ? sectionChoices.find((choice) => choice.section_code === requestedSection)
        : sectionChoices.length === 1
            ? sectionChoices[0]
            : null;
    const needsSection = sectionChoices.length > 1 && !selectedChoice;
    const sectionShort = selectedChoice?.section_short ?? null;
    const defaults = sectionShort
        ? defaultOptionsFor(options, program, semester, sectionShort)
        : [];

    const userId = await getSessionUserId(c);
    const overrides = userId
        ? await c.env.gpa_db
            .prepare(
                `SELECT course_code, action, option_id
                 FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ?`,
            )
            // No section imported for this program/semester: overrides are
            // stored under the canonical no-section key (e.g. "BCS-2"),
            // same as POST writes. Binding '' here made them unreadable.
            .bind(userId, effectiveTerm, program, semester, sectionShort ?? formatSectionShort(program, semester, null))
            .all<{ course_code: string; action: 'added' | 'edited' | 'dropped'; option_id: string | null }>()
        : { results: [] };
    // Cross-program/semester Add/Edit (issue #53): the override
    // points outside the narrowed own-slice options above, so
    // without this the added course vanished from courses/slots/
    // Edit. Fetch just those option ids and merge; the Home
    // payload grows only by this user's own cross options, and
    // users without one pay no extra query.
    const knownOptionIds = new Set(options.map((option) => option.id));
    const missingOptionIds = [...new Set(
        overrides.results
            .map((override) => override.option_id)
            .filter((id): id is string => Boolean(id) && !knownOptionIds.has(id!)),
    )];
    if (missingOptionIds.length) {
        let crossOptions: RoutineOption[] = [];
        if (effectiveTerm === LEGACY_TERM) {
            // Legacy ids are legacy:PROG:SEM:SECTION:CODE; load
            // each distinct program/semester pair once (indexed
            // routine_slots slice) and keep only the wanted ids.
            const pairs = new Map<string, { program: string; semester: number }>();
            for (const id of missingOptionIds) {
                const parts = id.split(':');
                const semesterNo = Number(parts[2]);
                if (parts[0] !== 'legacy' || !parts[1] || !Number.isInteger(semesterNo)) continue;
                pairs.set(`${parts[1]}:${semesterNo}`, { program: parts[1], semester: semesterNo });
            }
            const wanted = new Set(missingOptionIds);
            for (const pair of pairs.values()) {
                const pairOptions = await loadLegacyOptions(c.env.gpa_db, pair.program, pair.semester);
                crossOptions.push(...pairOptions.filter((option) => wanted.has(option.id)));
            }
        } else {
            crossOptions = await loadRoutineOptionsByIds(c.env.gpa_db, effectiveTerm, missingOptionIds);
        }
        options = [...options, ...crossOptions];
    }
    const optionsById = new Map(options.map((option) => [option.id, option]));
    const overrideByCourse = new Map(overrides.results.map((override) => [override.course_code, override]));
    const groups: Array<{ option: RoutineOption; status: 'default' | 'added' | 'edited' | 'dropped' }> = [];
    const baseCourseCodes = new Set(defaults.map((option) => option.courseCode));

    for (const defaultOption of defaults) {
        const override = overrideByCourse.get(defaultOption.courseCode);
        if (!override || override.action === 'dropped') {
            groups.push({
                option: defaultOption,
                status: override?.action === 'dropped' ? 'dropped' : 'default',
            });
            continue;
        }
        const selectedOption = override.option_id ? optionsById.get(override.option_id) : null;
        groups.push({
            option: selectedOption ?? defaultOption,
            // Stale option_id: show the default option, but keep the
            // override status so Reset stays visible and the stale row
            // is reachable instead of silently orphaned.
            status: override.action,
        });
    }
    for (const override of overrides.results) {
        if (override.action === 'dropped' && !baseCourseCodes.has(override.course_code)) {
            const droppedOption = options.find(
                (option) =>
                    option.courseCode === override.course_code &&
                    option.sectionShort === sectionShort,
            );
            if (droppedOption) groups.push({ option: droppedOption, status: 'dropped' });
            continue;
        }
        if (override.action !== 'added' || baseCourseCodes.has(override.course_code) || !override.option_id) continue;
        const addedOption = optionsById.get(override.option_id);
        if (addedOption) groups.push({ option: addedOption, status: 'added' });
    }

    // No section chosen yet: no courses are "yours" yet. Returning every
    // option here made You/Visible list the whole catalogue. Dropped
    // courses are excluded too, matching slots.
    const visibleGroups = needsSection
        ? []
        : groups.filter((group) => group.status !== 'dropped').map((group) => group.option);
    const courses = new Map<string, ReturnType<typeof makeCourse>>();
    for (const option of visibleGroups) courses.set(option.courseCode, makeCourse(option));

    const slots = needsSection
        ? []
        : groups
            .filter((group) => group.status !== 'dropped')
            .flatMap(({ option }) =>
                option.slots.map((slot, index) => {
                    const shortDay = normalizeShortDay(slot.day);
                    const sectionCodeFromOption = option.sectionShort.slice(`${option.program}-${option.semesterNo}`.length) || null;
                    return {
                        id: slot.id ?? `${option.id}:${index}`,
                        section: sectionCodeFromOption,
                        section_short: option.sectionShort,
                        course_code: option.courseCode,
                        day_of_week: shortDay,
                        start_time: slot.from,
                        end_time: slot.to,
                        room: slot.room,
                        teacher_name: slot.type.toLowerCase().includes('lab')
                            ? option.labInstructor || option.theoryInstructor
                            : option.theoryInstructor,
                        slot_type: slot.type,
                        course: makeCourse(option),
                    };
                }),
            )
            .sort(
                (a, b) =>
                    compareShortDays(a.day_of_week, b.day_of_week) ||
                    a.start_time.localeCompare(b.start_time),
            );

    // Teacher email from the teachers table (Jim, 27 Dec 2026):
    // timetable name matched normalizing prefix/suffix/spelling;
    // ambiguous matches get no email rather than a guess.
    const slotTeacherNames = [...new Set(slots.map((slot) => slot.teacher_name).filter(Boolean))];
    if (slotTeacherNames.length) {
        // Fuzzy name matching needs the whole teachers table
        // (358 rows), so KV-cache it instead of scanning D1 on
        // every schedule load (29 Dec 2026 limit). Short TTL:
        // a teacher email edit shows within minutes.
        type TeacherRow = { id: number; name: string; email: string | null; office_room: string | null };
        let teacherList: TeacherRow[] | null = null;
        try {
            const cached = await c.env.PAPERS?.get('teachers:v1', 'json') as TeacherRow[] | null;
            if (Array.isArray(cached)) teacherList = cached;
        } catch { /* cache unreadable; D1 below is the truth */ }
        if (!teacherList) {
            const teacherRows = await c.env.gpa_db
                .prepare('SELECT id, name, email, office_room FROM teachers')
                .all<TeacherRow>()
                .catch(() => ({ results: [] as TeacherRow[] }));
            teacherList = teacherRows.results ?? [];
            if (teacherList.length) {
                try {
                    await c.env.PAPERS?.put('teachers:v1', JSON.stringify(teacherList), { expirationTtl: 300 });
                } catch { /* next load refills */ }
            }
        }
        const teacherRows = { results: teacherList };
        const byName = new Map<string, { email: string | null; office: string | null }>();
        for (const name of slotTeacherNames) {
            const matches = matchTeachers(name, teacherRows.results ?? []);
            byName.set(name, matches.length === 1
                ? { email: matches[0].email ?? null, office: matches[0].office_room ?? null }
                : { email: null, office: null });
        }
        for (const slot of slots as Array<Record<string, unknown>>) {
            const info = byName.get(String(slot.teacher_name ?? ''));
            slot.teacher_email = info?.email ?? null;
            slot.teacher_office = info?.office ?? null;
        }
        // Hybrid slots carry teacher_name "HYBRID" (Jim, 27 Dec 2026):
        // Teacher info still shows the teacher — the one teacher linked
        // to that course in the link table, only when exactly one.
        const hybridCodes = [...new Set(slots
            .filter((slot) => String(slot.teacher_name ?? '').trim().toUpperCase() === 'HYBRID')
            .map((slot) => String(slot.course_code).toUpperCase()))];
        if (hybridCodes.length) {
            const links = await c.env.gpa_db
                .prepare(`SELECT tc.course_code, t.name, t.email, t.office_room
                          FROM teacher_courses tc JOIN teachers t ON t.id = tc.teacher_id
                          WHERE UPPER(tc.course_code) IN (${hybridCodes.map(() => '?').join(',')})`)
                .bind(...hybridCodes)
                .all<{ course_code: string; name: string; email: string | null; office_room: string | null }>()
                .catch(() => ({ results: [] as Array<{ course_code: string; name: string; email: string | null; office_room: string | null }> }));
            const byCourse = new Map<string, typeof links.results>();
            for (const row of links.results ?? []) {
                const code = row.course_code.toUpperCase();
                byCourse.set(code, [...(byCourse.get(code) ?? []), row]);
            }
            for (const slot of slots as Array<Record<string, unknown>>) {
                if (String(slot.teacher_name ?? '').trim().toUpperCase() !== 'HYBRID') continue;
                const rows = byCourse.get(String(slot.course_code).toUpperCase()) ?? [];
                slot.hybrid_teacher = rows.length === 1
                    ? { name: rows[0].name, email: rows[0].email, office: rows[0].office_room }
                    : null;
            }
        }
    }

    // Makeup classes for this section, merged into the schedule so
    // Home/Timetable need no extra request. Server keeps a 1-day
    // grace window; the client filters by its local date, so past
    // makeup vanishes from student views but stays for the CR.
    let makeupClasses: unknown[] = [];
    if (!needsSection && selectedChoice) {
        await ensureCrTables(c.env.gpa_db);
        const canon = canonSection(selectedChoice.section_code, semester);
        const rows = await c.env.gpa_db
            .prepare(
                `SELECT m.*, p.name AS course_name
                 FROM makeup_classes m
                 LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(m.course_code)
                 WHERE UPPER(m.program) = ? AND m.semester = ?
                   AND m.date >= date('now', '-1 day')
                 ORDER BY m.date ASC, m.start_time ASC`,
            )
            .bind(program, semester)
            .all()
            .catch(() => ({ results: [] as any[] }));
        makeupClasses = (rows.results as any[])
            .filter((row) => canonSection(row.section, semester) === canon)
            .map((row) => ({
                id: String(row.id),
                program,
                semester,
                section: row.section ?? null,
                courseCode: String(row.course_code ?? '').toUpperCase(),
                courseName: row.course_name ?? row.course_code ?? '',
                date: String(row.date ?? ''),
                start: String(row.start_time ?? ''),
                end: String(row.end_time ?? ''),
                room: row.room ?? '',
                teacher: row.teacher ?? '',
                type: String(row.type ?? '').toLowerCase().includes('lab') ? 'Lab'
                    : String(row.type ?? '').toLowerCase().includes('hybrid') ? 'Hybrid' : 'Lecture',
                note: row.note ?? '',
            }));
    }

    // Class changes (cancelled / online / class off) for this
    // section, merged like makeup so Home/Calendar/offline cache
    // share them. All rows ride along, past included: a past
    // cancelled class stays greyed history on Calendar, and class
    // off only hides dates from its start forward. The client
    // applies them per date (shared/classExceptions).
    let classExceptions: unknown[] = [];
    if (!needsSection && selectedChoice) {
        await ensureCrTables(c.env.gpa_db);
        const canon = canonSection(selectedChoice.section_code, semester);
        const rows = await c.env.gpa_db
            .prepare(
                `SELECT * FROM class_exceptions
                 WHERE UPPER(program) = ? AND semester = ?
                 ORDER BY start_date ASC, start_time ASC`,
            )
            .bind(program, semester)
            .all()
            .catch(() => ({ results: [] as any[] }));
        classExceptions = (rows.results as any[])
            .filter((row) => canonSection(row.section, semester) === canon)
            .map((row) => ({
                id: String(row.id),
                program,
                semester,
                section: row.section ?? null,
                slotId: String(row.slot_id ?? ''),
                courseCode: String(row.course_code ?? '').toUpperCase(),
                day: String(row.day ?? '').slice(0, 3),
                start: String(row.start_time ?? ''),
                end: String(row.end_time ?? ''),
                type: String(row.type ?? ''),
                startDate: String(row.start_date ?? ''),
                endDate: row.end_date ?? null,
                permanent: Number(row.permanent ?? 0) === 1,
                note: row.note ?? '',
                link: row.link ?? '',
                groupId: row.group_id ?? '',
                scope: row.scope ?? 'single',
            }));
    }

    return c.json({
        term: effectiveTerm,
        courses: [...courses.values()],
        slots,
        makeupClasses,
        classExceptions,
        options,
        groups,
        sectionChoices,
        needsSection,
        // Any override row at all, including stale ones that produce
        // no group — Reset must stay reachable to clear them.
        hasOverrides: overrides.results.length > 0,
    });
});

const routineOverrideSchema = z.object({
    program: dayCodeSchema,
    semester: z.number().int().positive(),
    section: dayCodeSchema.nullable(),
    action: z.enum(['add', 'edit', 'drop', 'restore']),
    courseCode: z.string().trim().min(1).max(30).transform((value) => value.toUpperCase()),
    optionId: z.string().trim().min(1).optional(),
});

routineRoutes.post('/api/studenthub/routine-overrides', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsed = routineOverrideSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid routine change.' }, 400);

    const { program, semester, section, action, courseCode, optionId } = parsed.data;
    const term = await resolveEffectiveTerm(c.env.gpa_db);

    const availablePrograms = await getAvailablePrograms(c.env, term);
    if (availablePrograms.length && !availablePrograms.includes(program)) {
        return c.json({ error: 'Choose a valid program.' }, 400);
    }

    const availableSemesters = await getAvailableSemesters(c.env.gpa_db, term, program);
    if (availableSemesters.length && !availableSemesters.includes(semester)) {
        return c.json({ error: 'Choose a valid semester.' }, 400);
    }

    const sectionChoices = await getSectionChoices(c.env.gpa_db, term, program, semester);
    if (sectionChoices.length > 1 && !section) {
        return c.json({ error: 'Select your section before editing the timetable.' }, 400);
    }
    const selectedSection = section
        ? sectionChoices.find((choice) => choice.section_code === section)
        : sectionChoices[0];
    if (section && !selectedSection) {
        return c.json({ error: 'That section is not available for this program and semester.' }, 400);
    }

    let selectedOption: { id: string } | null = null;
    const sectionShort = selectedSection?.section_short ?? `${program}-${semester}`;
    if (action === 'restore') {
        // Per-course restore: delete just this course's override row,
        // back to the default routine for it.
        await c.env.gpa_db
            .prepare(
                `DELETE FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .run();
        return c.json({ ok: true, action: 'restored' });
    }
    if (action !== 'drop') {
        if (!optionId) return c.json({ error: 'Choose a course option.' }, 400);
        // Allow adding or editing options from any program or semester within the active term.
        selectedOption = term === LEGACY_TERM
            ? (await loadLegacyOptions(c.env.gpa_db)).find(
                (option) => option.id === optionId && option.courseCode === courseCode,
            ) ?? null
            : await c.env.gpa_db
                .prepare(
                    `SELECT id FROM routine_options
                     WHERE id = ? AND term = ? AND UPPER(course_code) = ?`,
                )
                .bind(optionId, term, courseCode)
                .first<{ id: string }>();
        if (!selectedOption) return c.json({ error: 'That course option is no longer available.' }, 404);
    }

    // Shared-only courses (no-section option) are defaults for every
    // section, same as GET — otherwise Drop/Edit of one is misread as
    // dropping/adding a non-default course.
    const hasDefaultOption = term === LEGACY_TERM
        ? defaultOptionsFor(await loadLegacyOptions(c.env.gpa_db, program, semester), program, semester, sectionShort)
            .find((option) => option.courseCode === courseCode) ?? null
        : await c.env.gpa_db
            .prepare(
                `SELECT id FROM routine_options
                 WHERE term = ? AND UPPER(program) = ? AND semester_no = ?
                   AND section_short IN (?, ?) AND UPPER(course_code) = ?`,
            )
            .bind(term, program, semester, sectionShort, formatSectionShort(program, semester, null), courseCode)
            .first();

    if (action === 'drop' && !hasDefaultOption) {
        // Not a default course: it only exists via an 'added' override
        // (possibly from another program/semester, which Add allows).
        // Dropping it means deleting that override row.
        const existingOverride = await c.env.gpa_db
            .prepare(
                `SELECT action FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .first<{ action: string }>();
        if (!existingOverride) {
            // Already dropped (e.g. retry after a failed refresh):
            // dropping is idempotent, report success.
            return c.json({ ok: true, action: 'dropped' });
        }
        await c.env.gpa_db
            .prepare(
                `DELETE FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .run();
        return c.json({ ok: true, action: 'dropped' });
    }

    const overrideAction = action === 'drop' ? 'dropped' : hasDefaultOption ? 'edited' : 'added';

    await c.env.gpa_db
        .prepare(
            `INSERT INTO user_routine_overrides
             (user_id, term, program, semester_no, section_short, course_code, action, option_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (user_id, term, program, semester_no, section_short, course_code)
             DO UPDATE SET action = excluded.action, option_id = excluded.option_id, updated_at = excluded.updated_at`,
        )
        .bind(
            c.get('user').id,
            term,
            program,
            semester,
            sectionShort,
            courseCode,
            overrideAction,
            selectedOption?.id ?? null,
            Date.now(),
        )
        .run();

    return c.json({ ok: true, action: overrideAction });
});

routineRoutes.delete('/api/studenthub/routine-overrides', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsedProgram = dayCodeSchema.safeParse(c.req.query('program') ?? '');
    const program = parsedProgram.success ? parsedProgram.data : '';
    const semester = Number(c.req.query('semester'));
    if (!program || !Number.isInteger(semester) || semester <= 0) {
        return c.json({ error: 'Choose a valid program and semester.' }, 400);
    }
    const term = await resolveEffectiveTerm(c.env.gpa_db);
    if (term) {
        // Reset only the current section's overrides, not every section's.
        const rawSection = c.req.query('section');
        const parsedSection = rawSection ? dayCodeSchema.safeParse(rawSection) : null;
        const section = parsedSection?.success ? parsedSection.data : null;
        const sectionChoices = await getSectionChoices(c.env.gpa_db, term, program, semester);
        if (sectionChoices.length > 1 && !section) {
            return c.json({ error: 'Select your section before resetting the timetable.' }, 400);
        }
        const selectedSection = section
            ? sectionChoices.find((choice) => choice.section_code === section)
            : sectionChoices[0];
        if (section && !selectedSection) {
            return c.json({ error: 'That section is not available for this program and semester.' }, 400);
        }
        const sectionShort = selectedSection?.section_short ?? formatSectionShort(program, semester, null);
        await c.env.gpa_db
            .prepare('DELETE FROM user_routine_overrides WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ?')
            .bind(c.get('user').id, term, program, semester, sectionShort)
            .run();
    }
    return c.json({ ok: true });
});
