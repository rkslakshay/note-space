import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Copy, Download, KeyRound, LogOut, Mail, Monitor, RotateCcw, ShieldCheck, ShieldOff, Smartphone,
} from 'lucide-react';
import {
  Button, DialogFooter, DialogHeader, Field, Modal, Notice, PasswordInput, Spinner,
} from '../ui';
import { CodeInput, codeReason, useSecondsUntil } from '../CodeInput';
import { Section } from './SettingsSection';
import { errorMessage, fieldError, securityApi } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { formatDateTime, timeAgo } from '../../utils/format';

// "Chrome on Windows" from a user-agent string; good enough to recognise your own devices.
export function describeDevice(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || (ua ? ua.slice(0, 40) : 'Unknown device');
}
const isPhone = (ua = '') => /iPhone|Android|Mobile/.test(ua);

const EVENT_LABELS = {
  login_success: 'Signed in',
  login_failed: 'Sign-in failed: wrong password',
  mfa_challenge: 'Sign-in code sent',
  mfa_success: 'Sign-in code accepted',
  mfa_failed: 'Wrong sign-in code entered',
  mfa_enabled: 'Two-step sign-in turned on',
  mfa_disabled: 'Two-step sign-in turned off',
  email_verified: 'Email verified',
  email_changed: 'Email address changed',
  recovery_code_used: 'Recovery code used',
  recovery_codes_regenerated: 'New recovery codes created',
  password_changed: 'Password changed',
  session_revoked: 'A session was signed out',
  sessions_revoked: 'Signed out of all other sessions',
};
const WARNING_EVENTS = new Set(['login_failed', 'mfa_failed']);

// Recovery codes are shown exactly once: copy or download them before closing.
function RecoveryCodes({ codes, onDone }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `NoteSpace recovery codes\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'notespace-recovery-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div>
      <Notice tone="warning" icon={AlertTriangle}>Save these now. They won’t be shown again.</Notice>
      <p className="mt-3 text-[13px] leading-relaxed text-fg-2">If you can’t get a sign-in code by email, each of these lets you sign in once.</p>
      <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-control border border-line bg-surface-2 p-4 font-mono text-[14px] tracking-wide text-fg" aria-label="Recovery codes">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" icon={copied ? CheckCircle2 : Copy} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
        <Button size="sm" icon={Download} onClick={download}>Download .txt</Button>
      </div>
      <label className="mt-4 flex items-start gap-2 text-[13px] text-fg-2">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        I’ve saved these codes somewhere safe
      </label>
      <DialogFooter><Button variant="primary" disabled={!saved} onClick={onDone}>Done</Button></DialogFooter>
    </div>
  );
}

/**
 * Password, then the code emailed for `action`, then `onCode(code)`. `onCode` may return recovery codes
 * to show. With `recovery`, the user can instead confirm with password + recovery code (lost email).
 */
function StepUpDialog({ open, onClose, title, description, action, confirmLabel, onCode, recovery }) {
  const [step, setStep] = useState('password'); // password | code | recovery | codes
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [sent, setSent] = useState(null);
  const [error, setError] = useState('');
  const [fieldErr, setFieldErr] = useState({});
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState(null);
  const wait = useSecondsUntil(sent?.resendAvailableAt);

  useEffect(() => {
    if (open) { setStep('password'); setPassword(''); setCode(''); setRecoveryCode(''); setSent(null); setError(''); setFieldErr({}); setCodes(null); }
  }, [open]);

  const requestCode = async () => {
    setBusy(true); setError(''); setFieldErr({});
    try {
      setSent(await securityApi.challenge(action, password));
      setStep('code');
    } catch (err) {
      if (fieldError(err)?.field === 'password') setFieldErr({ password: 'Incorrect password' });
      else setError(errorMessage(err));
      const details = err.response?.data?.details?.[0];
      if (details?.resendAvailableAt) setSent((s) => ({ ...(s || {}), resendAvailableAt: details.resendAvailableAt }));
    } finally { setBusy(false); }
  };

  const confirm = async (value) => {
    const c = value ?? code;
    if (!/^\d{6}$/.test(c)) { setFieldErr({ code: 'Enter the 6-digit code from the email.' }); return; }
    setBusy(true); setError(''); setFieldErr({});
    try {
      const result = await onCode(c);
      if (Array.isArray(result)) { setCodes(result); setStep('codes'); } else onClose(true);
    } catch (err) {
      const reason = codeReason(err);
      if (reason === 'incorrect') setFieldErr({ code: errorMessage(err) }); else setError(errorMessage(err));
      setCode('');
    } finally { setBusy(false); }
  };

  const confirmRecovery = async () => {
    setBusy(true); setError(''); setFieldErr({});
    try {
      await recovery(password, recoveryCode);
      onClose(true);
    } catch (err) {
      const f = fieldError(err)?.field;
      if (f === 'password') setFieldErr({ password: 'Incorrect password' });
      else if (f === 'recoveryCode') setFieldErr({ recoveryCode: errorMessage(err) });
      else setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={() => !busy && step !== 'codes' && onClose(false)} size="md" labelledBy="stepup-title">
      <div className="p-5">
        <DialogHeader id="stepup-title" title={step === 'codes' ? 'Your recovery codes' : title} description={step === 'codes' ? undefined : description} />
        <div className="mt-4 space-y-4">
          {error && <Notice>{error}</Notice>}
          {step === 'password' && (
            <form onSubmit={(e) => { e.preventDefault(); requestCode(); }} className="space-y-4" noValidate>
              <Field id="stepup-password" label="Your password" error={fieldErr.password}>
                {(props) => <PasswordInput {...props} autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </Field>
              <p className="text-[13px] text-fg-3">Next, we’ll email a code to confirm it’s you.</p>
              <DialogFooter>
                <Button onClick={() => onClose(false)}>Cancel</Button>
                <Button type="submit" variant="primary" icon={Mail} loading={busy} disabled={!password}>Email me a code</Button>
              </DialogFooter>
              {recovery && (
                <button type="button" className="rounded text-[13px] text-fg-3 hover:text-fg" onClick={() => { setStep('recovery'); setError(''); }}>
                  Can’t get email? Use a recovery code
                </button>
              )}
            </form>
          )}
          {step === 'code' && (
            <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-4" noValidate>
              <p className="text-[13px] text-fg-2">We sent a 6-digit code to <span className="font-medium">{sent?.email}</span>.</p>
              <Field id="stepup-code" label="Code" error={fieldErr.code}>
                {(props) => <CodeInput {...props} autoFocus value={code} onChange={setCode} onComplete={(v) => confirm(v)} disabled={busy} />}
              </Field>
              <button type="button" onClick={requestCode} disabled={wait > 0 || busy}
                className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-accent-text hover:underline disabled:cursor-default disabled:text-fg-4 disabled:no-underline">
                <RotateCcw size={13} aria-hidden="true" />{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
              </button>
              <DialogFooter>
                <Button onClick={() => onClose(false)}>Cancel</Button>
                <Button type="submit" variant="primary" loading={busy}>{confirmLabel}</Button>
              </DialogFooter>
            </form>
          )}
          {step === 'recovery' && (
            <form onSubmit={(e) => { e.preventDefault(); confirmRecovery(); }} className="space-y-4" noValidate>
              <Field id="stepup-rpassword" label="Your password" error={fieldErr.password}>
                {(props) => <PasswordInput {...props} autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </Field>
              <Field id="stepup-recovery" label="Recovery code" error={fieldErr.recoveryCode}>
                {(props) => <input {...props} className="input font-mono tracking-[0.12em]" spellCheck={false} autoComplete="off" maxLength={20} value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())} placeholder="ABCDE-FGH23" />}
              </Field>
              <DialogFooter>
                <Button onClick={() => setStep('password')}>Back</Button>
                <Button type="submit" variant="primary" loading={busy} disabled={!password || !recoveryCode}>{confirmLabel}</Button>
              </DialogFooter>
            </form>
          )}
          {step === 'codes' && codes && <RecoveryCodes codes={codes} onDone={() => onClose(true)} />}
        </div>
      </div>
    </Modal>
  );
}

function EmailChangeDialog({ open, onClose }) {
  const { setUser } = useAuth();
  const [step, setStep] = useState('form');
  const [form, setForm] = useState({ newEmail: '', password: '' });
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(null);
  const [error, setError] = useState('');
  const [fieldErr, setFieldErr] = useState({});
  const [busy, setBusy] = useState(false);
  const wait = useSecondsUntil(sent?.resendAvailableAt);

  useEffect(() => {
    if (open) { setStep('form'); setForm({ newEmail: '', password: '' }); setCode(''); setSent(null); setError(''); setFieldErr({}); }
  }, [open]);

  const start = async (e) => {
    e?.preventDefault();
    setBusy(true); setError(''); setFieldErr({});
    try {
      setSent(await securityApi.startEmailChange(form.newEmail.trim(), form.password));
      setStep('code');
    } catch (err) {
      const f = fieldError(err);
      if (f?.field === 'password') setFieldErr({ password: 'Incorrect password' });
      else if (f?.field === 'newEmail') setFieldErr({ newEmail: f.message });
      else setError(errorMessage(err));
    } finally { setBusy(false); }
  };

  const confirm = async (value) => {
    const c = value ?? code;
    if (!/^\d{6}$/.test(c)) { setFieldErr({ code: 'Enter the 6-digit code from the email.' }); return; }
    setBusy(true); setError(''); setFieldErr({});
    try {
      setUser(await securityApi.confirmEmailChange(c));
      onClose(true);
    } catch (err) {
      if (codeReason(err) === 'incorrect') setFieldErr({ code: errorMessage(err) }); else setError(errorMessage(err));
      setCode('');
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose(false)} size="md" labelledBy="email-change-title">
      <div className="p-5">
        <DialogHeader id="email-change-title" title="Change your email" description="Your address changes once you confirm the new one with a code. We’ll let your current address know." />
        <div className="mt-4 space-y-4">
          {error && <Notice>{error}</Notice>}
          {step === 'form' ? (
            <form onSubmit={start} className="space-y-4" noValidate>
              <Field id="new-email" label="New email address" error={fieldErr.newEmail}>
                {(props) => <input {...props} autoFocus type="email" autoComplete="email" className="input" value={form.newEmail} onChange={(e) => setForm((f) => ({ ...f, newEmail: e.target.value }))} />}
              </Field>
              <Field id="email-password" label="Your password" error={fieldErr.password}>
                {(props) => <PasswordInput {...props} autoComplete="current-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />}
              </Field>
              <DialogFooter>
                <Button onClick={() => onClose(false)}>Cancel</Button>
                <Button type="submit" variant="primary" loading={busy} disabled={!form.newEmail || !form.password}>Send code</Button>
              </DialogFooter>
            </form>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-4" noValidate>
              <p className="text-[13px] text-fg-2">We sent a code to <span className="font-medium">{sent?.email}</span>.</p>
              <Field id="email-code" label="Code" error={fieldErr.code}>
                {(props) => <CodeInput {...props} autoFocus value={code} onChange={setCode} onComplete={(v) => confirm(v)} disabled={busy} />}
              </Field>
              <button type="button" onClick={start} disabled={wait > 0 || busy}
                className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-accent-text hover:underline disabled:cursor-default disabled:text-fg-4 disabled:no-underline">
                <RotateCcw size={13} aria-hidden="true" />{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
              </button>
              <DialogFooter>
                <Button onClick={() => onClose(false)}>Cancel</Button>
                <Button type="submit" variant="primary" loading={busy}>Change email</Button>
              </DialogFooter>
            </form>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Sub({ title, children }) {
  return (
    <div className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h3 className="mb-2 text-[14px] font-medium text-fg">{title}</h3>
      {children}
    </div>
  );
}

export default function SecuritySection() {
  const { user, setUser, logout } = useAuth();
  const { toast, confirm } = useUI();
  const navigate = useNavigate();
  const [security, setSecurity] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null); // enable | disable | codes | email

  const load = useCallback(async () => {
    try {
      const [s, list, ev] = await Promise.all([securityApi.overview(), securityApi.sessions(), securityApi.events()]);
      setSecurity(s); setSessions(list); setEvents(ev); setError('');
    } catch (err) { setError(errorMessage(err, 'Could not load your security settings')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // The button that opened a dialog may be replaced (Turn on → Turn off), so focus lands on its successor.
  const closeDialog = async (changed) => {
    setDialog(null);
    if (!changed) return;
    await load();
    setTimeout(() => document.getElementById('mfa-toggle')?.focus(), 0);
  };

  const endSession = async (s) => {
    const ok = await confirm({ title: 'Sign out this session?', message: `${describeDevice(s.userAgent)} will be signed out straight away.`, confirmText: 'Sign out', danger: true });
    if (!ok) return;
    try {
      const r = await securityApi.endSession(s.id);
      if (r.current) { await logout(); return; }
      toast('Session signed out'); load();
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const endOthers = async () => {
    const ok = await confirm({ title: 'Sign out everywhere else?', message: 'Every other browser and device will be signed out, including sessions from before this list existed. You stay signed in here.', confirmText: 'Sign out others', danger: true });
    if (!ok) return;
    try { await securityApi.endOtherSessions(); toast('Signed out of all other sessions'); load(); } catch (err) { toast(errorMessage(err), 'error'); }
  };

  if (!security) {
    return (
      <Section id="security" title="Security" description="Email verification, two-step sign-in and where you’re signed in.">
        {error ? <Notice action={<Button size="sm" onClick={load}>Try again</Button>}>{error}</Notice> : <div className="flex h-24 items-center text-fg-3"><Spinner /></div>}
      </Section>
    );
  }

  const mailOff = !security.emailDelivery;
  return (
    <Section id="security" title="Security" description="Email verification, two-step sign-in and where you’re signed in.">
      <div className="space-y-6">
        {mailOff && <Notice tone="warning">This NoteSpace server can’t send email yet, so email verification and two-step sign-in aren’t available.</Notice>}

        <Sub title="Email">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 break-all text-sm text-fg">{security.email}</span>
            {security.emailVerified
              ? <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-xs font-medium text-success-text"><CheckCircle2 size={12} aria-hidden="true" />Verified</span>
              : <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning-text"><AlertTriangle size={12} aria-hidden="true" />Not verified</span>}
          </div>
          {security.pendingEmail && <p className="mt-1.5 text-xs text-fg-3">Waiting for confirmation from {security.pendingEmail}.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!security.emailVerified && <Button size="sm" variant="primary" icon={Mail} disabled={mailOff} onClick={() => navigate('/verify-email')}>Verify email</Button>}
            <Button size="sm" disabled={mailOff} onClick={() => setDialog('email')}>Change email</Button>
          </div>
        </Sub>

        <Sub title="Two-step sign-in">
          <p className="text-[13px] leading-relaxed text-fg-2">
            {security.mfaEnabled
              ? 'On. After your password, we email you a code to finish signing in.'
              : 'Off. Turn it on to require a code from your email as well as your password.'}
          </p>
          {!security.emailVerified && !security.mfaEnabled && !mailOff && <p className="mt-1.5 text-xs text-fg-3">Verify your email first: codes are sent there.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {security.mfaEnabled
              ? <Button id="mfa-toggle" size="sm" icon={ShieldOff} onClick={() => setDialog('disable')}>Turn off</Button>
              : <Button id="mfa-toggle" size="sm" variant="primary" icon={ShieldCheck} disabled={mailOff || !security.emailVerified} onClick={() => setDialog('enable')}>Turn on</Button>}
          </div>
          {security.mfaEnabled && (
            <div className="mt-4 rounded-control border border-line p-3.5">
              <p className="flex items-center gap-2 text-[13px] font-medium text-fg"><KeyRound size={14} className="text-fg-3" aria-hidden="true" />Recovery codes</p>
              <p className="mt-1 text-[13px] text-fg-2">
                {security.recoveryCodesRemaining} of 10 left.{' '}
                {security.recoveryCodesRemaining <= 3 && <span className="font-medium text-warning-text">Create new ones soon.</span>}
              </p>
              <Button size="sm" className="mt-2.5" icon={RotateCcw} onClick={() => setDialog('codes')}>Create new codes</Button>
            </div>
          )}
        </Sub>

        <Sub title="Where you’re signed in">
          <ul className="divide-y divide-line rounded-control border border-line">
            {sessions.map((s) => {
              const Icon = isPhone(s.userAgent) ? Smartphone : Monitor;
              return (
                <li key={s.id} className="flex items-center gap-3 px-3.5 py-3">
                  <Icon size={18} className="shrink-0 text-fg-3" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-fg">
                      {describeDevice(s.userAgent)}
                      {s.current && <span className="ml-2 rounded-full bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-text">This device</span>}
                    </p>
                    <p className="text-xs text-fg-3" title={`Signed in ${formatDateTime(s.createdAt)}`}>Active {timeAgo(s.lastSeenAt)} · signed in {timeAgo(s.createdAt)}</p>
                  </div>
                  {!s.current && <Button size="sm" variant="ghost" aria-label={`Sign out ${describeDevice(s.userAgent)}`} onClick={() => endSession(s)}>Sign out</Button>}
                </li>
              );
            })}
          </ul>
          <Button size="sm" className="mt-3" icon={LogOut} onClick={endOthers}>Sign out everywhere else</Button>
        </Sub>

        <Sub title="Recent activity">
          {events.length === 0 ? <p className="text-[13px] text-fg-3">Nothing yet.</p> : (
            <ol className="space-y-0.5">
              {events.slice(0, 12).map((e) => (
                <li key={e.id} className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
                  <span className={WARNING_EVENTS.has(e.type) ? 'font-medium text-danger-text' : 'text-fg-2'}>
                    {EVENT_LABELS[e.type] || e.type}
                    {e.userAgent && <span className="text-fg-3"> · {describeDevice(e.userAgent)}</span>}
                  </span>
                  <time className="shrink-0 text-xs text-fg-3" dateTime={e.createdAt} title={formatDateTime(e.createdAt)}>{timeAgo(e.createdAt)}</time>
                </li>
              ))}
            </ol>
          )}
        </Sub>
      </div>

      <StepUpDialog open={dialog === 'enable'} onClose={closeDialog} action="mfa_enable"
        title="Turn on two-step sign-in" description="You’ll need a code from your email each time you sign in. First, confirm it’s you."
        confirmLabel="Turn on" onCode={async (code) => { const codes = await securityApi.enableMfa(code); setUser({ ...user, mfaEnabled: true }); return codes; }} />
      <StepUpDialog open={dialog === 'disable'} onClose={closeDialog} action="mfa_disable"
        title="Turn off two-step sign-in?" description="Signing in will need only your password. Your recovery codes will stop working."
        confirmLabel="Turn off" onCode={async (code) => { await securityApi.disableMfa({ code }); setUser({ ...user, mfaEnabled: false }); toast('Two-step sign-in turned off'); }}
        recovery={async (password, recoveryCode) => { await securityApi.disableMfa({ password, recoveryCode }); setUser({ ...user, mfaEnabled: false }); toast('Two-step sign-in turned off'); }} />
      <StepUpDialog open={dialog === 'codes'} onClose={closeDialog} action="recovery_codes"
        title="Create new recovery codes" description="Your current recovery codes will stop working."
        confirmLabel="Create codes" onCode={(code) => securityApi.regenerateCodes(code)} />
      <EmailChangeDialog open={dialog === 'email'} onClose={(changed) => { closeDialog(changed); if (changed) toast('Email address changed'); }} />
    </Section>
  );
}
