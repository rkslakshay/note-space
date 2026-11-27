import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, Download, LayoutGrid, List, Monitor, Moon, Sun, Trash2,
} from 'lucide-react';
import {
  Button, DialogFooter, DialogHeader, Field, Modal, Notice, PasswordInput, Segmented,
} from '../components/ui';
import TopBar from '../components/TopBar';
import { accountApi, errorMessage, fieldError } from '../api/client';
import { useAuth, useNotesView } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useUI } from '../context/UIContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatBytes } from '../utils/format';
import { passwordStrength, passwordTooLong } from '../utils/password';

function Section({ id, title, description, children }) {
  return (
    <section id={`section-${id}`} aria-labelledby={id} className="grid scroll-mt-28 gap-x-10 gap-y-4 border-t border-line py-8 first:border-t-0 first:pt-2 md:grid-cols-[180px_minmax(0,1fr)] lg:scroll-mt-16">
      <div>
        <h2 id={id} tabIndex={-1} className="title-note text-lg outline-none">{title}</h2>
        {description && <p className="mt-1 text-[13px] leading-relaxed text-fg-3">{description}</p>}
      </div>
      <div className="min-w-0 max-w-[440px]">{children}</div>
    </section>
  );
}

function ReadOnlyRow({ label, children }) {
  return (
    <div>
      <p className="mb-1 text-[13px] font-medium text-fg-2">{label}</p>
      <p className="break-words text-sm text-fg">{children}</p>
    </div>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user.name);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const joined = new Date(user.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

  const submit = async (e) => {
    e.preventDefault();
    setSaved(false);
    if (!name.trim()) { setError('Enter your name'); return; }
    setBusy(true);
    try {
      const updated = await accountApi.updateProfile({ name });
      setUser(updated);
      setName(updated.name);
      setError('');
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err, 'Could not save your name'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="profile" title="Profile" description="How you appear in NoteSpace.">
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Field id="display-name" label="Display name" error={error}>
          {(props) => (
            <input {...props} className="input" autoComplete="name" maxLength={80} value={name}
              onChange={(e) => { setName(e.target.value); setSaved(false); setError(''); }} />
          )}
        </Field>
        <ReadOnlyRow label="Email">{user.email}</ReadOnlyRow>
        <ReadOnlyRow label="Member since">{joined}</ReadOnlyRow>
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" loading={busy} disabled={name.trim() === user.name}>Save changes</Button>
          {saved && <span role="status" className="flex items-center gap-1.5 text-[13px] text-success-text"><CheckCircle2 size={14} aria-hidden="true" /> Saved</span>}
        </div>
      </form>
    </Section>
  );
}

const EMPTY_PASSWORDS = { currentPassword: '', newPassword: '', confirm: '' };

function StrengthMeter({ strength }) {
  const color = { 1: 'bg-danger', 2: 'bg-warning', 3: 'bg-success', 4: 'bg-success' }[strength.score];
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={`h-1 flex-1 rounded-full transition-colors duration-150 ${n <= strength.score ? color : 'bg-surface-3'}`} />
        ))}
      </div>
      <p className="mt-1.5 text-xs text-fg-3">
        <span className="font-medium text-fg-2">{strength.label}.</span> {strength.hint}
      </p>
    </div>
  );
}

function PasswordSection() {
  const { user } = useAuth();
  const [form, setForm] = useState(EMPTY_PASSWORDS);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(form.newPassword, [user.name, user.email.split('@')[0]]);

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setErrors((x) => ({ ...x, [key]: undefined }));
    setFormError('');
    setDone(false);
  };

  const validate = () => {
    const next = {};
    if (!form.currentPassword) next.currentPassword = 'Enter your current password';
    if (form.newPassword.length < 8) next.newPassword = 'Use at least 8 characters';
    else if (passwordTooLong(form.newPassword)) next.newPassword = 'This password is too long (72 bytes at most)';
    else if (form.newPassword === form.currentPassword) next.newPassword = 'Choose a password different from your current one';
    if (form.confirm !== form.newPassword) next.confirm = "The passwords don't match";
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) document.getElementById(`pw-${first}`)?.focus();
    return !first;
  };

  const submit = async (e) => {
    e.preventDefault();
    setDone(false);
    setFormError('');
    if (!validate()) return;
    setBusy(true);
    try {
      await accountApi.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm(EMPTY_PASSWORDS);
      setDone(true);
    } catch (err) {
      const field = fieldError(err);
      if (field?.field === 'currentPassword' || field?.field === 'newPassword') {
        const message = field.field === 'currentPassword' ? 'Your current password is incorrect' : field.message;
        setErrors({ [field.field]: message });
        document.getElementById(`pw-${field.field}`)?.focus();
      } else {
        setFormError(errorMessage(err, 'Could not change your password'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="password" title="Password" description="Changing it signs you out on every other device.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {/* Lets password managers file the new password under the right account. */}
        <input type="text" className="hidden" autoComplete="username" value={user.email} readOnly tabIndex={-1} aria-hidden="true" />
        {done && <Notice tone="success" icon={CheckCircle2}>Password changed. Other devices have been signed out; you stay signed in here.</Notice>}
        {formError && <Notice>{formError}</Notice>}
        <Field id="pw-currentPassword" label="Current password" error={errors.currentPassword}>
          {(props) => <PasswordInput {...props} autoComplete="current-password" value={form.currentPassword} onChange={set('currentPassword')} />}
        </Field>
        <div>
          <Field id="pw-newPassword" label="New password" error={errors.newPassword} hint={strength ? undefined : 'At least 8 characters. Several unrelated words work well.'}>
            {(props) => <PasswordInput {...props} autoComplete="new-password" value={form.newPassword} onChange={set('newPassword')} />}
          </Field>
          {strength && <StrengthMeter strength={strength} />}
        </div>
        <Field id="pw-confirm" label="Confirm new password" error={errors.confirm}>
          {(props) => <PasswordInput {...props} autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />}
        </Field>
        <Button type="submit" variant="primary" loading={busy}>Change password</Button>
      </form>
      <p className="mt-4 text-xs leading-relaxed text-fg-3">Forgotten passwords can't be reset by email yet, so keep this one somewhere safe.</p>
    </Section>
  );
}

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];
const VIEWS = [
  { value: 'grid', label: 'Grid', icon: LayoutGrid },
  { value: 'list', label: 'List', icon: List },
];

function PreferencesSection() {
  const { savePreferences } = useAuth();
  const { preference } = useTheme();
  const notesView = useNotesView();
  return (
    <Section id="appearance" title="Appearance" description="Saved to your account, so they follow you to other devices.">
      <div className="space-y-5">
        <Segmented name="theme" label="Theme" options={THEMES} value={preference} onChange={(theme) => savePreferences({ theme })} />
        <Segmented name="notes-view" label="Notes display" options={VIEWS} value={notesView}
          onChange={(notesView) => savePreferences({ notesView })} />
      </div>
    </Section>
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function ExportSection() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState(null);

  const start = async () => {
    setBusy(true);
    setError('');
    setStarted(null);
    try {
      // Check first: a refused download would otherwise only show up as a failed file in the browser.
      const summary = await accountApi.exportSummary();
      // The browser streams the file straight to disk, so large exports never sit in this tab's memory.
      const link = document.createElement('a');
      link.href = accountApi.exportUrl;
      link.download = '';
      document.body.append(link);
      link.click();
      link.remove();
      setStarted(summary);
    } catch (err) {
      setError(errorMessage(err, 'Could not start the export'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="export" title="Your data" description="Take a complete copy of everything you keep here.">
      <p className="text-sm leading-relaxed text-fg-2">
        Download a ZIP with your notes (including archived notes and Trash), folders, tags, version history and attachment files, as JSON and original files.
      </p>
      <div className="mt-4 space-y-3">
        {error && <Notice>{error}</Notice>}
        {started && (
          <Notice tone="success" icon={CheckCircle2}>
            Your download has started: {plural(started.notes, 'note')}, {plural(started.versions, 'version')} and {plural(started.attachments, 'attachment')}, about {formatBytes(started.estimatedBytes)} before compression.
          </Notice>
        )}
        <Button icon={Download} loading={busy} onClick={start}>Export my data</Button>
      </div>
    </Section>
  );
}

function DeleteDialog({ open, onClose }) {
  const { endSession } = useAuth();
  const { toast } = useUI();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setPassword(''); setConfirmation(''); setErrors({}); setFormError(''); }
  }, [open]);

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    const next = {};
    if (!password) next.password = 'Enter your password';
    if (confirmation !== 'DELETE') next.confirmation = 'Type DELETE, in capitals, to confirm';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await accountApi.deleteAccount({ password, confirmation });
      navigate('/login', { replace: true });
      endSession();
      toast('Your account and all of its data have been deleted');
    } catch (err) {
      if (fieldError(err)?.field === 'password') setErrors({ password: 'Incorrect password' });
      else setFormError(errorMessage(err, 'Could not delete your account'));
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose()} size="md" labelledBy="delete-account-title">
      <form onSubmit={submit} className="p-5" noValidate>
        <DialogHeader id="delete-account-title" title="Delete your account?" description="This is permanent. There is no way to undo it, and we can't recover anything afterwards." />
        <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-fg-2">
          <li>All your notes, including archived notes and Trash</li>
          <li>Their version history, your folders and your tags</li>
          <li>Every attachment file</li>
        </ul>
        <div className="mt-4 space-y-4">
          {formError && <Notice>{formError}</Notice>}
          <Field id="delete-password" label="Your password" error={errors.password}>
            {(props) => <PasswordInput {...props} autoFocus autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setErrors((x) => ({ ...x, password: undefined })); }} />}
          </Field>
          <Field id="delete-confirmation" label="Type DELETE to confirm" error={errors.confirmation}>
            {(props) => <input {...props} className="input" autoComplete="off" spellCheck={false} value={confirmation} onChange={(e) => { setConfirmation(e.target.value); setErrors((x) => ({ ...x, confirmation: undefined })); }} />}
          </Field>
        </div>
        <DialogFooter>
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" loading={busy} disabled={confirmation !== 'DELETE' || !password}>Delete my account</Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}

function DeleteSection() {
  const [open, setOpen] = useState(false);
  return (
    <Section id="delete-account" title="Delete account" description="Permanently remove your account and everything in it.">
      <Notice tone="warning" icon={AlertTriangle}>Export your data first if you may want it later. Deleting can't be undone.</Notice>
      <Button icon={Trash2} className="mt-3 !text-danger-text" onClick={() => setOpen(true)}>Delete my account…</Button>
      <DeleteDialog open={open} onClose={() => setOpen(false)} />
    </Section>
  );
}

// The settings sections, in order. A new area (e.g. security, connected accounts) is one more entry:
// the navigation and its scroll tracking pick it up.
const SECTIONS = [
  { id: 'profile', label: 'Profile', Component: ProfileSection },
  { id: 'password', label: 'Password', Component: PasswordSection },
  { id: 'appearance', label: 'Appearance', Component: PreferencesSection },
  { id: 'export', label: 'Your data', Component: ExportSection },
  { id: 'delete-account', label: 'Delete account', Component: DeleteSection },
];

// Highlights the section being read and jumps to a section on click.
function useActiveSection() {
  const [active, setActive] = useState(SECTIONS[0].id);
  const visible = useRef(new Map());
  useEffect(() => {
    const root = document.getElementById('main');
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) visible.current.set(e.target.id.replace('section-', ''), e.isIntersecting);
      const first = SECTIONS.find((s) => visible.current.get(s.id));
      if (first) setActive(first.id);
    }, { root, rootMargin: '-15% 0px -55% 0px' });
    SECTIONS.forEach((s) => { const el = document.getElementById(`section-${s.id}`); if (el) observer.observe(el); });
    return () => observer.disconnect();
  }, []);
  const go = (id) => {
    setActive(id);
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    document.getElementById(id)?.focus({ preventScroll: true });
  };
  return [active, go];
}

function SectionNav({ active, onGo }) {
  const link = (s, extra) => (
    <a key={s.id} href={`#section-${s.id}`} aria-current={active === s.id ? 'true' : undefined}
      onClick={(e) => { e.preventDefault(); onGo(s.id); }}
      className={`whitespace-nowrap rounded-control text-[13px] transition-colors duration-100 ${active === s.id ? 'bg-surface-2 font-medium text-fg' : 'text-fg-3 hover:text-fg'} ${extra}`}>
      {s.label}
    </a>
  );
  return (
    <>
      {/* Phones and tablets: a row of section links that stays under the top bar. */}
      <nav aria-label="Settings sections" className="no-scrollbar sticky top-12 z-20 -mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-line bg-canvas px-4 py-2 sm:-mx-8 sm:px-8 lg:hidden">
        {SECTIONS.map((s) => link(s, 'px-3 py-1.5'))}
      </nav>
      <nav aria-label="Settings sections" className="sticky top-20 hidden self-start lg:block">
        <ul className="space-y-0.5">{SECTIONS.map((s) => <li key={s.id}>{link(s, 'block px-3 py-1.5')}</li>)}</ul>
      </nav>
    </>
  );
}

export default function SettingsPage() {
  useDocumentTitle('Settings');
  const [active, go] = useActiveSection();
  return (
    <>
      <TopBar crumbs={[{ label: 'Home', to: '/' }, { label: 'Settings' }]} hideNewNote />
      <div className="mx-auto max-w-[1000px] px-4 pb-16 pt-3 sm:px-8 lg:pt-5">
        <h1 className="title-page mb-4 lg:mb-8">Settings</h1>
        <div className="lg:grid lg:grid-cols-[170px_minmax(0,1fr)] lg:gap-10">
          <SectionNav active={active} onGo={go} />
          <div className="min-w-0">
            {SECTIONS.map(({ id, Component }) => <Component key={id} />)}
          </div>
        </div>
      </div>
    </>
  );
}
