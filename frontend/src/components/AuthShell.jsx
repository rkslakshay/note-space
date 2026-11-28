import { Moon, Sun } from 'lucide-react';
import { IconButton, Logo } from './ui';
import { useTheme } from '../context/ThemeContext';

const points = [
  ['Write without friction', 'Rich text, checklists and images, saved as you type.'],
  ['Stay organised', 'Folders, tags, pins and an archive for everything else.'],
  ['Never lose a thought', 'Instant search, and a version history for every note.'],
];

// The frame shared by sign-in, sign-up and the code screens: a quiet panel beside one focused form.
export default function AuthShell({ title, subtitle, children }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <div className="flex min-h-full bg-sidebar lg:p-2">
      <aside className="hidden w-[42%] max-w-[560px] flex-col justify-between p-10 lg:flex xl:p-12">
        <Logo to="/welcome" />
        <div>
          <h2 className="title-page max-w-sm !text-[42px] !leading-[1.08]">A calm place for everything on your mind.</h2>
          <dl className="mt-9 max-w-sm space-y-4">
            {points.map(([t, text]) => (
              <div key={t}>
                <dt className="text-sm font-medium text-fg">{t}</dt>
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
          <div className="mb-8 lg:hidden"><Logo to="/welcome" /></div>
          <h1 className="title-page !text-[32px]">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm leading-relaxed text-fg-3">{subtitle}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}
