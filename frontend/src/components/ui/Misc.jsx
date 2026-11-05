import { Link } from 'react-router-dom';
import { Hash, X } from 'lucide-react';
import { folderColor } from '../../utils/format';

export function Logo({ to = '/', compact = false }) {
  return (
    <Link to={to} className="flex items-center gap-2 rounded-control" aria-label="NoteSpace home">
      <img src="/favicon.svg" alt="" className="h-[26px] w-[26px] rounded-[7px]" />
      {!compact && <span className="title-note text-[19px] leading-none">NoteSpace</span>}
    </Link>
  );
}

export const FolderDot = ({ color, className = '' }) => (
  <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${folderColor(color).dot} ${className}`} aria-hidden="true" />
);

export const Badge = ({ children, className = '' }) => (
  <span className={`inline-flex h-5 shrink-0 items-center gap-0.5 rounded-md bg-surface-2 px-1.5 text-[11px] font-medium text-fg-2 ${className}`}>{children}</span>
);

// A tag, optionally removable.
export function TagBadge({ name, onRemove }) {
  return (
    <span className="inline-flex h-6 max-w-[14rem] items-center gap-0.5 rounded-md bg-surface-2 pl-1.5 pr-1 text-xs font-medium text-fg-2">
      <Hash size={11} className="shrink-0 text-fg-3" aria-hidden="true" />
      <span className="truncate">{name}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove tag ${name}`}
          className="ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg">
          <X size={11} />
        </button>
      )}
    </span>
  );
}

// Form field: label, control, hint and error wired together for assistive tech.
// `children` receives the props to spread on the control.
export function Field({ id, label, hint, error, children }) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-fg-2">{label}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': describedBy })}
      {error ? <p id={`${id}-error`} className="mt-1.5 text-[13px] text-danger-text">{error}</p>
        : hint ? <p id={`${id}-hint`} className="mt-1.5 text-xs text-fg-3">{hint}</p> : null}
    </div>
  );
}

// Highlights occurrences of `query` in `text` (escaped, case-insensitive).
export function Highlight({ text, query }) {
  if (!query || !text) return text || null;
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
