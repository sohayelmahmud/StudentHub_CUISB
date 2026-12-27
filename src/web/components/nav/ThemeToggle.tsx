import { useEffect, useState } from 'react';
import { Icon } from '../shared';
import { loadMode, spreadMode, THEME_CHANGE_EVENT, type AppMode } from '@/lib/theme';

// Home header theme toggle, left of profile (Jim, 28 Dec 2026).
// Same circular spread as the old Explore-menu Dark mode row.
export default function ThemeToggle() {
  const [mode, setMode] = useState<AppMode>(loadMode);
  useEffect(() => {
    const refresh = () => setMode(loadMode());
    window.addEventListener(THEME_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, refresh);
  }, []);
  const next = mode === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      aria-label={mode === 'dark' ? 'Light mode' : 'Dark mode'}
      title={mode === 'dark' ? 'Light mode' : 'Dark mode'}
      onClick={(event) => {
        spreadMode(next, { x: event.clientX, y: event.clientY });
        setMode(next);
      }}
      className="flex h-9 w-9 items-center justify-center justify-self-end text-[#16336d] transition-transform duration-300 active:scale-90"
    >
      <Icon name={mode === 'dark' ? 'sun' : 'moon'} className="h-[20px] w-[20px]" />
    </button>
  );
}
