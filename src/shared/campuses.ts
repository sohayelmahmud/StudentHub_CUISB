// Past-paper campuses (Jim, 29 Dec 2026): which campus a question
// paper came from. Order is Jim's list order. Short forms are what
// paper cards show — every card, ISB included. Default Islamabad:
// all papers uploaded before this existed are Islamabad.
// Tag colours (Jim approved the mock, 29 Dec 2026): one solid
// colour per campus for the paper-card tag pill, white text on
// top. ISB keeps the app navy — most papers are Islamabad.
export const CAMPUSES = [
    { name: 'Abbottabad', short: 'Atd', color: '#0f766e' },
    { name: 'Attock', short: 'Atk', color: '#b45309' },
    { name: 'Campus Not Identified', short: 'Unknown', color: '#64748b' },
    { name: 'Islamabad', short: 'ISB', color: '#16336d' },
    { name: 'Lahore', short: 'Lhr', color: '#15803d' },
    { name: 'Sahiwal', short: 'Swl', color: '#be123c' },
    { name: 'Wah', short: 'Wah', color: '#7c3aed' },
] as const;

export type CampusName = (typeof CAMPUSES)[number]['name'];

export const DEFAULT_CAMPUS: CampusName = 'Islamabad';

/** Short form for a stored campus name; unknown values (old cached
 *  rows, a renamed campus) fall back to ISB, the pre-campus default. */
export function campusShort(campus: string | null | undefined): string {
    return CAMPUSES.find((c) => c.name === campus)?.short ?? 'ISB';
}

/** Tag colour for a stored campus name; unknown values fall back
 *  to the Islamabad navy, matching campusShort. */
export function campusColor(campus: string | null | undefined): string {
    return CAMPUSES.find((c) => c.name === campus)?.color ?? '#16336d';
}

/** Accept a campus name or short form, any case ("Lahore", "lhr",
 *  "Unknown", "Campus Not Identified"). Null when it matches none,
 *  so callers can reject instead of silently defaulting. */
export function normalizeCampus(raw: unknown): CampusName | null {
    if (typeof raw !== 'string') return null;
    const wanted = raw.trim().toLowerCase();
    if (!wanted) return null;
    return CAMPUSES.find(
        (c) => c.name.toLowerCase() === wanted || c.short.toLowerCase() === wanted,
    )?.name ?? null;
}

/** Campus filter on the Papers page (Jim, 29 Dec 2026): All, or
 *  one campus — then course dropdowns show only its papers. */
export type CampusFilter = 'All' | CampusName;

export function paperMatchesCampus(
    campus: string | null | undefined,
    filter: CampusFilter,
): boolean {
    return filter === 'All' || (campus ?? DEFAULT_CAMPUS) === filter;
}

/** Stored filter values come back untrusted (old app versions,
 *  hand-edited storage): anything unknown means All. */
export function normalizeCampusFilter(raw: unknown): CampusFilter {
    return normalizeCampus(raw) ?? 'All';
}
