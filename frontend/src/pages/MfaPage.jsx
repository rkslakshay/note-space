import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { KeyRound, Mail, RotateCcw } from 'lucide-react';
import { Button, Field, Notice } from '../components/ui';
import AuthShell from '../components/AuthShell';
import { CodeInput, codeReason, useSecondsUntil } from '../components/CodeInput';
import { errorMessage, mfaApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

// Second step of a two-step sign-in. The pending login lives in an httpOnly cookie set by the
// password step; this page only collects the code (or a recovery code).
export default function MfaPage() {
  const { setUser } = useAuth();
  const location = useLocation();
  const pending = location.state?.pending;
  const [mode, setMode] = useState('code'); // code | recovery
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  const [timing, setTiming] = useState({ resendAvailableAt: pending?.resendAvailableAt, emailSent: pending?.emailSent ?? true });
  const [notice, setNotice] = useState('');
  const wait = useSecondsUntil(timing.resendAvailableAt);
  const submitting = useRef(false);
  useDocumentTitle('Two-step sign-in');

  const submit = async (value) => {
    if (submitting.current) return;
    const body = mode === 'code' ? { code: value ?? code } : { recoveryCode: recovery };
    if (mode === 'code' && !/^\d{6}$/.test(body.code)) { setError('Enter the 6-digit code from the email.'); setReason('format'); return; }
    if (mode === 'recovery' && recovery.replace(/[^a-z0-9]/gi, '').length !== 10) { setError('A recovery code has 10 letters and numbers, like ABCDE-FGH23.'); setReason('format'); return; }
    submitting.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await mfaApi.verify(body);
      // Signing in redirects (GuestOnly) to where the user was going.
      setUser(result.user);
      if (result.recoveryCodesRemaining !== undefined) sessionStorage.setItem('ns-recovery-left', String(result.recoveryCodesRemaining));
    } catch (err) {
      setError(errorMessage(err, 'That didn’t work. Please try again.'));
      setReason(codeReason(err));
      setCode('');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const resend = async () => {
    setError('');
    try {
      const r = await mfaApi.resend();
      setTiming({ resendAvailableAt: r.resendAvailableAt, emailSent: r.emailSent });
      setReason(null);
      setNotice(r.emailSent ? 'A new code is on its way. Earlier codes no longer work.' : '');
      if (!r.emailSent) setError('We couldn’t send the email just now. Try again shortly, or use a recovery code.');
    } catch (err) {
      setError(errorMessage(err));
      setReason(codeReason(err));
      if (err.response?.data?.details?.[0]?.resendAvailableAt) setTiming((t) => ({ ...t, resendAvailableAt: err.response.data.details[0].resendAvailableAt }));
    }
  };

  const restart = reason === 'restart' || reason === 'sends';
  return (
    <AuthShell
      title="Check your email"
      subtitle={pending?.email
        ? <>We sent a 6-digit code to <span className="font-medium text-fg-2">{pending.email}</span>. It expires in 10 minutes.</>
        : 'Enter the 6-digit code we emailed you to finish signing in.'}
    >
      <div className="mt-7 space-y-4">
        {!timing.emailSent && !error && (
          <Notice tone="warning">The email couldn’t be sent. Ask for another code in a minute, or use a recovery code.</Notice>
        )}
        {notice && <Notice tone="success" icon={Mail}>{notice}</Notice>}
        {error && (
          <Notice action={restart ? <Link to="/login" className="btn btn-secondary btn-sm">Log in again</Link> : undefined}>{error}</Notice>
        )}

        {mode === 'code' ? (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4" noValidate>
            <Field id="mfa-code" label="Sign-in code" error={reason === 'format' ? error : undefined}>
              {(props) => <CodeInput {...props} autoFocus value={code} onChange={setCode} onComplete={(v) => submit(v)} disabled={busy || restart} />}
            </Field>
            <Button type="submit" variant="primary" size="lg" loading={busy} disabled={restart} className="w-full">Verify and sign in</Button>
            <div className="flex items-center justify-between text-[13px]">
              <button type="button" onClick={resend} disabled={wait > 0 || restart}
                className="inline-flex items-center gap-1.5 rounded font-medium text-accent-text hover:underline disabled:cursor-default disabled:text-fg-4 disabled:no-underline">
                <RotateCcw size={13} aria-hidden="true" />{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
              </button>
              <button type="button" onClick={() => { setMode('recovery'); setError(''); setReason(null); }} className="rounded text-fg-3 hover:text-fg">Use a recovery code</button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4" noValidate>
            <Field id="mfa-recovery" label="Recovery code" hint="One of the codes you saved when you turned on two-step sign-in. Each works once." error={reason === 'format' ? error : undefined}>
              {(props) => (
                <input {...props} autoFocus value={recovery} onChange={(e) => setRecovery(e.target.value.toUpperCase())} maxLength={20} spellCheck={false} autoComplete="off"
                  className="input !h-11 text-center font-mono text-[17px] tracking-[0.15em]" placeholder="ABCDE-FGH23" />
              )}
            </Field>
            <Button type="submit" variant="primary" size="lg" icon={KeyRound} loading={busy} disabled={restart} className="w-full">Sign in with recovery code</Button>
            <button type="button" onClick={() => { setMode('code'); setError(''); setReason(null); }} className="rounded text-[13px] text-fg-3 hover:text-fg">Use the emailed code instead</button>
          </form>
        )}

        <p className="pt-2 text-center text-[13px] text-fg-3">
          Not you, or wrong account? <Link to="/login" className="rounded font-medium text-accent-text hover:underline">Back to log in</Link>
        </p>
      </div>
    </AuthShell>
  );
}
