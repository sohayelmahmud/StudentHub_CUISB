// Round toggle button right of the floating pill (Jim, 20 Dec
// 2026). Its icon shows the destination, never a generic toggle:
// pair pages show the opposite page. Pair defaults are the
// student's choice again (Jim, 27 Dec 2026 navbar edit); the
// default page is the pair base, the other sits above it.
// Unbuilt pages are coming-soon toasts, never dead taps.
import { DEFAULT_NAV_DEFAULTS, type NavDefaults } from './navTabs.ts';
export type NavDestination =
  | 'home' | 'feed' | 'timer' | 'calendar' | 'tasks' | 'plans'
  | 'papers' | 'notes' | 'gpa' | 'target' | 'attendance' | 'you' | 'settings';

export type SecondaryAction =
  | { kind: 'coming-soon'; message: string }
  | { kind: 'tab'; tab: string };

export interface SecondaryNav {
  destination: NavDestination;
  icon: string;
  label: string;
  action: SecondaryAction;
}

const META: Record<NavDestination, { icon: string; label: string; action: SecondaryAction }> = {
  home: { icon: 'home', label: 'Home', action: { kind: 'tab', tab: 'Today' } },
  feed: { icon: 'feed', label: 'Feed', action: { kind: 'tab', tab: 'Feed' } },
  timer: { icon: 'clock', label: 'Timer', action: { kind: 'coming-soon', message: 'Timer — coming soon' } },
  calendar: { icon: 'calendar', label: 'Calendar', action: { kind: 'tab', tab: 'Timetable' } },
  tasks: { icon: 'check', label: 'Tasks', action: { kind: 'tab', tab: 'Tasks' } },
  plans: { icon: 'plan', label: 'Plans', action: { kind: 'tab', tab: 'Plans' } },
  papers: { icon: 'book', label: 'Papers', action: { kind: 'tab', tab: 'Papers' } },
  notes: { icon: 'note', label: 'Notes', action: { kind: 'tab', tab: 'Notes' } },
  gpa: { icon: 'exam', label: 'GPA', action: { kind: 'tab', tab: 'Gpa' } },
  target: { icon: 'target', label: 'Target GPA', action: { kind: 'tab', tab: 'Target' } },
  attendance: { icon: 'attendance', label: 'Attendance', action: { kind: 'tab', tab: 'Attendance' } },
  you: { icon: 'user', label: 'You', action: { kind: 'tab', tab: 'You' } },
  settings: { icon: 'settings', label: 'Settings', action: { kind: 'tab', tab: 'You' } },
};

export function destinationMeta(destination: NavDestination): SecondaryNav {
  return { destination, ...META[destination] };
}

const SLOT_PAIRS: Record<string, [NavDestination, NavDestination]> = {
  Today: ['home', 'feed'],
  Feed: ['home', 'feed'],
  Tasks: ['tasks', 'plans'],
  Papers: ['papers', 'notes'],
  Notes: ['papers', 'notes'],
  Gpa: ['gpa', 'target'],
};

/**
 * Main slot destination: the pair slot shows the page the student
 * is currently on, and the toggle circle shows the other page —
 * tapping the circle swaps both (Jim, 20 Dec 2026). Away from the
 * pair, the slot shows its fixed default (Home / Tasks / Papers /
 * GPA; Jim, 22 Dec 2026 — no chosen defaults).
 */
export function slotDestination(
  tab: string,
  current?: NavDestination | null,
  defaults: NavDefaults = DEFAULT_NAV_DEFAULTS,
): NavDestination {
  const pair = SLOT_PAIRS[tab];
  if (pair && current && pair.includes(current)) return current;
  switch (tab) {
    case 'Today': return defaults.home;
    case 'Tasks': return defaults.tasks;
    case 'Papers': return defaults.papers;
    case 'Notes': return 'notes';
    case 'Feed': return 'feed';
    case 'Timetable': return 'calendar';
    case 'Gpa': return defaults.gpa;
    default: return 'you';
  }
}

/** The two pages of a pair and which one is the chosen default. */
const PAIRS: Array<{ key: keyof NavDefaults; pages: [NavDestination, NavDestination] }> = [
  { key: 'home', pages: ['home', 'feed'] },
  { key: 'tasks', pages: ['tasks', 'plans'] },
  { key: 'papers', pages: ['papers', 'notes'] },
  { key: 'gpa', pages: ['gpa', 'target'] },
];
export function pairOf(destination: NavDestination) {
  return PAIRS.find((pair) => pair.pages.includes(destination)) ?? null;
}
export function pairDefaultOf(destination: NavDestination, defaults: NavDefaults): NavDestination | null {
  const pair = pairOf(destination);
  return pair ? defaults[pair.key] : null;
}

export function secondaryForDestination(
  current: NavDestination,
  defaults: NavDefaults = DEFAULT_NAV_DEFAULTS,
): SecondaryNav {
  const pair = pairOf(current);
  if (pair) return destinationMeta(pair.pages.find((page) => page !== current)!);
  switch (current) {
    case 'timer': return destinationMeta(defaults.home);
    // Attendance is outside the cycle; from there the circle
    // returns to the GPA pair default.
    case 'attendance': return destinationMeta(defaults.gpa);
    // Unpaired pages: Calendar toggles to Timer, Settings/You
    // return to Home (the fixed Home default).
    case 'calendar': return destinationMeta('timer');
    case 'settings': return destinationMeta('you');
    case 'you': return destinationMeta('settings');
    default: return destinationMeta(defaults.home);
  }
}

/**
 * Pair pages hold two fixed history levels (Jim, 20 Dec 2026):
 * GPA is level 3, Target GPA level 4 above the page he came
 * from; Tasks is the base navbar level, Plans one above it.
 * Toggling up pushes the upper page, toggling down pops back
 * to the base entry already below — so however many times he
 * toggles, back from Target lands on GPA, then on the page
 * before GPA (never walks every toggle, never skips GPA).
 * The upper entry carries pairLevel: 1 in history state; an
 * upper page reached directly (no base below) toggles down by
 * replacing itself with the base. Normal navbar taps and
 * unpaired toggles (Attendance -> GPA)
 * keep their usual history behaviour.
 */
export type PairToggleMode = 'push' | 'pop' | 'replace' | 'normal';

export function pairToggleMode(
  current: NavDestination,
  destination: NavDestination,
  currentPairLevel?: unknown,
  defaults: NavDefaults = DEFAULT_NAV_DEFAULTS,
): PairToggleMode {
  const pair = pairOf(current);
  if (!pair || !pair.pages.includes(destination) || destination === current) return 'normal';
  // Default -> other pushes above; other -> default pops/replaces.
  if (current === defaults[pair.key]) return 'push';
  return currentPairLevel === 1 ? 'pop' : 'replace';
}

/** History-state level for a pair destination entry. */
export function pairLevelFor(
  destination: NavDestination,
  defaults: NavDefaults = DEFAULT_NAV_DEFAULTS,
): 0 | 1 | null {
  const pair = pairOf(destination);
  if (!pair) return null;
  return destination === defaults[pair.key] ? 0 : 1;
}

export function destinationForTab(tab: string | null): NavDestination {
  switch (tab) {
    case 'Timetable': return 'calendar';
    case 'Tasks': return 'tasks';
    case 'Plans': return 'plans';
    case 'Papers': return 'papers';
    case 'Notes': return 'notes';
    case 'Feed': return 'feed';
    case 'Gpa': return 'gpa';
    case 'Target': return 'target';
    case 'Attendance': return 'attendance';
    case 'You': return 'you';
    default: return 'home';
  }
}

/**
 * Toggle-circle animation direction (Jim, 22 Dec 2026): default
 * page -> toggle page spreads out from the toggle button; toggle
 * page -> default page shrinks in reverse back to the button.
 * Only pair swaps reverse; unpaired toggles (Attendance -> GPA,
 * Calendar/Settings -> Home pair) keep spreading out.
 */
export function toggleSpreadDirection(
  current: NavDestination,
  destination: NavDestination,
  defaults: NavDefaults = DEFAULT_NAV_DEFAULTS,
): 'out' | 'in' {
  const pair = pairOf(current);
  if (!pair || !pair.pages.includes(destination)) return 'out';
  return destination === defaults[pair.key] ? 'in' : 'out';
}
