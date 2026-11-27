import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Hash, X } from 'lucide-react';
import { IconButton } from './Button';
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
          className="relative ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-fg-3 transition-colors before:absolute before:-inset-1 before:content-[''] hover:bg-surface-3 hover:text-fg">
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

// Password field with its own show/hide control.
export function PasswordInput({ className = '', ...props }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={visible ? 'text' : 'password'} className={`input !pr-10 ${className}`} />
      <IconButton label={visible ? 'Hide password' : 'Show password'} icon={visible ? EyeOff : Eye} iconSize={15}
        aria-pressed={visible} className="absolute right-1 top-1/2 !h-7 !w-7 -translate-y-1/2" onClick={() => setVisible((v) => !v)} />
    </div>
  );
}

// One-of-several choice shown as a segmented control. Real radio inputs underneath, so arrow keys
// and screen readers work as they do for any radio group.
export function Segmented({ name, label, options, value, onChange }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-medium text-fg-2">{label}</legend>
      <div className="inline-flex max-w-full rounded-control bg-surface-2 p-0.5">
        {options.map(({ value: v, label: text, icon: Icon }) => (
          <label key={v} className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-[13px] transition-[background-color,color,box-shadow] duration-100 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent-text ${value === v ? 'bg-surface font-medium text-fg shadow-xs' : 'text-fg-3 hover:text-fg'}`}>
            <input type="radio" className="sr-only" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
            {Icon && <Icon size={14} aria-hidden="true" />}
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Highlights occurrences of `query` in `text` (escaped, case-insensitive).
export function Highlight({ text, query }) {
  if (!query || !text) return text || null;
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
