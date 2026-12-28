import type { Env } from '../types';

// Known program codes, KV-cached (29 Dec 2026 D1 limit): the
// UNION over routine_sections/options/course_templates/
// routine_slots full-scanned ~1k rows on every schedule and
// availability load, for a list that changes a few times a
// semester. TTL is short enough that a newly added program
// appears within the hour; D1 stays the truth on a miss.
export async function getKnownPrograms(env: Env, term: string | null): Promise<string[]> {
    const cacheKey = `programs:v1:${term ?? 'all'}`;
    try {
        const cached = await env.PAPERS?.get(cacheKey, 'json') as string[] | null;
        if (Array.isArray(cached) && cached.length) return cached;
    } catch { /* cache unreadable; D1 below is the truth */ }
    const rows = term
        ? await env.gpa_db.prepare(
            `SELECT DISTINCT program FROM (
                SELECT program FROM routine_sections WHERE term = ?
                UNION SELECT program FROM routine_options WHERE term = ?
                UNION SELECT program FROM course_templates
                UNION SELECT program FROM routine_slots
             ) WHERE program IS NOT NULL AND TRIM(program) != ''`,
        ).bind(term, term).all<{ program: string }>()
        : await env.gpa_db.prepare(
            `SELECT DISTINCT program FROM (
                SELECT program FROM routine_sections
                UNION SELECT program FROM routine_options
                UNION SELECT program FROM course_templates
                UNION SELECT program FROM routine_slots
             ) WHERE program IS NOT NULL AND TRIM(program) != ''`,
        ).all<{ program: string }>();
    const programs = new Set(rows.results.map((r) => r.program.trim().toUpperCase()).filter(Boolean));
    try {
        const registry = await env.gpa_db.prepare('SELECT code FROM programs').all<{ code: string }>();
        for (const row of registry.results) {
            const code = row.code.trim().toUpperCase();
            if (code) programs.add(code);
        }
    } catch { /* registry may not exist yet */ }
    const sorted = [...programs].sort();
    if (sorted.length) {
        try {
            await env.PAPERS?.put(cacheKey, JSON.stringify(sorted), { expirationTtl: 3600 });
        } catch { /* next load refills */ }
    }
    return sorted;
}
