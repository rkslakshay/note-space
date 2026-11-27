import { useEffect, useState } from 'react';
import { Archive, FileText, Hash, History, Home, Pin, Search, Trash2 } from 'lucide-react';
import { FolderDot } from '../ui';

// What is typed into the preview, one line after another. Purely illustrative: this is the real
// editor's typography (the .tiptap styles), not a recording.
const LINES = ['Book the venue for the 14th', 'Draft the welcome talk', 'Collect dietary notes'];
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function useTypewriter() {
  const [state, setState] = useState(() => (reduceMotion()
    ? { line: LINES.length, chars: 0, status: 'Saved' }
    : { line: 0, chars: 0, status: 'Saved' }));
  useEffect(() => {
    if (reduceMotion()) return undefined;
    let timer;
    const tick = () => setState((s) => {
      if (s.line >= LINES.length) {
        timer = setTimeout(() => setState({ line: 0, chars: 0, status: 'Saved' }), 4200);
        return { ...s, status: 'Saved' };
      }
      const text = LINES[s.line];
      if (s.chars < text.length) {
        timer = setTimeout(tick, 38 + Math.random() * 60);
        return { ...s, chars: s.chars + 1, status: 'Editing…' };
      }
      timer = setTimeout(tick, 650);
      return { line: s.line + 1, chars: 0, status: 'Saving…' };
    });
    timer = setTimeout(tick, 900);
    return () => clearTimeout(timer);
  }, []);
  return state;
}

const nav = [[Home, 'Home'], [FileText, 'All notes', true], [Pin, 'Pinned']];
const folders = [['amber', 'Retreat 2027', 6], ['sky', 'Reading', 12], ['emerald', 'Kitchen', 4]];

export default function HeroPreview() {
  const { line, chars, status } = useTypewriter();
  const statusDot = status === 'Saved' ? 'bg-success' : status === 'Saving…' ? 'bg-fg-3' : 'bg-fg-4';
  return (
    <div aria-hidden="true" className="relative select-none">
      <div className="overflow-hidden rounded-[18px] border border-line bg-sidebar shadow-lg">
        {/* Window chrome */}
        <div className="flex h-9 items-center gap-1.5 border-b border-line px-3.5">
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          <span className="h-2.5 w-2.5 rounded-full bg-line-strong" />
          <span className="mx-auto rounded-md bg-surface-2 px-3 py-0.5 text-[11px] text-fg-3">notespace / Retreat 2027</span>
        </div>
        <div className="flex h-[388px] sm:h-[420px]">
          {/* Sidebar, as in the app */}
          <div className="hidden w-[188px] shrink-0 flex-col p-2.5 text-[12px] md:flex">
            <div className="mb-2 flex h-7 items-center gap-2 rounded-control px-2 text-fg-3"><Search size={13} /> Search <span className="ml-auto text-[10px]">Ctrl K</span></div>
            {nav.map(([Icon, label, active]) => (
              <div key={label} className={`flex h-7 items-center gap-2 rounded-control px-2 ${active ? 'bg-canvas font-medium text-fg shadow-xs' : 'text-fg-2'}`}>
                <Icon size={13} className={active ? 'text-accent-text' : 'text-fg-3'} /> {label}
              </div>
            ))}
            <p className="mb-1 mt-4 px-2 text-[11px] font-medium text-fg-3">Folders</p>
            {folders.map(([color, name, count]) => (
              <div key={name} className="flex h-7 items-center gap-2 rounded-control px-2 text-fg-2">
                <span className="flex w-3.5 justify-center"><FolderDot color={color} /></span>{name}<span className="ml-auto text-[11px] text-fg-3">{count}</span>
              </div>
            ))}
            <p className="mb-1 mt-4 px-2 text-[11px] font-medium text-fg-3">Tags</p>
            {['planning', 'people'].map((t) => (
              <div key={t} className="flex h-7 items-center gap-2 rounded-control px-2 text-fg-2"><Hash size={12} className="text-fg-3" />{t}</div>
            ))}
            <div className="mt-auto space-y-px text-fg-2">
              <div className="flex h-7 items-center gap-2 px-2"><Archive size={13} className="text-fg-3" />Archive</div>
              <div className="flex h-7 items-center gap-2 px-2"><Trash2 size={13} className="text-fg-3" />Trash</div>
            </div>
          </div>

          {/* The sheet with an open note */}
          <div className="m-0 flex min-w-0 flex-1 flex-col bg-canvas md:my-2 md:mr-2 md:rounded-card md:shadow-sheet">
            <div className="flex h-10 shrink-0 items-center gap-2 px-4 text-[11.5px] text-fg-3">
              <FolderDot color="amber" /> <span className="text-fg-2">Retreat 2027</span>
              <span className="ml-auto flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full transition-colors ${statusDot}`} />{status}</span>
              <History size={13} className="ml-2" />
            </div>
            <div className="min-h-0 flex-1 overflow-hidden px-6 pt-3 sm:px-10">
              <h3 className="title-note text-[26px] leading-tight sm:text-[30px]">Retreat planning</h3>
              <p className="mt-2 text-[11px] text-fg-3">Edited just now · <span className="rounded bg-surface-2 px-1.5 py-0.5">#planning</span></p>
              <div className="tiptap mt-5 !min-h-0 !text-[14.5px]">
                <p>Three days by the lake, about <strong>forty people</strong>. Keep it simple and leave room for long walks.</p>
                <h3>This week</h3>
                <ul data-type="taskList">
                  {LINES.map((text, i) => {
                    if (i > line) return null;
                    const done = i < line;
                    const shown = done ? text : text.slice(0, chars);
                    return (
                      <li key={text} data-checked={i === 0 && done ? 'true' : 'false'}>
                        <label><input type="checkbox" readOnly tabIndex={-1} checked={i === 0 && done} /></label>
                        <div><p>{shown}{i === line && <span className="ns-caret" />}</p></div>
                      </li>
                    );
                  })}
                </ul>
                <blockquote>“Notes are for thinking, not filing.”</blockquote>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
