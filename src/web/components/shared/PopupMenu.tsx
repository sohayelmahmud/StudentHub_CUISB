import { useEffect, type ReactNode } from 'react';

// Shared popup menu (Jim, 27 Dec 2026): one style everywhere
// (.picker-overlay in index.css — solid, never glass), and the
// same behaviour everywhere: outside click or Escape closes.
export default function PopupMenu({ onClose, className = '', children }: {
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <button type="button" aria-label="Close menu" onClick={onClose}
        className="fixed inset-0 z-[19] cursor-default" style={{ minHeight: 0, minWidth: 0 }} />
      <span className={`picker-overlay absolute right-0 top-9 z-20 block w-36 overflow-hidden rounded-2xl border border-[#e7e8e3] shadow-xl ${className}`}>
        {children}
      </span>
    </>
  );
}
