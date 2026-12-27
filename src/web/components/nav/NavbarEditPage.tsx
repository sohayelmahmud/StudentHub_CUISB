import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../shared';
import {
  NAV_SLOT_PAGES, NAV_SLOT_PAIR_KEY, resolveNavbarPreference,
  type MainNavTab, type NavbarPreference,
} from '@shared/navTabs';
import { destinationMeta, type NavDestination } from '@shared/secondaryNav';
import {
  loadNavbarPreference, saveNavbarPreference, syncNavbarPreference,
} from '@/lib/studentHubApi';

// Navbar edit page (Jim, 27 Dec 2026): mark/unmark slots,
// reorder by drag, choose each pair's default page. Changes
// save at once to the account preference (guest: this device).
// Unmarked slots leave the navbar; both their pages show in
// the Explore menu instead. At least one slot stays marked.
const SLOT_LABEL: Record<MainNavTab, string> = {
  Today: 'Home', Timetable: 'Calendar', Tasks: 'Tasks', Papers: 'Papers', Gpa: 'GPA',
};

export default function NavbarEditPage({ userId, onClose, reuseHistoryEntry = false }: {
  userId?: string | null;
  onClose: () => void;
  // Opened from the Explore menu: its history trap entry is
  // already on top, so reuse it instead of pushing another.
  reuseHistoryEntry?: boolean;
}) {
  const [pref, setPref] = useState<NavbarPreference>(() => loadNavbarPreference(userId));
  const dragRef = useRef<{ name: MainNavTab; startY: number } | null>(null);
  const [dragging, setDragging] = useState<MainNavTab | null>(null);
  const [dragDy, setDragDy] = useState(0);

  // Draft only until Save (Jim, 27 Dec 2026).
  const save = (next: NavbarPreference) => setPref(resolveNavbarPreference(next));
  const applyAndClose = () => {
    saveNavbarPreference(userId, pref);
    if (userId) void syncNavbarPreference(userId, pref).catch(() => {});
    // Pop the edit entry; the popstate handler closes the page,
    // landing back on Home with no dead entry left behind.
    window.history.back();
  };
  // Browser/phone back returns Home (underneath), never exits:
  // push one history entry for the edit page, pop closes it.
  useEffect(() => {
    if (!reuseHistoryEntry) window.history.pushState({ navbarEdit: true }, '');
    const onPop = () => onClose();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const toggleMarked = (tab: MainNavTab) => {
    const unmarked = pref.unmarked.includes(tab)
      ? pref.unmarked.filter((t) => t !== tab)
      : [...pref.unmarked, tab];
    if (unmarked.length >= pref.order.length) return; // keep one
    save({ ...pref, unmarked });
  };
  const onDragMove = (clientY: number) => {
    const drag = dragRef.current; if (!drag) return;
    const dy = clientY - drag.startY;
    setDragDy(Math.max(-76, Math.min(76, dy)));
    if (Math.abs(dy) < 68) return;
    const dir = dy > 0 ? 1 : -1;
    const i = pref.order.indexOf(drag.name); const j = i + dir;
    if (j < 0 || j >= pref.order.length) return;
    const order = [...pref.order]; [order[i], order[j]] = [order[j], order[i]];
    save({ ...pref, order });
    drag.startY = clientY; setDragDy(0);
  };

  return (
    <div className="navbar-edit-page fixed inset-0 z-[70] overflow-y-auto">
      <div className="mx-auto w-full max-w-md px-5 pb-32 pt-3">
        <header className="flex items-center gap-2">
          <button type="button" aria-label="Back" onClick={() => window.history.back()}
            className="flex h-9 w-9 items-center justify-center text-[#16336d]">
            <Icon name="chevron-left" className="h-5 w-5" />
          </button>
          <h1 className="flex-1 text-2xl font-bold text-[#172235]">Edit navbar</h1>
          <button type="button" onClick={applyAndClose}
            className="rounded-full bg-[#16336d] px-5 py-2 text-sm font-semibold text-white">
            Save
          </button>
        </header>
        <p className="mt-2 text-sm text-[#667085]">
          Mark the tabs to show, drag to reorder, and choose each pair's default page.
          Unmarked tabs appear in the Explore menu.
        </p>
        <div className="mt-4 space-y-2">
          {pref.order.map((tab) => {
            const marked = !pref.unmarked.includes(tab);
            const pairKey = NAV_SLOT_PAIR_KEY[tab];
            const pages = NAV_SLOT_PAGES[tab] as NavDestination[];
            const slotIcon = destinationMeta(
              pairKey ? pref.defaults[pairKey] : pages[0],
            ).icon as IconName;
            const onlyMarked = marked && pref.order.length - pref.unmarked.length <= 1;
            return (
              <div key={tab}
                style={(() => {
                  if (!dragging) return undefined;
                  if (dragging === tab) return { transform: `translateY(${dragDy}px) scale(1.02)`, zIndex: 10, position: 'relative' as const };
                  const di = pref.order.indexOf(dragging); const ni = pref.order.indexOf(tab);
                  if (dragDy > 30 && ni === di + 1) return { transform: 'translateY(-76px)' };
                  if (dragDy < -30 && ni === di - 1) return { transform: 'translateY(76px)' };
                  return undefined;
                })()}
                className={`rounded-2xl border border-[#e5e7eb] bg-white p-3 ${dragging === tab ? 'shadow-lg' : 'transition-transform duration-300 ease-out'} ${marked ? '' : 'opacity-55'}`}
              >
                <div className="flex items-center gap-3">
                  <button type="button" role="checkbox" aria-checked={marked}
                    aria-label={`Show ${SLOT_LABEL[tab]} in navbar`} disabled={onlyMarked}
                    onClick={() => toggleMarked(tab)}
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${marked ? 'border-[#16336d] bg-[#16336d] text-white' : 'border-[#c3cad6] text-transparent'}`}
                    style={{ minHeight: 24, minWidth: 24 }}>
                    <Icon name="check" className="h-4 w-4" strokeWidth={3} />
                  </button>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#eef2fa] text-[#16336d]">
                    <Icon name={slotIcon} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold text-[#172235]">
                    {SLOT_LABEL[tab]}
                  </span>
                  <span role="button" aria-label={`Drag to reorder ${SLOT_LABEL[tab]}`}
                    className={`flex h-10 w-8 shrink-0 touch-none items-center justify-center text-[#98a2b3] ${dragging === tab ? 'text-[#16336d]' : ''}`}
                    onPointerDown={(e) => { e.preventDefault(); dragRef.current = { name: tab, startY: e.clientY }; setDragging(tab); (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
                    onPointerMove={(e) => onDragMove(e.clientY)}
                    onPointerUp={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}
                    onPointerCancel={() => { dragRef.current = null; setDragging(null); setDragDy(0); }}>
                    <Icon name="grip" className="h-5 w-5" />
                  </span>
                </div>
                {pairKey && (
                  <div className="mt-2.5 flex items-center gap-2 pl-9">
                    <span className="text-xs font-medium text-[#667085]">Default</span>
                    <span className="flex rounded-full bg-[#e8edf7] p-0.5">
                      {pages.map((page) => {
                        const on = pref.defaults[pairKey] === page;
                        return (
                          <button key={page} type="button" aria-pressed={on}
                            onClick={() => save({ ...pref, defaults: { ...pref.defaults, [pairKey]: page } })}
                            className={`rounded-full px-3 py-1 text-xs font-bold transition ${on ? 'bg-white text-[#16336d] shadow-sm' : 'text-[#667085]'}`}
                            style={{ minHeight: 0 }}>
                            {destinationMeta(page).label}
                          </button>
                        );
                      })}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-[#667085]">
          The round button beside the navbar always shows the other page of the pair.
        </p>
      </div>
    </div>
  );
}
