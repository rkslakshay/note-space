import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, MailCheck, MailX, RotateCcw } from 'lucide-react';
import { Button, Field, Notice } from '../components/ui';
import AuthShell from '../components/AuthShell';
import { errorMessage, passwordApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_AFTER_S = 60;

const BackToLogin = () => (
  <p className="mt-6 text-center text-[13px] text-fg-3">
    <Link to="/login" className="inline-flex items-center gap-1.5 rounded font-medium text-accent-text hover:underline"><ArrowLeft size={13} aria-hidden="true" />Back to log in</Link>
  </p>
);

// Asks for a reset link. The answer is the same whether or not the address has an account, so this
// page never says which it is.
export default function ForgotPasswordPage() {
  const { features } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState(location.state?.email || '');
  const [fieldErr, setFieldErr] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [wait, setWait] = useState(0);
  const submitting = useRef(false);
  useDocumentTitle('Reset your password');

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const request = async (e) => {
    e?.preventDefault();
    if (submitting.current) return;
    const address = (sentTo || email).trim();
    if (!EMAIL.test(address)) { setFieldErr('Enter a valid email address'); document.getElementById('reset-email')?.focus(); return; }
    submitting.current = true;
    setBusy(true); setError(''); setFieldErr('');
    try {
      await passwordApi.forgot(address);
      setSentTo(address);
      setWait(RESEND_AFTER_S);
    } catch (err) {
      if (err.response?.status === 503) setUnavailable(true);
      else setError(errorMessage(err, 'Something went wrong. Please try again.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (unavailable || features?.emailDelivery === false) {
    return (
      <AuthShell title="Reset isn’t available" subtitle="This NoteSpace server can’t send email, so passwords can’t be reset with an emailed link.">
        <div className="mt-7 space-y-4">
          <Notice tone="warning" icon={MailX}>Ask whoever runs this server to set up email, or to help you get back in.</Notice>
          <BackToLogin />
        </div>
      </AuthShell>
    );
  }

  if (sentTo) {
    return (
      <AuthShell title="Check your email" subtitle={<>If an account uses <span className="break-all font-medium text-fg-2">{sentTo}</span>, we’ve sent it a link to choose a new password. The link works once and expires in 30 minutes.</>}>
        <div className="mt-7 space-y-4">
          {error ? <Notice>{error}</Notice> : <Notice tone="success" icon={MailCheck}>The link opens in any browser, on any device.</Notice>}
          <p className="text-[13px] leading-relaxed text-fg-3">Nothing after a few minutes? Check your spam folder and that the address is the one you signed up with.</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
            <button type="button" onClick={request} disabled={wait > 0 || busy}
              className="inline-flex items-center gap-1.5 rounded font-medium text-accent-text hover:underline disabled:cursor-default disabled:text-fg-4 disabled:no-underline">
              <RotateCcw size={13} aria-hidden="true" />{busy ? 'Sending…' : wait > 0 ? `Send another link in ${wait}s` : 'Send another link'}
            </button>
            <button type="button" onClick={() => { setSentTo(''); setError(''); }} className="rounded text-fg-3 hover:text-fg">Use a different email</button>
          </div>
          <BackToLogin />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="Enter the email you signed up with and we’ll send you a link to choose a new one.">
      <form onSubmit={request} className="mt-7 space-y-4" noValidate>
        {error && <Notice>{error}</Notice>}
        <Field id="reset-email" label="Email" error={fieldErr}>
          {(props) => (
            <input {...props} autoFocus className="input !h-10" type="email" autoComplete="email" value={email} placeholder="you@example.com"
              onChange={(e) => { setEmail(e.target.value); setFieldErr(''); setError(''); }} />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy} className="!mt-5 w-full">Send reset link</Button>
      </form>
      <BackToLogin />
    </AuthShell>
  );
}
