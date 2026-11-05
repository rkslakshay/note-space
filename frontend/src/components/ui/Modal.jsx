import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const sizes = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-xl', palette: 'max-w-[600px]', xl: 'max-w-5xl' };
// Open dialogs, innermost last: only the top one handles Escape / Tab (e.g. a confirm over another dialog).
const stack = [];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const EXIT_MS = 120;

// Accessible dialog: traps Tab focus, closes on Escape / backdrop click, returns focus to the element
// that opened it, and fades out briefly on close. size="xl" is full-screen on phones.
export default function Modal({ open, onClose, size = 'md', labelledBy, label, children }) {
  const panel = useRef(null);
  const token = useRef({});
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // Remember the opener during render: autoFocus inside the dialog runs before effects do.
  const opener = useRef(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opener.current = document.activeElement;
  wasOpen.current = open;
  const lastChildren = useRef(children);
  if (open) lastChildren.current = children;

  const [rendered, setRendered] = useState(open);
  useEffect(() => {
    if (open) { setRendered(true); return undefined; }
    const t = setTimeout(() => setRendered(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = opener.current;
    // Focus the first field (or autoFocus target) after the content renders.
    const focusTimer = setTimeout(() => {
      if (panel.current && !panel.current.contains(document.activeElement)) {
        (panel.current.querySelector('input, textarea') || panel.current.querySelector(FOCUSABLE) || panel.current).focus();
      }
    }, 0);
    const self = token.current;
    stack.push(self);
    const onKey = (e) => {
      if (stack[stack.length - 1] !== self) return;
      if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!panel.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(self), 1);
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
    };
  }, [open]);

  if (!open && !rendered) return null;
  const closing = !open;
  const layout = size === 'xl'
    ? 'h-full sm:my-auto sm:h-[min(780px,calc(100vh-3rem))] sm:rounded-dialog sm:border'
    : 'rounded-dialog border';

  return createPortal(
    <div className={`fixed inset-0 z-50 flex items-start justify-center overflow-y-auto ${size === 'xl' ? 'sm:p-6' : 'p-4 pt-[12vh]'} ${closing ? 'pointer-events-none' : ''}`}>
      <div className={`fixed inset-0 bg-scrim ${closing ? 'animate-fade-out' : 'animate-fade-in'}`} onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={label}
        tabIndex={-1}
        className={`relative w-full ${sizes[size]} ${closing ? 'animate-pop-out' : 'animate-pop-in'} border-line bg-surface shadow-lg outline-none ${layout}`}
      >
        {lastChildren.current}
      </div>
    </div>,
    document.body,
  );
}

// Standard dialog layout: title, optional description, body, right-aligned footer actions.
export function DialogHeader({ id, title, description }) {
  return (
    <>
      <h3 id={id} className="title-note text-xl">{title}</h3>
      {description && <p className="mt-1 text-[13px] leading-relaxed text-fg-2">{description}</p>}
    </>
  );
}

export const DialogFooter = ({ children }) => <div className="mt-5 flex justify-end gap-2">{children}</div>;
