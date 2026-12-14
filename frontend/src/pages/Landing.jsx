import { Link } from 'react-router-dom';
import {
  ArrowRight, Archive, CheckCircle2, Cookie, Download, FileLock2, FolderTree, Gauge, KeyRound, LockKeyhole,
  LogOut, Moon, Paperclip, Pin, ShieldCheck, Sun, Tags, Trash2, UserX,
} from 'lucide-react';
import { FolderDot, IconButton, Logo } from '../components/ui';
import HeroPreview from '../components/landing/HeroPreview';
import { EditorDemo, HistoryDemo, PaletteDemo } from '../components/landing/Demos';
import { useReveal } from '../components/landing/useReveal';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const NAV = [['#product', 'Product'], ['#security', 'Security'], ['#pricing', 'Pricing'], ['#faq', 'FAQ']];

function Chapter({ id, number, kicker, title, children, demo, demoLabel, flip = false }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 border-t border-line py-16 sm:py-24">
      <div className={`grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 ${flip ? 'lg:[&>*:first-child]:order-2 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]' : ''}`}>
        <div data-reveal className="max-w-xl">
          <p className="flex items-baseline gap-3 text-[13px] font-medium text-accent-text">
            <span className="font-serif text-[15px] tabular-nums text-fg-3">{number}</span>{kicker}
          </p>
          <h2 id={`${id}-title`} className="title-page mt-3 !text-[34px] !leading-[1.08] sm:!text-[42px]">{title}</h2>
          <div className="mt-5 space-y-4 text-[15px] leading-relaxed text-fg-2">{children}</div>
        </div>
        <div data-reveal role="group" aria-label={demoLabel} className="h-[440px] overflow-hidden rounded-[16px] border border-line bg-surface shadow-md">
          {demo}
        </div>
      </div>
    </section>
  );
}

function Points({ items }) {
  return (
    <ul className="space-y-2.5">
      {items.map(([Icon, text]) => (
        <li key={text} className="flex gap-3"><Icon size={17} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" /><span>{text}</span></li>
      ))}
    </ul>
  );
}

// A still life of the notes list, drawn with the app's own card styles.
function OrganisePreview() {
  const cards = [
    ['Retreat planning', 'Three days by the lake, about forty people…', 'amber', 'Retreat 2027', true],
    ['Sourdough timings', 'Feed the starter at 9, bulk ferment until…', 'emerald', 'Kitchen', false],
    ['Reading list', 'The Overstory, Piranesi, A Psalm for the…', 'sky', 'Reading', false],
    ['Flat viewing checklist', 'Water pressure, afternoon light, bike…', 'rose', 'Home', false],
  ];
  return (
    <div aria-hidden="true" className="ns-ruled flex h-full flex-col bg-canvas p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="title-note mr-auto text-[22px]">All notes</span>
        <span className="inline-flex h-7 items-center gap-1.5 rounded-control bg-accent-soft px-2.5 font-medium text-accent-text"><FolderDot color="amber" />Retreat 2027</span>
        <span className="inline-flex h-7 items-center gap-1 rounded-control bg-accent-soft px-2.5 font-medium text-accent-text">#planning</span>
      </div>
      <p className="mb-3 mt-5 text-[11px] font-medium uppercase tracking-[0.08em] text-fg-3">Pinned</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map(([title, text, color, folder, pinned], i) => (
          <div key={title} className={`card flex flex-col p-4 ${i > 1 ? 'max-sm:hidden' : ''}`} style={{ minHeight: 132 }}>
            <div className="flex items-center gap-1.5">{pinned && <Pin size={12} className="fill-current text-accent-text" />}<span className="title-note truncate text-[15px]">{title}</span></div>
            <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-fg-3">{text}</p>
            <div className="mt-auto flex items-center gap-1.5 pt-3 text-[11px] text-fg-3"><FolderDot color={color} />{folder}<span className="ml-auto">2h ago</span></div>
          </div>
        ))}
      </div>
      <div className="mt-auto flex flex-wrap gap-x-5 gap-y-2 pt-5 text-xs text-fg-3">
        <span className="flex items-center gap-1.5"><Pin size={13} />Pin</span>
        <span className="flex items-center gap-1.5"><Archive size={13} />Archive</span>
        <span className="flex items-center gap-1.5"><Trash2 size={13} />Trash, with restore</span>
      </div>
    </div>
  );
}

function StoragePreview() {
  const steps = [
    ['Upload', 'An image or PDF, up to 10 MB, straight from the editor.'],
    ['Checked', 'Type confirmed from the file’s own signature, size and your storage quota checked.'],
    ['Kept private', 'Stored under your account only. Nothing in storage is ever public.'],
    ['Opened', 'Each download is checked against your session; on the cloud deployment it’s a link that expires in minutes.'],
  ];
  return (
    <div className="flex h-full flex-col bg-canvas p-5 sm:p-7">
      <ol className="relative space-y-5 border-l border-line pl-6">
        {steps.map(([title, text], i) => (
          <li key={title} className="relative">
            <span className="absolute -left-[33px] flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line-strong bg-surface text-[10px] font-semibold text-fg-2">{i + 1}</span>
            <p className="text-[14px] font-medium text-fg">{title}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-fg-3">{text}</p>
          </li>
        ))}
      </ol>
      <div className="mt-auto rounded-card border border-line bg-surface p-4 text-[12.5px]" aria-hidden="true">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-control bg-accent-soft text-accent-text"><Paperclip size={16} /></span>
          <span className="min-w-0 flex-1"><span className="block truncate font-medium text-fg">venue-floor-plan.pdf</span><span className="text-fg-3">PDF document · 2.4 MB</span></span>
          <Download size={15} className="text-fg-3" />
        </div>
      </div>
    </div>
  );
}

const SECURITY = [
  [KeyRound, 'Passwords hashed with bcrypt', 'Never stored or logged in readable form.'],
  [Cookie, 'Sessions in httpOnly cookies', 'Out of reach of page scripts, sent only to this site.'],
  [LogOut, 'Real sign-out', 'Logging out revokes the session on the server, and changing your password signs out every other device.'],
  [Gauge, 'Rate limits', 'Per address and per account, so passwords can’t be guessed at speed.'],
  [ShieldCheck, 'Cross-site protection', 'Requests from other sites are refused, and pages carry a strict Content Security Policy.'],
  [FileLock2, 'Verified, private files', 'Uploads are checked by content, and only their owner can open them.'],
];

const FAQ = [
  ['Is NoteSpace really free?', 'Yes. There are no paid plans, no trial and no card to enter. The server it runs on sets fair limits, such as file size (10 MB) and storage per account.'],
  ['Are my notes encrypted?', 'Your connection to NoteSpace is encrypted (HTTPS) and your password is hashed. Notes are stored in the server’s database and are not end-to-end encrypted, so whoever operates the server could technically access them. Don’t keep secrets here that you wouldn’t trust to a hosted service.'],
  ['Can I take my notes with me?', 'Any time. Settings → Your data downloads a ZIP with every note (including archived ones and Trash), their version history, folders, tags and your original attachment files.'],
  ['What happens if I delete my account?', 'Your account, notes, versions, folders, tags and files are deleted permanently, after you confirm with your password. It can’t be undone, so export first if you might want them.'],
  ['Does it work offline?', 'No. NoteSpace needs a connection. If it drops while you type, saving retries until it’s back, and edits that couldn’t be saved before a session ended are offered back to you after you log in.'],
  ['Is there a mobile app?', 'There’s no app to install: NoteSpace is designed to work in the browser on phones, tablets and desktops.'],
  ['Can I share notes or write with others?', 'No. NoteSpace is a personal notebook; there’s no sharing or collaboration.'],
];

export default function Landing() {
  const { user, features } = useAuth();
  const hasDemo = !user && features?.demoAccounts?.length > 0;
  const { theme, toggleTheme } = useTheme();
  const page = useReveal();
  useDocumentTitle(null);
  const primary = user ? { to: '/', label: 'Open NoteSpace' } : { to: '/register', label: 'Start writing, free' };

  return (
    <div ref={page} className="min-h-full bg-canvas text-fg">
      <a href="#main" className="sr-only z-[80] rounded-control bg-surface px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>

      <header className="sticky top-0 z-40 border-b border-line/70 bg-canvas/90 backdrop-blur-sm supports-[backdrop-filter]:bg-canvas/80">
        <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-2 px-4 sm:px-6">
          <Logo to="/welcome" />
          <nav aria-label="Sections" className="ml-6 hidden items-center gap-1 md:flex">
            {NAV.map(([href, label]) => <a key={href} href={href} className="rounded-control px-3 py-1.5 text-[13px] text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">{label}</a>)}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <IconButton label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} icon={theme === 'dark' ? Sun : Moon} onClick={toggleTheme} />
            {!user && <Link to="/login" className="btn btn-ghost btn-sm max-[380px]:hidden">Sign in</Link>}
            <Link to={primary.to} className="btn btn-primary btn-sm">{user ? 'Open app' : 'Get started'}</Link>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="outline-none">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60%_55%_at_70%_0%,color-mix(in_srgb,var(--accent)_9%,transparent),transparent_70%)]" aria-hidden="true" />
          <div className="relative mx-auto grid max-w-[1200px] items-center gap-12 px-4 pb-16 pt-14 sm:px-6 sm:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14 lg:pb-24">
            <div className="ns-rise">
              <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg-2 shadow-xs">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />A private notebook for considered work
              </p>
              <h1 className="mt-6 font-serif text-[44px] font-medium leading-[1.02] tracking-[-0.025em] text-fg sm:text-[58px] lg:text-[64px]">
                Notes with the calm of paper and the <em className="font-normal text-accent-text">memory</em> of software.
              </h1>
              <p className="mt-6 max-w-[34rem] text-[17px] leading-relaxed text-fg-2">
                A real rich-text editor, folders and tags, instant search, and a version history for every note. Saved as you type, kept private, and yours to export whenever you like.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to={primary.to} className="btn btn-primary btn-lg !h-11 !px-5 text-[15px]">{primary.label}<ArrowRight size={16} aria-hidden="true" /></Link>
                {!user && <Link to="/login" className="btn btn-secondary btn-lg !h-11 !px-5 text-[15px]">Sign in</Link>}
                {hasDemo && <Link to="/login#demo" className="btn btn-ghost btn-lg !h-11 !px-4 text-[15px]">Try a demo account</Link>}
              </div>
              <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-fg-3">
                {['No card, no trial', 'Export everything', 'Delete your account any time'].map((t) => (
                  <li key={t} className="flex items-center gap-1.5"><CheckCircle2 size={13} className="text-success" aria-hidden="true" />{t}</li>
                ))}
              </ul>
            </div>
            <div className="ns-rise [animation-delay:120ms] lg:-mr-10 xl:-mr-20">
              <HeroPreview />
            </div>
          </div>
        </section>

        {/* What it is, in facts rather than slogans */}
        <section aria-label="At a glance" className="border-y border-line bg-sidebar/60">
          <dl className="mx-auto grid max-w-[1200px] grid-cols-2 gap-px px-4 sm:px-6 lg:grid-cols-4">
            {[['Saves as you type', 'and never overwrites a newer edit'], ['Up to 50 versions', 'kept for every note'], ['One ZIP', 'holds everything you’ve written'], ['Any screen', 'from a phone to a wide desktop']].map(([a, b]) => (
              <div key={a} className="py-6 pr-4">
                <dt className="font-serif text-[20px] leading-tight text-fg sm:text-[22px]">{a}</dt>
                <dd className="mt-1 text-[13px] text-fg-3">{b}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div id="product" className="mx-auto max-w-[1200px] scroll-mt-14 px-4 sm:px-6">
          <Chapter id="write" number="01" kicker="Write" title="An editor that stays out of the way." demo={<EditorDemo />} demoLabel="Editor demo">
            <p>Headings, lists, checklists, quotes, code and links, with a formatting dock that floats under your text and keyboard shortcuts for everything. Paste or drop an image and it lands in the note.</p>
            <p>Every keystroke is saved within a second. If the same note changes in another tab, NoteSpace stops and tells you, instead of quietly overwriting it.</p>
          </Chapter>

          <Chapter id="organise" number="02" kicker="Organise" title="Folders for places. Tags for threads." demo={<OrganisePreview />} demoLabel="Notes list preview" flip>
            <Points items={[
              [FolderTree, 'Coloured folders, and as many tags per note as you like.'],
              [Pin, 'Pin what matters, archive what’s done, and filter by folder and tag at once.'],
              [Trash2, 'Deleted notes wait in Trash until you restore them or empty it.'],
              [Tags, 'Grid or list, grouped by today, this week and earlier.'],
            ]} />
          </Chapter>

          <Chapter id="find" number="03" kicker="Find" title="Everything, one keystroke away." demo={<PaletteDemo />} demoLabel="Command palette demo">
            <p>Press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd> anywhere to search titles, note text and tags, jump to any folder, or start a new note. Matches are highlighted, and the full search page shows every result.</p>
            <p className="text-[13px] text-fg-3">Try it: the panel searches a set of sample notes.</p>
          </Chapter>

          <Chapter id="remember" number="04" kicker="Remember" title="Every note keeps its past." demo={<HistoryDemo />} demoLabel="Version history demo" flip>
            <p>While you write, NoteSpace keeps earlier versions of each note. Open the history to read any of them, see exactly which lines changed, and restore one.</p>
            <p>Restoring is safe: the text you replace becomes a version too, and if the note changed somewhere else in the meantime, nothing is overwritten.</p>
          </Chapter>

          <Chapter id="files" number="05" kicker="Files" title="Attachments that stay yours." demo={<StoragePreview />} demoLabel="How attachments are stored">
            <p>Add images and PDFs to any note. They’re checked on the way in and kept in private storage that belongs to NoteSpace, not to a shared folder or a public link.</p>
            <p className="text-[13px] text-fg-3">NoteSpace keeps your files in its own storage. It doesn’t connect to Google Drive or OneDrive.</p>
          </Chapter>
        </div>

        {/* Security */}
        <section id="security" aria-labelledby="security-title" className="scroll-mt-14 bg-sidebar py-20 sm:py-28">
          <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div data-reveal className="max-w-2xl">
              <p className="text-[13px] font-medium text-accent-text">Security and privacy</p>
              <h2 id="security-title" className="title-page mt-3 !text-[34px] !leading-[1.08] sm:!text-[42px]">Built to keep your notes between you and the page.</h2>
              <p className="mt-5 text-[15px] leading-relaxed text-fg-2">No ads and no analytics. These protections are in the code, not in a promise.</p>
            </div>
            <div className="mt-12 grid gap-px overflow-hidden rounded-[16px] border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
              {SECURITY.map(([Icon, title, text]) => (
                <div key={title} data-reveal className="bg-canvas p-6">
                  <Icon size={20} className="text-accent-text" aria-hidden="true" />
                  <h3 className="mt-4 text-[15px] font-medium text-fg">{title}</h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-3">{text}</p>
                </div>
              ))}
            </div>
            <div data-reveal className="mt-6 grid gap-6 rounded-[16px] border border-line bg-canvas p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <h3 className="title-note flex items-center gap-2 text-[22px]"><Download size={19} className="text-accent-text" aria-hidden="true" />Your data, in your hands</h3>
                <p className="mt-2 text-[14px] leading-relaxed text-fg-2">Download everything as one ZIP: plain JSON you can read or move elsewhere, with your original files beside it.</p>
                <p className="mt-4 flex items-start gap-2 text-[14px] leading-relaxed text-fg-2"><UserX size={17} className="mt-0.5 shrink-0 text-fg-3" aria-hidden="true" />Delete your account and every note, version and file goes with it, after you confirm with your password.</p>
              </div>
              <pre className="overflow-x-auto rounded-card bg-[#1f1c18] p-4 font-mono text-[12.5px] leading-6 text-[#eeebe6]" aria-label="Contents of an export">
{`notespace-export/
  manifest.json     what's inside, and when
  notes.json        every note, archived & trash too
  versions.json     the history of each note
  folders.json
  tags.json
  attachments/      your original files`}
              </pre>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-14 py-20 sm:py-28">
          <div className="mx-auto grid max-w-[1200px] items-center gap-12 px-4 sm:px-6 lg:grid-cols-2">
            <div data-reveal>
              <p className="text-[13px] font-medium text-accent-text">Pricing</p>
              <h2 id="pricing-title" className="title-page mt-3 !text-[34px] !leading-[1.08] sm:!text-[42px]">Free. Not free for now: just free.</h2>
              <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-fg-2">There’s one plan and it costs nothing. No upgrade screens, no locked features, no card on file.</p>
            </div>
            <div data-reveal className="rounded-[18px] border border-line bg-surface p-7 shadow-md sm:p-9">
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="title-note text-[24px]">NoteSpace</h3>
                <p><span className="font-serif text-[44px] leading-none">$0</span><span className="ml-1 text-sm text-fg-3">forever</span></p>
              </div>
              <ul className="mt-6 grid gap-2.5 text-[14px] text-fg-2 sm:grid-cols-2">
                {['Unlimited notes', 'Folders, tags, pins', 'Search and command palette', 'Version history and restore', 'Images and PDFs, 10 MB each', 'Full export as a ZIP', 'Light, dark and system themes', 'Phone, tablet and desktop'].map((f) => (
                  <li key={f} className="flex gap-2"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" aria-hidden="true" />{f}</li>
                ))}
              </ul>
              <Link to={primary.to} className="btn btn-primary btn-lg mt-8 w-full !h-11 text-[15px]">{primary.label}</Link>
              <p className="mt-3 text-center text-xs text-fg-3">Storage per account is set by the server, to keep the service free for everyone.</p>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" aria-labelledby="faq-title" className="scroll-mt-14 border-t border-line py-20 sm:py-28">
          <div className="mx-auto grid max-w-[1200px] gap-10 px-4 sm:px-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
            <div data-reveal>
              <h2 id="faq-title" className="title-page !text-[34px] !leading-[1.08] sm:!text-[42px]">Questions, answered plainly.</h2>
              <p className="mt-4 text-[15px] text-fg-2">Including the ones about what NoteSpace doesn’t do.</p>
            </div>
            <div data-reveal className="divide-y divide-line border-y border-line">
              {FAQ.map(([q, a]) => (
                <details key={q} className="group py-1">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-control py-4 text-[16px] font-medium text-fg [&::-webkit-details-marker]:hidden">
                    {q}
                    <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line-strong text-fg-3 transition-transform duration-200 group-open:rotate-45">+</span>
                  </summary>
                  <p className="pb-5 pr-10 text-[14.5px] leading-relaxed text-fg-2">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final call to action */}
        <section className="px-4 pb-20 sm:px-6 sm:pb-28">
          <div data-reveal className="ns-ruled mx-auto max-w-[1200px] overflow-hidden rounded-[22px] border border-line bg-sidebar px-6 py-16 text-center sm:px-12 sm:py-20">
            <LockKeyhole size={22} className="mx-auto text-accent-text" aria-hidden="true" />
            <h2 className="mx-auto mt-5 max-w-2xl font-serif text-[36px] font-medium leading-[1.06] tracking-[-0.02em] sm:text-[48px]">A quiet place for everything on your mind.</h2>
            <p className="mx-auto mt-4 max-w-md text-[15px] text-fg-2">It takes a name, an email and a password. Your first note is a click away.</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link to={primary.to} className="btn btn-primary btn-lg !h-11 !px-5 text-[15px]">{primary.label}<ArrowRight size={16} aria-hidden="true" /></Link>
              {!user && <Link to="/login" className="btn btn-secondary btn-lg !h-11 !px-5 text-[15px]">I have an account</Link>}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-sidebar">
        <div className="mx-auto grid max-w-[1200px] gap-10 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-[2fr_1fr_1fr_1fr]">
          <div>
            <Logo to="/welcome" />
            <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-fg-3">A calm, private notebook with a memory. Free to use, free to leave.</p>
          </div>
          {[
            ['Product', [['#write', 'Editor'], ['#find', 'Search'], ['#remember', 'Version history'], ['#pricing', 'Pricing']]],
            ['Account', user ? [['/', 'Open NoteSpace'], ['/settings', 'Settings']] : [['/register', 'Create account'], ['/login', 'Sign in']]],
            ['Legal', [['/privacy', 'Privacy'], ['/terms', 'Terms'], ['#security', 'Security']]],
          ].map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <p className="text-[13px] font-medium text-fg">{title}</p>
              <ul className="mt-3 space-y-2 text-[13px]">
                {links.map(([to, label]) => (
                  <li key={label}>
                    {to.startsWith('#')
                      ? <a href={to} className="rounded text-fg-3 transition-colors hover:text-fg">{label}</a>
                      : <Link to={to} className="rounded text-fg-3 transition-colors hover:text-fg">{label}</Link>}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mx-auto max-w-[1200px] border-t border-line px-4 py-5 text-xs text-fg-3 sm:px-6">© {new Date().getFullYear()} NoteSpace</div>
      </footer>
    </div>
  );
}

