import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, LinkIcon } from 'lucide-react';
import { Button, Field, Notice, PasswordInput } from '../components/ui';
import AuthShell from '../components/AuthShell';
import StrengthMeter from '../components/StrengthMeter';
import { errorMessage, fieldError, passwordApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { passwordStrength, passwordTooLong } from '../utils/password';

// The emailed link is /reset-password#token=…: the fragment never reaches a server.
const tokenFromHash = () => new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export default function ResetPasswordPage() {
  const { endSession } = useAuth();
  const [token] = useState(tokenFromHash);
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [state, setState] = useState(TOKEN.test(token) ? 'form' : 'invalid'); // form | invalid | done
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const strength = passwordStrength(form.password);
  useDocumentTitle('Choose a new password');

  // Keep the token out of the address bar and history once it has been read.
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((x) => ({ ...x, [key]: undefined }));
    setError('');
  };

  const submit = async (e) => {
    e.preventDefault();
    if (submitting.current) return;
    const next = {};
    if (form.password.length < 8) next.password = 'Use at least 8 characters';
    else if (passwordTooLong(form.password)) next.password = 'This password is too long (72 bytes at most)';
    if (form.confirm !== form.password) next.confirm = "The passwords don't match";
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) { document.getElementById(`new-${first}`)?.focus(); return; }

    submitting.current = true;
    setBusy(true); setError('');
    try {
      await passwordApi.reset(token, form.password);
      // Every session ended on the server, this browser's included.
      endSession();
      setState('done');
    } catch (err) {
      const f = fieldError(err);
      if (f?.field === 'token') setState('invalid');
      else if (f?.field === 'password') { setErrors({ password: f.message }); document.getElementById('new-password')?.focus(); }
      else setError(errorMessage(err, 'Could not reset your password. Please try again.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (state === 'done') {
    return (
      <AuthShell title="Password changed" subtitle="Your new password is set, and every device that was signed in has been signed out.">
        <div className="mt-7 space-y-4">
          <Notice tone="success" icon={CheckCircle2}>Log in with your new password to continue.</Notice>
          <Link to="/login" replace className="btn btn-primary btn-lg w-full">Log in</Link>
        </div>
      </AuthShell>
    );
  }

  if (state === 'invalid') {
    return (
      <AuthShell title="This link doesn’t work" subtitle="Reset links work once and expire after 30 minutes. A newer link also replaces older ones.">
        <div className="mt-7 space-y-4">
          <Notice tone="warning" icon={LinkIcon}>Ask for a new link and use the most recent email.</Notice>
          <Link to="/forgot-password" replace className="btn btn-primary btn-lg w-full">Get a new link</Link>
          <p className="text-center text-[13px] text-fg-3">
            <Link to="/login" className="rounded font-medium text-accent-text hover:underline">Back to log in</Link>
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="After this you’ll be signed out everywhere and can log in with the new password.">
      <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
        {error && <Notice>{error}</Notice>}
        <div>
          <Field id="new-password" label="New password" error={errors.password} hint={strength ? undefined : 'At least 8 characters. Several unrelated words work well.'}>
            {(props) => <PasswordInput {...props} autoFocus className="!h-10" autoComplete="new-password" value={form.password} onChange={set('password')} />}
          </Field>
          {strength && <StrengthMeter strength={strength} />}
        </div>
        <Field id="new-confirm" label="Confirm new password" error={errors.confirm}>
          {(props) => <PasswordInput {...props} className="!h-10" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={busy} className="!mt-5 w-full">Set new password</Button>
      </form>
    </AuthShell>
  );
}
