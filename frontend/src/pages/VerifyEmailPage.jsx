import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2, Mail, RotateCcw } from 'lucide-react';
import { Button, Field, Notice } from '../components/ui';
import AuthShell from '../components/AuthShell';
import { CodeInput, codeReason, useSecondsUntil } from '../components/CodeInput';
import { errorMessage, securityApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

// Confirms the account's email address with a code. Reached after sign-up, and from settings.
export default function VerifyEmailPage() {
  const { user, setUser, features } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [initial] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('ns-verification'));
      sessionStorage.removeItem('ns-verification');
      return location.state?.verification || saved;
    } catch { return location.state?.verification; }
  });
  const [sent, setSent] = useState(initial?.sent ? initial : null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const wait = useSecondsUntil(sent?.resendAvailableAt);
  useDocumentTitle('Verify your email');

  const send = async () => {
    setSending(true);
    setError('');
    try {
      setSent(await securityApi.sendVerification());
      setReason(null);
    } catch (err) {
      setError(errorMessage(err));
      const details = err.response?.data?.details?.[0];
      if (details?.resendAvailableAt) setSent((s) => ({ ...(s || {}), resendAvailableAt: details.resendAvailableAt }));
    } finally {
      setSending(false);
    }
  };

  const verify = async (value) => {
    const c = value ?? code;
    if (!/^\d{6}$/.test(c)) { setError('Enter the 6-digit code from the email.'); setReason('format'); return; }
    setBusy(true);
    setError('');
    try {
      setUser(await securityApi.verifyEmail(c));
    } catch (err) {
      setError(errorMessage(err));
      setReason(codeReason(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (user.emailVerified) {
    return (
      <AuthShell title="Email verified" subtitle={<>Your address <span className="font-medium text-fg-2">{user.email}</span> is confirmed.</>}>
        <div className="mt-7 space-y-4">
          <Notice tone="success" icon={CheckCircle2}>You can now turn on two-step sign-in in Settings → Security.</Notice>
          <Button variant="primary" size="lg" className="w-full" onClick={() => navigate('/', { replace: true })}>Continue to NoteSpace</Button>
        </div>
      </AuthShell>
    );
  }

  if (!features.emailDelivery) {
    return (
      <AuthShell title="Verify your email" subtitle="This NoteSpace server can’t send email yet, so addresses can’t be verified for now.">
        <div className="mt-7"><Button variant="primary" size="lg" className="w-full" onClick={() => navigate('/', { replace: true })}>Continue to NoteSpace</Button></div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Verify your email"
      subtitle={sent
        ? <>Enter the 6-digit code we sent to <span className="font-medium text-fg-2">{sent.email || user.email}</span>. It expires in 10 minutes.</>
        : <>Confirm <span className="font-medium text-fg-2">{user.email}</span> so it can protect your account, for example with two-step sign-in.</>}
    >
      <div className="mt-7 space-y-4">
        {error && reason !== 'format' && <Notice>{error}</Notice>}
        {sent ? (
          <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="space-y-4" noValidate>
            <Field id="verify-code" label="Verification code" error={reason === 'format' ? error : undefined}>
              {(props) => <CodeInput {...props} autoFocus value={code} onChange={setCode} onComplete={(v) => verify(v)} disabled={busy} />}
            </Field>
            <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">Verify email</Button>
            <button type="button" onClick={send} disabled={wait > 0 || sending}
              className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-accent-text hover:underline disabled:cursor-default disabled:text-fg-4 disabled:no-underline">
              <RotateCcw size={13} aria-hidden="true" />{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
            </button>
          </form>
        ) : (
          <Button variant="primary" size="lg" icon={Mail} loading={sending} className="w-full" onClick={send}>Email me a code</Button>
        )}
        <p className="pt-2 text-center text-[13px] text-fg-3">
          <Link to="/" replace className="rounded font-medium text-fg-2 hover:text-fg">Do this later</Link>
        </p>
      </div>
    </AuthShell>
  );
}
