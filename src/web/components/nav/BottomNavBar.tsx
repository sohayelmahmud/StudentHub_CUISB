import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '../shared';
import { circularSpread } from '@/lib/theme';
import type { StudentHubTab } from '@/types/studentHub';
import { markedNavTabs, type NavbarPreference } from '@shared/navTabs';
import {
  fetchPreferences, hasPendingPreferenceSync, loadNavbarPreference,
  saveNavbarPreference, syncNavbarPreference, NAVBAR_CHANGE_EVENT,
} from '@/lib/studentHubApi';
import {
  destinationForTab,
  destinationMeta,
  secondaryForDestination,
  slotDestination,
  pairToggleMode,
  toggleSpreadDirection,
  type PairToggleMode,
  type NavDestination,
} from '@shared/secondaryNav';

// Floating pill + separate round toggle button (Jim, 20 Dec 2026).
// Navbar edit is back (Jim, 27 Dec 2026): marked slots in the
// chosen order, pair slot shows the current page of its pair
// (its chosen default when away) and the circle shows the
// opposite destination — tapping it swaps both.
export default function BottomNavBar({
  activeTab,
  onTabSelect,
  userId,
}: {
  activeTab: StudentHubTab | null;
  onTabSelect: (tab: StudentHubTab, pairMode?: PairToggleMode) => void;
  userId?: string | null;
}) {
  const [navbarPref, setNavbarPref] = useState<NavbarPreference>(() => loadNavbarPreference(userId));
  useEffect(() => {
    setNavbarPref(loadNavbarPreference(userId));
    const refresh = () => setNavbarPref(loadNavbarPreference(userId));
    window.addEventListener(NAVBAR_CHANGE_EVENT, refresh);
    if (userId) {
      if (hasPendingPreferenceSync(userId, 'navbar')) {
        void syncNavbarPreference(userId, loadNavbarPreference(userId)).catch(() => {});
      } else {
        void fetchPreferences(userId).then((prefs) => {
          if (!prefs?.navbar) return;
          saveNavbarPreference(userId, prefs.navbar);
        }).catch(() => {});
      }
    }
    return () => window.removeEventListener(NAVBAR_CHANGE_EVENT, refresh);
  }, [userId]);
  const location = useLocation();
  const navigate = useNavigate();
  // Feed: scroll down hides the navbar, scroll up brings
  // it back (Jim, 27 Dec 2026). Only on the feed itself.
  const [navHidden, setNavHidden] = useState(false);
  const lastScrollY = useRef(0);
  const onNotesFeed = new URLSearchParams(location.search).get('tab') === 'feed';
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('studenthub-nav-hidden', { detail: navHidden }));
  }, [navHidden]);
  useEffect(() => {
    if (!onNotesFeed) { setNavHidden(false); return; }
    lastScrollY.current = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y > lastScrollY.current + 8 && y > 120) setNavHidden(true);
      else if (y < lastScrollY.current - 8) setNavHidden(false);
      lastScrollY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [onNotesFeed]);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const showToast = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 1800);
  };

  // Every page is a tab now (GPA/Target/Attendance included,
  // Jim 22 Dec 2026), so the active tab alone names the page.
  const current: NavDestination = destinationForTab(activeTab);
  const secondary = secondaryForDestination(current, navbarPref.defaults);
  const order = markedNavTabs(navbarPref);

  // Selected-tab slider (Jim, 20 Dec 2026): the capsule from the
  // first floating-pill commit, re-added on its own — it slides
  // between slots instead of jumping. Pages with no slot (GPA,
  // Target, Settings…) fade it out in place.
  const selectedIndex = order.findIndex(
    (tab) => slotDestination(tab, current, navbarPref.defaults) === current,
  );
  const [sliderIndex, setSliderIndex] = useState(selectedIndex < 0 ? 0 : selectedIndex);
  useEffect(() => {
    if (selectedIndex >= 0) setSliderIndex(selectedIndex);
  }, [selectedIndex]);

  // Pair pages hold two fixed history levels (Jim, 20 Dec
  // 2026): GPA base, Target above it; Tasks base, Plans above
  // it. Toggle up pushes the upper page, toggle down pops to
  // the base entry below, so back from Target -> GPA -> the
  // page before GPA however many times he toggled.
  const routeState = location.state && typeof location.state === 'object'
    ? location.state as Record<string, unknown>
    : {};
  const go = (destination: NavDestination, viaToggle = false) => {
    if (destination === 'settings') { navigate('/?tab=you', { state: { activeTab: 'You', studentHubYouPage: 'settings', seeded: true } }); return; }
    const { action } = destinationMeta(destination);
    if (action.kind === 'coming-soon') { showToast(action.message); return; }
    const pairMode = viaToggle
      ? pairToggleMode(current, destination, routeState.pairLevel, navbarPref.defaults)
      : 'normal';
    if (pairMode === 'pop') {
      // From inside a plan, Tasks is two entries down
      // (plan -> All plans -> Tasks).
      const notesCourseOpen = current === 'notes'
        && new URLSearchParams(location.search).has('course');
      // Notes depth is capped feed -> courses -> course (Jim,
      // 27 Dec 2026): toggle to Papers pops straight there,
      // never reversing through feed/courses entries.
      const notesDepth = current === 'notes'
        ? (typeof routeState.notesDepth === 'number' ? routeState.notesDepth
          : notesCourseOpen ? 2
          : 1)
        : 0;
      navigate(typeof routeState.planDetail === 'string' ? -2
        : notesDepth > 0 ? -notesDepth : -1);
      return;
    }
    onTabSelect(action.tab as StudentHubTab, pairMode === 'normal' ? undefined : pairMode);
  };

  // Toggle circle page change spreads circularly from the button,
  // same transition as the dark toggle (Jim, 20 Dec 2026):
  // default -> toggle page spreads out, toggle -> default page
  // shrinks in reverse to the button (Jim, 22 Dec 2026).
  // Coming-soon toasts stay instant; flushSync makes the new page
  // render inside the view transition snapshot.
  const goSecondary = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (secondary.action.kind === 'coming-soon') { go(secondary.destination); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    circularSpread(
      () => flushSync(() => go(secondary.destination, true)),
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      toggleSpreadDirection(current, secondary.destination, navbarPref.defaults),
    );
  };

  return (
    <>
      {toast && (
        <p role="status" className="fixed bottom-28 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#172235] px-4 py-2 text-center text-xs font-semibold text-white shadow-lg">
          {toast}
        </p>
      )}
      <nav
        aria-label="Main navigation"
        // Width follows the marked slot count (Jim, 27 Dec 2026):
        // ~60px per slot + 58px toggle + gap, so unmarking even
        // one slot visibly shrinks the bar on a phone instead of
        // staying pinned at the full-width cap.
        style={{ width: `min(calc(100% - 24px), ${order.length * 60 + 68}px)` }}
        className={`fixed bottom-[calc(env(safe-area-inset-bottom)+12px)] left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 transition-[transform,width] duration-300 ${navHidden ? 'translate-y-[calc(100%+24px)]' : ''}`}
      >
        <div className="app-bottom-nav relative flex min-w-0 flex-1 items-center justify-around rounded-full border border-[#e7e8e3] bg-[#f7f8f6]/95 px-1.5 py-1.5 shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md">
          <span
            aria-hidden
            className="nav-slider pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 rounded-full"
            style={{
              width: `calc((100% - 12px) / ${Math.max(1, order.length)})`,
              transform: `translateX(${sliderIndex * 100}%)`,
              opacity: selectedIndex >= 0 ? 1 : 0,
            }}
          />
          {order.map((tab) => {
            const destination = slotDestination(tab, current, navbarPref.defaults);
            const meta = destinationMeta(destination);
            const selected = current === destination;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => go(destination)}
                aria-current={selected ? 'page' : undefined}
                aria-label={meta.label}
                className={`relative z-10 flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-full px-0.5 py-1.5 text-[9px] min-[380px]:text-[10px] leading-none transition-colors duration-300 ${
                  selected ? 'font-extrabold text-[#16336d]' : 'font-medium text-[#667085] hover:text-[#344054]'
                }`}
              >
                <Icon name={meta.icon as IconName} className="h-[19px] w-[19px]" strokeWidth={meta.icon === 'check' ? (selected ? 3.2 : 3) : selected ? 2.4 : 1.9} />
                <span className="whitespace-nowrap">{meta.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={goSecondary}
          aria-label={`Switch to ${secondary.label}`}
          title={secondary.label}
          className="app-bottom-nav relative flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border border-[#e7e8e3] bg-[#f7f8f6]/95 text-[#667085] shadow-[0_8px_30px_rgba(31,41,55,0.16)] backdrop-blur-md transition-transform active:scale-95"
        >
          {/* Curved round title removed (Jim, 20 Dec 2026: looks
              odd) — icon centred, destination kept in aria-label
              + title above. */}
          <Icon name={secondary.icon as IconName} className="h-[23px] w-[23px]" strokeWidth={secondary.icon === 'check' ? 3 : 2} />
        </button>
      </nav>
    </>
  );
}
