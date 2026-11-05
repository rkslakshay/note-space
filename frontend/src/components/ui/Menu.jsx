import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';

// The floating panel shared by dropdown and context menus. Portaled with fixed positioning so it can
// never be clipped; flips above its anchor and clamps to the viewport. Closes on outside press, scroll,
// resize, Escape and Tab; supports Arrow/Home/End navigation.
function MenuPanel({ anchor, align = 'left', className = 'w-56', ignore, onClose, children }) {
  const panel = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const el = panel.current;
    const { width, height } = el.getBoundingClientRect();
    const gap = 6;
    const room = window.innerHeight - anchor.bottom - gap - 8;
    const up = height > room && anchor.top - gap - 8 > room;
    const maxHeight = (up ? anchor.top - gap - 8 : room);
    const top = up ? Math.max(8, anchor.top - gap - Math.min(height, maxHeight)) : anchor.bottom + gap;
    const preferred = align === 'right' ? anchor.right - width : anchor.left;
    const left = Math.max(8, Math.min(preferred, window.innerWidth - width - 8));
    setPos({ top, left, maxHeight });
  }, [anchor, align]);

  // Move focus in once positioned (a visibility:hidden element can't take focus).
  const positioned = !!pos;
  useLayoutEffect(() => {
    if (positioned) (panel.current.querySelector('input') || panel.current.querySelector('[role^="menuitem"]'))?.focus();
  }, [positioned]);

  useEffect(() => {
    const onDown = (e) => {
      if (panel.current?.contains(e.target) || ignore?.contains(e.target)) return;
      onClose(false);
    };
    const onScroll = (e) => { if (!panel.current?.contains(e.target)) onClose(false); };
    const onResize = () => onClose(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose, ignore]);

  const onKeyDown = (e) => {
    const items = [...panel.current.querySelectorAll('[role^="menuitem"]:not([disabled])')];
    const i = items.indexOf(document.activeElement);
    const move = (to) => { e.preventDefault(); items[(to + items.length) % items.length]?.focus(); };
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(true); }
    else if (e.key === 'Tab') onClose(false);
    else if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i < 0 ? items.length - 1 : i - 1);
    else if (e.key === 'Home' && i >= 0) move(0);
    else if (e.key === 'End' && i >= 0) move(items.length - 1);
  };

  return createPortal(
    <div
      ref={panel}
      role="menu"
      onKeyDown={onKeyDown}
      onClick={(e) => e.target.closest('[data-close]') && onClose(true)}
      onContextMenu={(e) => e.preventDefault()}
      style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { top: 0, left: 0, visibility: 'hidden' }}
      className={`fixed z-[60] ${className} max-w-[calc(100vw-16px)] animate-menu-in overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-md`}
    >
      {children}
    </div>,
    document.body,
  );
}

// Dropdown menu. `trigger({ open, toggle })` renders the button; focus returns to it on close unless
// `restoreFocus` is false (e.g. the editor keeps focus after choosing a text style).
export function Menu({ trigger, children, align = 'right', className, restoreFocus = true }) {
  const [anchor, setAnchor] = useState(null);
  const root = useRef(null);
  const triggerEl = () => root.current?.querySelector('button, a');
  const open = !!anchor;

  const close = useRef(null);
  close.current = (refocus) => {
    setAnchor(null);
    if (refocus && restoreFocus) triggerEl()?.focus();
  };
  const [stableClose] = useState(() => (refocus) => close.current(refocus));

  // Expose state to assistive tech on whatever element the trigger renders.
  useEffect(() => {
    const t = triggerEl();
    if (t) { t.setAttribute('aria-haspopup', 'menu'); t.setAttribute('aria-expanded', String(open)); }
  });

  const toggle = () => {
    if (open) return setAnchor(null);
    const r = triggerEl().getBoundingClientRect();
    setAnchor({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
  };

  return (
    <div ref={root} className="contents">
      {trigger({ open, toggle })}
      {open && (
        <MenuPanel anchor={anchor} align={align} className={className} ignore={root.current?.querySelector('button, a')} onClose={stableClose}>
          {children}
        </MenuPanel>
      )}
    </div>
  );
}

// Context menu opened at a pointer position: useContextMenu() + <ContextMenu />.
export function useContextMenu() {
  const [point, setPoint] = useState(null);
  return {
    point,
    onContextMenu: (e) => { e.preventDefault(); setPoint({ x: e.clientX, y: e.clientY }); },
    close: () => setPoint(null),
  };
}

export function ContextMenu({ point, onClose, className, children }) {
  const [anchor] = useState(() => ({ top: point.y, bottom: point.y, left: point.x, right: point.x }));
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [stableClose] = useState(() => () => closeRef.current());
  return <MenuPanel anchor={anchor} className={className} onClose={stableClose}>{children}</MenuPanel>;
}

export function MenuItem({ icon: Icon, children, onClick, danger, checked, keepOpen, hint }) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      tabIndex={-1}
      onClick={onClick}
      data-close={keepOpen ? undefined : ''}
      className={`flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] outline-none transition-colors duration-100 ${
        danger ? 'text-danger-text hover:bg-danger-soft focus:bg-danger-soft'
          : 'text-fg-2 hover:bg-surface-2 hover:text-fg focus:bg-surface-2 focus:text-fg'
      }`}
    >
      {Icon && <Icon size={15} className="shrink-0 opacity-80" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="text-xs text-fg-3">{hint}</span>}
      {checked && <Check size={14} className="shrink-0 text-accent-text" aria-hidden="true" />}
    </button>
  );
}

export const MenuLabel = ({ children }) => (
  <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-fg-3">{children}</div>
);

export const MenuSeparator = () => <div className="-mx-1 my-1 border-t border-line" role="separator" />;
