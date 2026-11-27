import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive, CheckSquare, CornerDownLeft, FilePlus2, FileText, Folder, Hash, Home, Keyboard, Moon, Pin, Search, Settings, Sun, Trash2,
} from 'lucide-react';
import { FolderDot, Highlight, Modal, Spinner } from './ui';
import { notesApi, errorMessage } from '../api/client';
import { useCreateNote, EMPTY_CHECKLIST } from '../hooks/useCreateNote';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { timeAgo } from '../utils/format';

function Row({ id, active, icon: Icon, leading, title, hint, query, onSelect, onHover }) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      onClick={onSelect}
      onMouseMove={onHover}
      className={`flex h-9 cursor-default items-center gap-2.5 rounded-control px-2.5 text-[13px] transition-colors duration-75 ${active ? 'bg-surface-2 text-fg' : 'text-fg-2'}`}
    >
      {leading || (Icon && <Icon size={15} className="shrink-0 text-fg-3" aria-hidden="true" />)}
      <span className="min-w-0 flex-1 truncate"><Highlight text={title} query={query} /></span>
      {hint && <span className="max-w-[40%] shrink-0 truncate text-xs text-fg-3">{hint}</span>}
      {active && <CornerDownLeft size={13} className="shrink-0 text-fg-3" aria-hidden="true" />}
    </div>
  );
}

// Ctrl/Cmd+K: find notes, jump anywhere and run common actions from the keyboard.
export default function CommandPalette({ open, onClose, onShortcuts }) {
  const navigate = useNavigate();
  const { folders, tags } = useWorkspace();
  const { theme } = useTheme();
  const { savePreferences } = useAuth();
  const { createNote } = useCreateNote();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(0);
  const requestId = useRef(0);
  const list = useRef(null);
  const q = debounced.trim();

  useEffect(() => {
    if (open) { setQuery(''); setDebounced(''); setNotes([]); setActive(0); setError(''); }
  }, [open]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 180);
    return () => clearTimeout(t);
  }, [query]);

  // Note results; superseded responses are ignored.
  useEffect(() => {
    const id = ++requestId.current;
    if (!open || !q) { setNotes([]); setLoading(false); return; }
    setLoading(true);
    notesApi.list({ view: 'all', q, limit: 8 })
      .then((page) => { if (id === requestId.current) { setNotes(page.notes); setError(''); } })
      .catch((err) => { if (id === requestId.current) setError(errorMessage(err, 'Search failed')); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
  }, [q, open]);

  const go = (to) => () => { onClose(); navigate(to); };

  const groups = useMemo(() => {
    const match = (s) => !q || s.toLowerCase().includes(q.toLowerCase());
    const actions = [
      { key: 'new', icon: FilePlus2, title: 'New note', run: () => { onClose(); createNote(); } },
      { key: 'check', icon: CheckSquare, title: 'New checklist', run: () => { onClose(); createNote({ content: EMPTY_CHECKLIST }); } },
      { key: 'theme', icon: theme === 'dark' ? Sun : Moon, title: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', run: () => { savePreferences({ theme: theme === 'dark' ? 'light' : 'dark' }); onClose(); } },
      { key: 'settings', icon: Settings, title: 'Settings', run: go('/settings') },
      { key: 'shortcuts', icon: Keyboard, title: 'Keyboard shortcuts', hint: '?', run: () => { onClose(); onShortcuts?.(); } },
    ].filter((a) => match(a.title));
    const places = [
      { key: 'home', icon: Home, title: 'Home', run: go('/') },
      { key: 'all', icon: FileText, title: 'All notes', run: go('/notes') },
      { key: 'pinned', icon: Pin, title: 'Pinned', run: go('/pinned') },
      { key: 'archive', icon: Archive, title: 'Archive', run: go('/archive') },
      { key: 'trash', icon: Trash2, title: 'Trash', run: go('/trash') },
      ...folders.map((f) => ({ key: `f${f.id}`, leading: <span className="flex w-[15px] justify-center"><FolderDot color={f.color} /></span>, title: f.name, hint: 'Folder', run: go(`/folders/${f.id}`) })),
      ...tags.map((t) => ({ key: `t${t.id}`, icon: Hash, title: t.name, hint: 'Tag', run: go(`/tags/${t.id}`) })),
    ].filter((p) => match(p.title));
    const noteRows = notes.map((n) => ({
      key: `n${n.id}`, icon: FileText, title: n.title || 'Untitled', hint: n.folder ? n.folder.name : timeAgo(n.updatedAt), run: go(`/notes/${n.id}`),
    }));
    const all = q ? [{ key: 'all-results', icon: Search, title: `See all results for “${q}”`, run: go(`/search?q=${encodeURIComponent(q)}`) }] : [];
    return [
      { label: 'Notes', rows: [...noteRows, ...all] },
      { label: 'Actions', rows: actions },
      { label: 'Go to', rows: places.slice(0, q ? 8 : 5) },
    ].filter((g) => g.rows.length);
  }, [q, notes, folders, tags, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const flat = groups.flatMap((g) => g.rows);
  useEffect(() => { setActive(0); }, [q, notes]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + flat.length) % flat.length); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      // Enter before the results catch up with typing: go straight to the full search page.
      if (query.trim() && query.trim() !== q) { onClose(); navigate(`/search?q=${encodeURIComponent(query.trim())}`); return; }
      flat[active]?.run();
    }
  };

  let index = -1;
  return (
    <Modal open={open} onClose={onClose} size="palette" label="Search and commands">
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-3.5">
        {loading ? <Spinner size={15} className="text-fg-3" /> : <Search size={16} className="shrink-0 text-fg-3" aria-hidden="true" />}
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={flat[active] ? `palette-${flat[active].key}` : undefined}
          aria-label="Search notes or type a command"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search notes or jump to…"
          className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-4 focus-visible:outline-none"
        />
        <kbd className="kbd max-sm:hidden">Esc</kbd>
      </div>
      <div ref={list} id="palette-list" role="listbox" aria-label="Results" className="max-h-[min(52vh,420px)] overflow-y-auto p-1.5">
        {error && <p className="px-2.5 py-3 text-[13px] text-danger-text" role="alert">{error}</p>}
        {groups.map((g) => (
          <div key={g.label} role="group" aria-label={g.label} className="mb-1 last:mb-0">
            <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-fg-3">{g.label}</div>
            {g.rows.map((row) => {
              index += 1;
              const i = index;
              return (
                <Row key={row.key} id={`palette-${row.key}`} active={i === active} icon={row.icon} leading={row.leading}
                  title={row.title} hint={row.hint} query={g.label !== 'Actions' && row.key !== 'all-results' ? q : ''}
                  onSelect={row.run} onHover={() => setActive(i)} />
              );
            })}
          </div>
        ))}
        {q && !loading && !groups.some((g) => g.rows.some((r) => r.key.startsWith('n'))) && (
          <p className="px-2.5 pb-1 pt-0.5 text-xs text-fg-3"><Folder size={11} className="mr-1 inline" aria-hidden="true" />No notes match — try a different word or a tag name.</p>
        )}
      </div>
    </Modal>
  );
}
