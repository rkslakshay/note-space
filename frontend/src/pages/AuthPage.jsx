import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Moon, Sun } from 'lucide-react';
import {
  Button, Field, IconButton, Logo, Notice,
} from '../components/ui';
import { errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const points = [
  ['Write without friction', 'Rich text, checklists and images, saved as you type.'],
  ['Stay organised', 'Folders, tags, pins and an archive for everything else.'],
  ['Never lose a thought', 'Instant search, and a version history for every note.'],
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPage({ mode }) {
  const isLogin = mode === 'login';
  const { login, register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useDocumentTitle(isLogin ? 'Log in' : 'Create account');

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
      if (isLogin) await login(form.email, form.password);
      else await register(form.name, form.email, form.password);
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      const message = errorMessage(err);
      if (err.response?.status === 409) setFieldErrors({ email: message });
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full bg-sidebar lg:p-2">
      <aside className="hidden w-[42%] max-w-[560px] flex-col justify-between p-10 lg:flex xl:p-12">
        <Logo to={isLogin ? '/login' : '/register'} />
        <div>
          <h2 className="title-page max-w-sm !text-[42px] !leading-[1.08]">A calm place for everything on your mind.</h2>
          <dl className="mt-9 max-w-sm space-y-4">
            {points.map(([title, text]) => (
              <div key={title}>
                <dt className="text-sm font-medium text-fg">{title}</dt>
                <dd className="mt-0.5 text-[13px] leading-relaxed text-fg-3">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-xs text-fg-3">Your notes are private and visible only to you.</p>
      </aside>

      <main className="relative flex min-w-0 flex-1 items-center justify-center bg-canvas px-5 py-14 lg:rounded-card lg:shadow-sheet">
        <div className="absolute right-3 top-3">
          <IconButton label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} icon={theme === 'dark' ? Sun : Moon} onClick={toggleTheme} />
        </div>
        <div className="w-full max-w-[350px]">
          <div className="mb-8 lg:hidden"><Logo to={isLogin ? '/login' : '/register'} /></div>
          <h1 className="title-page !text-[32px]">{isLogin ? 'Welcome back' : 'Create your account'}</h1>
          <p className="mt-1.5 text-sm text-fg-3">
            {isLogin ? 'Log in to pick up where you left off.' : 'Start capturing ideas in seconds.'}
          </p>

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
                <div className="relative">
                  <input {...props} className="input !h-10 !pr-10" type={showPassword ? 'text' : 'password'} autoComplete={isLogin ? 'current-password' : 'new-password'}
                    value={form.password} onChange={set('password')} placeholder={isLogin ? 'Your password' : 'Create a password'} />
                  <IconButton label={showPassword ? 'Hide password' : 'Show password'} icon={showPassword ? EyeOff : Eye} iconSize={15}
                    aria-pressed={showPassword} className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => setShowPassword((v) => !v)} />
                </div>
              )}
            </Field>
            <Button type="submit" variant="primary" size="lg" loading={busy} className="!mt-5 w-full">
              {isLogin ? 'Log in' : 'Create account'}
            </Button>
          </form>

          <p className="mt-6 text-center text-[13px] text-fg-3">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <Link to={isLogin ? '/register' : '/login'} className="rounded font-medium text-accent-text hover:underline">
              {isLogin ? 'Sign up' : 'Log in'}
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
