import { useEffect, useRef, useState, cloneElement } from 'react';
import { createPortal } from 'react-dom';
import { Spinner } from './Feedback';

const variants = {
  primary: 'btn-primary', secondary: 'btn-secondary', ghost: 'btn-ghost', danger: 'btn-danger',
};
const sizes = { sm: 'btn-sm', md: '', lg: 'btn-lg' };

export function Button({ variant = 'secondary', size = 'md', loading = false, icon: Icon, iconSize, children, className = '', disabled, ...props }) {
  const glyph = size === 'sm' ? 14 : 16;
  return (
    <button type="button" disabled={disabled || loading} className={`btn ${variants[variant]} ${sizes[size]} ${className}`} {...props}>
      {loading ? <Spinner size={glyph - 1} /> : Icon && <Icon size={iconSize ?? glyph} />}
      {children}
    </button>
  );
}

const hoverCapable = () => window.matchMedia('(hover: hover)').matches;

// Small label on hover (after a short delay) or keyboard focus. Portaled and fixed, so it is never
// clipped by scrolling containers such as the editor toolbar.
export function Tooltip({ label, shortcut, side = 'bottom', children }) {
  const [rect, setRect] = useState(null);
  const timer = useRef(null);

  const hide = () => { clearTimeout(timer.current); setRect(null); };
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (e, delay) => {
    const el = e.currentTarget;
    if (el.getAttribute('aria-expanded') === 'true') return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (document.contains(el)) setRect(el.getBoundingClientRect());
    }, delay);
  };

  const child = cloneElement(children, {
    onMouseEnter: (e) => { children.props.onMouseEnter?.(e); if (hoverCapable()) show(e, 450); },
    onMouseLeave: (e) => { children.props.onMouseLeave?.(e); hide(); },
    onFocus: (e) => { children.props.onFocus?.(e); if (e.currentTarget.matches(':focus-visible')) show(e, 150); },
    onBlur: (e) => { children.props.onBlur?.(e); hide(); },
    onMouseDown: (e) => { children.props.onMouseDown?.(e); hide(); },
    onKeyDown: (e) => { children.props.onKeyDown?.(e); hide(); },
  });

  let style;
  if (rect) {
    const up = side === 'top' && rect.top > 44;
    const x = Math.max(70, Math.min(window.innerWidth - 70, rect.left + rect.width / 2));
    style = { left: x, ...(up ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) };
  }

  return (
    <>
      {child}
      {rect && createPortal(
        <div role="tooltip" style={style}
          className="pointer-events-none fixed z-[70] flex -translate-x-1/2 animate-fade-in items-center gap-1.5 whitespace-nowrap rounded-md bg-fg px-2 py-1 text-xs font-medium text-canvas shadow-md">
          {label}
          {shortcut && <span className="opacity-60">{shortcut}</span>}
        </div>,
        document.body,
      )}
    </>
  );
}

// Icon-only button: always has an accessible name and a tooltip.
export function IconButton({ label, shortcut, icon: Icon, iconSize = 16, tooltipSide, active, className = '', as: Tag = 'button', children, ...props }) {
  const typeProp = Tag === 'button' ? { type: 'button' } : {};
  return (
    <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>
      <Tag {...typeProp} aria-label={label} className={`icon-btn ${active ? '!text-accent-text' : ''} ${className}`} {...props}>
        {Icon && <Icon size={iconSize} />}
        {children}
      </Tag>
    </Tooltip>
  );
}
