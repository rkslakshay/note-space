import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, FileText, RotateCcw, Search } from 'lucide-react';
import { FolderDot, Highlight, Spinner } from '../ui';
import { diffLines, htmlToLines } from '../../utils/diff';

// The real editor (Tiptap), loaded only when its demo scrolls near, so the landing page stays light.
const RichEditor = lazy(() => import('../editor/RichEditor'));

const DEMO_NOTE = `<h2>Try the editor</h2><p>Select some text to format it, or use the toolbar below. <strong>Bold</strong>, <em>italic</em>, <code>code</code>, links, lists and checklists all work.</p><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><p>Write the first draft</p></li><li data-checked="false" data-type="taskItem"><p>Tick this box</p></li></ul><blockquote><p>This is the editor you write in after signing up.</p></blockquote>`;

export function EditorDemo() {
  const box = useRef(null);
  const [load, setLoad] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!('IntersectionObserver' in window)) { setLoad(true); return undefined; }
    const observer = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setLoad(true); observer.disconnect(); } }, { rootMargin: '300px' });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-fg-3">
        <span className="font-medium text-fg-2">Live editor</span>
        <span>Demo · nothing here is saved</span>
      </div>
      <div className="ns-demo relative min-h-0 flex-1 overflow-y-auto px-5 pt-5 sm:px-7">
        {load ? (
          <Suspense fallback={<div className="flex h-60 items-center justify-center text-fg-3"><Spinner /></div>}>
            <RichEditor content={DEMO_NOTE} onChange={() => {}} onUploadImage={async () => { setNote('Images and PDFs upload to your private storage once you have an account.'); return null; }} />
          </Suspense>
        ) : <div className="h-60" />}
      </div>
      {note && <p role="status" className="border-t border-line px-4 py-2 text-xs text-fg-2">{note}</p>}
    </div>
  );
}

const SAMPLE_NOTES = [
  { title: 'Retreat planning', folder: ['amber', 'Retreat 2027'], text: 'Three days by the lake, about forty people.' },
  { title: 'Sourdough timings', folder: ['emerald', 'Kitchen'], text: 'Feed the starter at 9, bulk ferment until doubled.' },
  { title: 'Reading list', folder: ['sky', 'Reading'], text: 'The Overstory, Piranesi, A Psalm for the Wild-Built.' },
  { title: 'Quarterly review notes', folder: ['violet', 'Work'], text: 'Shipped search; next: version history and exports.' },
  { title: 'Flat viewing checklist', folder: ['rose', 'Home'], text: 'Water pressure, light in the afternoon, bike storage.' },
  { title: 'Gift ideas', folder: null, text: 'A good fountain pen, a pottery class, tickets to the lake.' },
];

export function PaletteDemo() {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [opened, setOpened] = useState(null);
  const q = query.trim().toLowerCase();
  const results = useMemo(() => SAMPLE_NOTES.filter((n) => !q || `${n.title} ${n.text}`.toLowerCase().includes(q)), [q]);
  useEffect(() => { setActive(0); }, [q]);
  const onKeyDown = (e) => {
    if (!results.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % results.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + results.length) % results.length); }
    if (e.key === 'Enter') { e.preventDefault(); setOpened(results[active]); }
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
        <Search size={16} className="shrink-0 text-fg-3" aria-hidden="true" />
        <input
          value={query} onChange={(e) => { setQuery(e.target.value); setOpened(null); }} onKeyDown={onKeyDown}
          role="combobox" aria-expanded="true" aria-controls="demo-palette-list" aria-label="Search the sample notes"
          aria-activedescendant={results[active] ? `demo-palette-${active}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-4 focus-visible:outline-none" placeholder="Search notes…"
        />
        <kbd className="kbd max-sm:hidden">↑↓ ↵</kbd>
      </div>
      <div id="demo-palette-list" role="listbox" aria-label="Sample notes" className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <p className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-fg-3">Notes</p>
        {results.map((n, i) => (
          <div key={n.title} id={`demo-palette-${i}`} role="option" aria-selected={i === active} onMouseMove={() => setActive(i)} onClick={() => setOpened(n)}
            className={`flex cursor-default items-center gap-2.5 rounded-control px-2.5 py-2 text-[13px] ${i === active ? 'bg-surface-2 text-fg' : 'text-fg-2'}`}>
            <FileText size={15} className="shrink-0 text-fg-3" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate"><Highlight text={n.title} query={q} /></span>
              <span className="block truncate text-xs text-fg-3"><Highlight text={n.text} query={q} /></span>
            </span>
            {n.folder && <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-3 max-sm:hidden"><FolderDot color={n.folder[0]} />{n.folder[1]}</span>}
            {i === active && <CornerDownLeft size={13} className="shrink-0 text-fg-3" aria-hidden="true" />}
          </div>
        ))}
        {!results.length && <p className="px-2.5 py-3 text-[13px] text-fg-3">No notes match “{query}”. Search covers titles, text and tags.</p>}
      </div>
      <div role="status" className="min-h-10 border-t border-line px-4 py-2.5 text-xs text-fg-3">
        {opened ? <>Opening <span className="font-medium text-fg">{opened.title}</span>: in the app, Enter takes you straight to the note.</> : 'Try typing “lake”, then use the arrow keys and Enter.'}
      </div>
    </div>
  );
}

const VERSIONS = [
  { label: 'Today, 09:12', html: '<h3>Retreat budget</h3><p>Venue: 4,200</p><p>Food: 1,900</p><p>Coach: 600</p><p>Total: 6,700</p>' },
  { label: 'Yesterday, 18:40', html: '<h3>Retreat budget</h3><p>Venue: 4,800</p><p>Food: 1,900</p><p>Total: 6,700</p>' },
  { label: 'Mon, 11:05', html: '<h3>Retreat budget</h3><p>Venue: 4,800</p><p>Food: 1,500</p><p>Total: 6,300</p>' },
];

export function HistoryDemo() {
  const [current, setCurrent] = useState(VERSIONS[0].html);
  const [selected, setSelected] = useState(2);
  const [restored, setRestored] = useState(null);
  const lines = useMemo(() => diffLines(htmlToLines(VERSIONS[selected].html), htmlToLines(current)), [selected, current]);
  const changes = lines.filter((l) => l.type !== 'same').length;
  return (
    <div className="flex h-full flex-col sm:flex-row">
      <div className="shrink-0 border-b border-line p-2 sm:w-48 sm:border-b-0 sm:border-r" role="radiogroup" aria-label="Versions">
        <p className="px-2 pb-1.5 pt-1 text-[11px] font-medium text-fg-3">Versions</p>
        <div className="flex gap-1 overflow-x-auto sm:block sm:space-y-0.5">
          {VERSIONS.map((v, i) => (
            <button key={v.label} type="button" role="radio" aria-checked={selected === i} onClick={() => { setSelected(i); setRestored(null); }}
              className={`shrink-0 rounded-control px-2.5 py-1.5 text-left text-[12.5px] transition-colors sm:block sm:w-full ${selected === i ? 'bg-surface-2 font-medium text-fg' : 'text-fg-2 hover:bg-surface-2'}`}>
              {i === 0 ? 'Current' : v.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-xs text-fg-3">
          <span>{selected === 0 ? 'The note as it is now' : `${changes} line${changes === 1 ? '' : 's'} differ from the current note`}</span>
          {selected > 0 && (
            <button type="button" className="btn btn-secondary btn-sm ml-auto" onClick={() => { setCurrent(VERSIONS[selected].html); setRestored(VERSIONS[selected].label); setSelected(0); }}>
              <RotateCcw size={13} aria-hidden="true" /> Restore
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 font-mono text-[12.5px] leading-6">
          {lines.map((l, i) => (
            <div key={i} className={`rounded px-2 ${l.type === 'added' ? 'bg-success-soft text-success-text' : l.type === 'removed' ? 'bg-danger-soft text-danger-text line-through decoration-1' : 'text-fg-2'}`}>
              <span aria-hidden="true" className="mr-2 inline-block w-2 opacity-70">{l.type === 'added' ? '+' : l.type === 'removed' ? '−' : ''}</span>
              <span className="sr-only">{l.type === 'added' ? 'Added: ' : l.type === 'removed' ? 'Removed: ' : ''}</span>{l.text}
            </div>
          ))}
        </div>
        <p role="status" className="min-h-9 border-t border-line px-4 py-2 text-xs text-fg-3">
          {restored ? `Restored “${restored}”. In the app, the text you replaced is kept as a version too.` : 'Pick a version to compare it with the current note.'}
        </p>
      </div>
    </div>
  );
}

