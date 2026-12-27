// Navbar slots (Jim, 27 Dec 2026: edit is back). Five pair
// slots; each can be marked/unmarked, reordered, and pair slots
// pick their default page. Unmarked pairs show both pages in
// the Explore menu instead. Saved in the existing
// user_preferences prefs_json column under `navbar`.
export const FIXED_NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa'] as const;
export type MainNavTab = (typeof FIXED_NAV_TABS)[number];

export type NavPairKey = 'home' | 'tasks' | 'papers' | 'gpa';
export interface NavDefaults {
  home: 'home' | 'feed';
  tasks: 'tasks' | 'plans';
  papers: 'papers' | 'notes';
  gpa: 'gpa' | 'target';
}
export const DEFAULT_NAV_DEFAULTS: NavDefaults = {
  home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'gpa',
};

/** Pair pages per slot, fixed order; Calendar is single. */
export const NAV_SLOT_PAGES: Record<MainNavTab, readonly string[]> = {
  Today: ['home', 'feed'],
  Timetable: ['calendar'],
  Tasks: ['tasks', 'plans'],
  Papers: ['papers', 'notes'],
  Gpa: ['gpa', 'target'],
};
export const NAV_SLOT_PAIR_KEY: Partial<Record<MainNavTab, NavPairKey>> = {
  Today: 'home', Tasks: 'tasks', Papers: 'papers', Gpa: 'gpa',
};

export interface NavbarPreference {
  /** All five slots in chosen order (marked or not). */
  order: MainNavTab[];
  /** Slots hidden from the navbar; their pages go to Explore. */
  unmarked: MainNavTab[];
  defaults: NavDefaults;
}
export const DEFAULT_NAVBAR_PREFERENCE: NavbarPreference = {
  order: [...FIXED_NAV_TABS], unmarked: [], defaults: { ...DEFAULT_NAV_DEFAULTS },
};

const isSlot = (v: unknown): v is MainNavTab =>
  typeof v === 'string' && (FIXED_NAV_TABS as readonly string[]).includes(v);

export function validateNavDefaults(value: unknown): NavDefaults | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: NavDefaults = { ...DEFAULT_NAV_DEFAULTS };
  const allowed: Record<NavPairKey, string[]> = {
    home: ['home', 'feed'], tasks: ['tasks', 'plans'],
    papers: ['papers', 'notes'], gpa: ['gpa', 'target'],
  };
  for (const key of Object.keys(allowed) as NavPairKey[]) {
    if (key in input) {
      if (!allowed[key].includes(input[key] as string)) return null;
      (out as unknown as Record<string, string>)[key] = input[key] as string;
    }
  }
  return out;
}

export function validateNavbarPreference(value: unknown): NavbarPreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const orderIn = input.order ?? [...FIXED_NAV_TABS];
  const unmarkedIn = input.unmarked ?? [];
  if (!Array.isArray(orderIn) || !orderIn.every(isSlot)) return null;
  if (!Array.isArray(unmarkedIn) || !unmarkedIn.every(isSlot)) return null;
  const order = [...new Set(orderIn)] as MainNavTab[];
  for (const tab of FIXED_NAV_TABS) if (!order.includes(tab)) order.push(tab);
  let unmarked = [...new Set(unmarkedIn)] as MainNavTab[];
  // At least one slot stays in the navbar.
  if (unmarked.length >= FIXED_NAV_TABS.length) unmarked = unmarked.slice(0, FIXED_NAV_TABS.length - 1);
  const defaults = input.defaults === undefined
    ? { ...DEFAULT_NAV_DEFAULTS } : validateNavDefaults(input.defaults);
  if (!defaults) return null;
  return { order, unmarked, defaults };
}

export function resolveNavbarPreference(value?: NavbarPreference | null): NavbarPreference {
  return validateNavbarPreference(value) ?? {
    order: [...FIXED_NAV_TABS], unmarked: [], defaults: { ...DEFAULT_NAV_DEFAULTS },
  };
}

/** Marked slots in navbar order. */
export function markedNavTabs(pref: NavbarPreference): MainNavTab[] {
  return pref.order.filter((tab) => !pref.unmarked.includes(tab));
}

/** Pages of unmarked slots, in slot order, for Explore. */
export function unmarkedNavPages(pref: NavbarPreference): string[] {
  return pref.order
    .filter((tab) => pref.unmarked.includes(tab))
    .flatMap((tab) => [...NAV_SLOT_PAGES[tab]]);
}
