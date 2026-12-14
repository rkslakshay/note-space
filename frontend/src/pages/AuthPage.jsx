import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Button, Field, Notice, PasswordInput,
} from '../components/ui';
import AuthShell from '../components/AuthShell';
import DemoAccounts from '../components/DemoAccounts';
import { errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPage({ mode }) {
  const isLogin = mode === 'login';
  const { login, register, features } = useAuth();
  const demoAccounts = features?.demoAccounts ?? [];
  const [demoBusy, setDemoBusy] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useDocumentTitle(isLogin ? 'Log in' : 'Create account');

  // /login#demo (from the landing and sign-up pages) scrolls to the demo accounts once they load.
  useEffect(() => {
    if (location.hash === '#demo' && demoAccounts.length) document.getElementById('demo')?.scrollIntoView({ block: 'center' });
  }, [location.hash, demoAccounts.length]);

  // One click: signs in with the demo account's public details. GuestOnly then opens the app.
  const tryDemo = async (account) => {
    setError('');
    setDemoBusy(account.email);
    try {
      await login(account.email, account.password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDemoBusy('');
    }
  };

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setFieldErrors((x) => ({ ...x, [k]: undefined }));
    setError('');
  };

  const validate = () => {
    const errors = {};
    if (!isLogin && !form.name.trim()) errors.name = 'Enter your name';
    if (!EMAIL.test(form.email.trim())) errors.email = 'Enter a valid email address';
    if (isLogin ? !form.password : form.password.length < 8) {
      errors.password = isLogin ? 'Enter your password' : 'Use at least 8 characters';
    }
    setFieldErrors(errors);
    const first = Object.keys(errors)[0];
    if (first) document.getElementById(first)?.focus();
    return !first;
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!validate()) return;
    setBusy(true);
    try {
      if (isLogin) {
        // With two-step sign-in on, the password only opens the code screen.
        const pending = await login(form.email, form.password);
        if (pending) navigate('/login/verify', { replace: true, state: { from: location.state?.from, pending } });
      } else {
        // The new account is signed in at once (no verification step); GuestOnly then opens the app.
        await register(form.name, form.email, form.password);
      }
    } catch (err) {
      const message = errorMessage(err);
      if (err.response?.status === 409) setFieldErrors({ email: message });
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={isLogin ? 'Welcome back' : 'Create your account'}
      subtitle={isLogin ? 'Log in to pick up where you left off.' : 'Start capturing ideas in seconds.'}
    >
          <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
            {error && <Notice>{error}</Notice>}
            {!isLogin && (
              <Field id="name" label="Name" error={fieldErrors.name}>
                {(props) => <input {...props} className="input !h-10" autoComplete="name" maxLength={80} value={form.name} onChange={set('name')} placeholder="Your name" />}
              </Field>
            )}
            <Field id="email" label="Email" error={fieldErrors.email}>
              {(props) => <input {...props} className="input !h-10" type="email" autoComplete="email" value={form.email} onChange={set('email')} placeholder="you@example.com" />}
            </Field>
            <Field id="password" label="Password" hint={!isLogin ? 'At least 8 characters' : undefined} error={fieldErrors.password}>
              {(props) => (
                <PasswordInput {...props} className="!h-10" autoComplete={isLogin ? 'current-password' : 'new-password'}
                  value={form.password} onChange={set('password')} placeholder={isLogin ? 'Your password' : 'Create a password'} />
              )}
            </Field>
            {isLogin && (
              <p className="-mt-1 text-right text-[13px]">
                <Link to="/forgot-password" state={{ email: form.email.trim() }} className="rounded text-fg-3 hover:text-fg hover:underline">Forgot password?</Link>
              </p>
            )}
            <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!!demoBusy} className="!mt-5 w-full">
              {isLogin ? 'Log in' : 'Create account'}
            </Button>
          </form>

          {isLogin && <DemoAccounts accounts={demoAccounts} onTry={tryDemo} busyEmail={demoBusy} disabled={busy || !!demoBusy} />}
          {!isLogin && demoAccounts.length > 0 && (
            <p className="mt-4 text-center text-[13px] text-fg-3">
              Not sure yet? <Link to="/login#demo" className="rounded font-medium text-accent-text hover:underline">Try a demo account</Link> first.
            </p>
          )}

          <p className="mt-6 text-center text-[13px] text-fg-3">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <Link to={isLogin ? '/register' : '/login'} className="rounded font-medium text-accent-text hover:underline">
              {isLogin ? 'Sign up' : 'Log in'}
            </Link>
          </p>
    </AuthShell>
  );
}
