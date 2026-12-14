import { useState } from 'react';
import { ArrowRight, Copy } from 'lucide-react';
import { Spinner } from './ui';

// Shared demo accounts offered on the login page (the server lists them in /auth/features while they
// are switched on). One click signs in; the details are shown too, so they can be typed elsewhere.
export default function DemoAccounts({ accounts, onTry, busyEmail, disabled }) {
  const [copied, setCopied] = useState('');
  if (!accounts?.length) return null;

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(''), 1500);
    } catch { /* clipboard unavailable: the text is visible anyway */ }
  };

  return (
    <section id="demo" aria-labelledby="demo-title" className="mt-7 rounded-card border border-line bg-surface p-4">
      <h2 id="demo-title" className="text-sm font-semibold text-fg">Try a demo account first</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-fg-3">
        No sign-up needed. Demo accounts are shared with other visitors and reset every day, so don’t store anything private in them.
      </p>
      <ul className="mt-3 space-y-2">
        {accounts.map((a) => (
          <li key={a.email}>
            <button
              type="button"
              onClick={() => onTry(a)}
              disabled={disabled}
              className="group flex w-full items-center gap-3 rounded-control border border-line bg-canvas px-3 py-2.5 text-left transition-colors hover:border-accent hover:bg-accent-soft disabled:opacity-60"
              aria-label={`Sign in as ${a.name}, ${a.role}`}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-semibold text-accent-text" aria-hidden="true">
                {a.name.charAt(0)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-fg">{a.role} <span className="font-normal text-fg-3">· {a.name.replace(' (demo)', '')}</span></span>
                <span className="block truncate text-xs text-fg-3">{a.description}</span>
              </span>
              {busyEmail === a.email
                ? <Spinner size={15} />
                : <ArrowRight size={15} className="shrink-0 text-fg-3 group-hover:text-accent-text" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
      <details className="mt-3 text-xs text-fg-3">
        <summary className="cursor-pointer rounded hover:text-fg">Show sign-in details</summary>
        <dl className="mt-2 space-y-1">
          {accounts.map((a) => (
            <div key={a.email} className="flex items-center justify-between gap-2">
              <dt className="truncate font-mono">{a.email}</dt>
              <dd>
                <button type="button" onClick={() => copy(a.email)} className="inline-flex items-center gap-1 rounded px-1 hover:text-fg" aria-label={`Copy ${a.email}`}>
                  <Copy size={12} aria-hidden="true" />{copied === a.email ? 'Copied' : 'Copy'}
                </button>
              </dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2 border-t border-line pt-1">
            <dt>Password for all: <span className="font-mono text-fg-2">{accounts[0].password}</span></dt>
            <dd>
              <button type="button" onClick={() => copy(accounts[0].password)} className="inline-flex items-center gap-1 rounded px-1 hover:text-fg" aria-label="Copy the demo password">
                <Copy size={12} aria-hidden="true" />{copied === accounts[0].password ? 'Copied' : 'Copy'}
              </button>
            </dd>
          </div>
        </dl>
      </details>
    </section>
  );
}
