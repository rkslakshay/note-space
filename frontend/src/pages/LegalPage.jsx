import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '../components/ui';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

// Plain-language descriptions of what this software does with data. Whoever operates a NoteSpace
// server should review them (and add their contact details) before opening it to the public.
const DOCS = {
  privacy: {
    title: 'Privacy',
    updated: 'November 2026',
    sections: [
      ['What NoteSpace stores', [
        'Your account: name, email address, a bcrypt hash of your password (never the password itself), when you joined, and your theme and layout preferences.',
        'What you write: notes, their earlier versions, folders, tags, and the images and PDFs you attach, with their original file names.',
        'Security records: your signed-in sessions (when they started and were last active, and the browser’s user-agent string, so you can recognise them), a history of security events such as sign-ins, failed attempts and setting changes (kept 180 days), identifiers of signed-out sessions until they would have expired, and short-lived counters used to limit repeated attempts (stored as one-way hashes, not as email or IP addresses).',
        'If you use two-step sign-in or reset your password: one-way hashes of the codes and reset links we email you and of your recovery codes, never the codes or links themselves. Emails are sent through the email provider the operator has configured (for example Mailjet), which receives your address and the message. Email is used only for sign-in codes, password resets and security notices; your address is never verified or used for anything else.',
      ]],
      ['What it does not do', [
        'No advertising, no analytics, no selling or sharing of your data.',
        'Notes are not end-to-end encrypted. They travel over HTTPS and are stored in the server’s database, so the server’s operator could technically access them.',
        'Fonts are served by NoteSpace itself; pages don’t contact Google Fonts or any other third party.',
      ]],
      ['Demo accounts', [
        'The demo accounts offered on the sign-in page are shared: their sign-in details are public, every visitor sees what others write in them, and their content is reset to sample notes once a day. Don’t put anything personal in them.',
        'Demo sessions end after 4 hours or at the daily reset. Their password, profile, two-step sign-in and deletion are locked, and they have smaller limits.',
      ]],
      ['Cookies', [
        'A cookie that keeps you signed in: httpOnly (not readable by page scripts), sent only to this site, and ending after 7 days (4 hours for demo accounts) or when you log out. While you finish a two-step sign-in, a second cookie ties that sign-in to your browser for up to 10 minutes. After you sign in, a third cookie marks the browser as one you have used, for 180 days, so it can still request password-reset links if others have used up your address’s allowance; it holds a one-way code, not your address. All are essential: there are no tracking cookies. The browser’s own storage keeps your theme and a few layout choices on your device.',
      ]],
      ['Your control', [
        'Export everything you have written, with its history and files, from Settings → Your data.',
        'Delete your account from Settings. Your account, notes, versions, folders, tags and files are deleted permanently. Copies may remain in the operator’s backups until those expire.',
      ]],
    ],
  },
  terms: {
    title: 'Terms',
    updated: 'November 2026',
    sections: [
      ['Using NoteSpace', [
        'NoteSpace is a free, personal notebook. Use it for your own notes, and don’t use it to store anything illegal or to attack the service or other people.',
        'Keep your password safe: anyone who has it can read your notes. If you forget it, you can reset it with a link sent to your email, when the server has email set up. Anyone who controls your inbox could do the same, so keep that secure too.',
      ]],
      ['Your content', [
        'What you write and upload stays yours. The service only processes it to store it, show it to you and give it back to you in exports.',
      ]],
      ['Limits and availability', [
        'Files can be up to 10 MB, and the server sets a storage limit per account to keep the service free.',
        'The service is provided as is, without guarantees of availability. Keep your own export of anything you can’t afford to lose.',
      ]],
      ['Leaving', [
        'You can export your data and delete your account at any time from Settings.',
      ]],
    ],
  },
};

export default function LegalPage({ doc }) {
  const { title, updated, sections } = DOCS[doc];
  useDocumentTitle(title);
  return (
    <div className="min-h-full bg-canvas">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-3xl items-center px-4 sm:px-6"><Logo to="/welcome" /></div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <Link to="/welcome" className="inline-flex items-center gap-1.5 rounded text-[13px] text-fg-3 transition-colors hover:text-fg"><ArrowLeft size={14} aria-hidden="true" />NoteSpace</Link>
        <h1 className="title-page mt-6 !text-[40px]">{title}</h1>
        <p className="mt-2 text-[13px] text-fg-3">Last updated {updated}</p>
        {sections.map(([heading, paragraphs]) => (
          <section key={heading} className="mt-10">
            <h2 className="title-note text-[22px]">{heading}</h2>
            <ul className="mt-3 space-y-3 text-[15px] leading-relaxed text-fg-2">
              {paragraphs.map((p) => <li key={p.slice(0, 40)} className="relative pl-4 before:absolute before:left-0 before:top-[0.7em] before:h-1 before:w-1 before:rounded-full before:bg-fg-4">{p}</li>)}
            </ul>
          </section>
        ))}
        <p className="mt-12 border-t border-line pt-6 text-[13px] text-fg-3">
          {doc === 'privacy' ? <Link to="/terms" className="underline underline-offset-2 hover:text-fg">Read the terms</Link> : <Link to="/privacy" className="underline underline-offset-2 hover:text-fg">Read the privacy notes</Link>}
        </p>
      </main>
    </div>
  );
}
