import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Archive, ArrowRight, CalendarDays, CheckSquare, LayoutTemplate, FileText, Folder, FolderPlus, Hash, NotebookPen, Paperclip, Pin, Plus, Search, Trash2,
} from 'lucide-react';
import {
  Button, EmptyState, FolderDot, NoteListSkeleton, Notice,
} from '../components/ui';
import { NoteList } from '../components/NoteCard';
import TopBar from '../components/TopBar';
import FolderDialog from '../components/FolderDialog';
import { todayKey } from '../utils/dates';
import { api, errorMessage, notesApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLayout } from '../context/LayoutContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNoteActions } from '../hooks/useNoteActions';
import { useCreateNote, EMPTY_CHECKLIST } from '../hooks/useCreateNote';
import { timeAgo } from '../utils/format';

// Loaded only when the picker is first opened, so the dashboard bundle stays small.
const TemplateDialog = lazy(() => import('../components/TemplateDialog'));

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function SectionHeading({ title, to }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h2 className="label-section">{title}</h2>
      {to && (
        <Link to={to} className="group/link -my-1 flex items-center gap-1 rounded py-1 text-[12.5px] text-fg-3 transition-colors hover:text-fg">
          View all <ArrowRight size={12} className="transition-transform duration-150 group-hover/link:translate-x-0.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}

// The note you were last working on: the fastest way back into your writing.
function ContinueCard({ note }) {
  const lines = (note.excerpt || '').split('\n').filter(Boolean);
  return (
    <Link to={`/notes/${note.id}`}
      className="group block rounded-card border border-line bg-surface p-5 transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-sm sm:p-6">
      <div className="flex items-center gap-1.5 text-xs text-fg-3">
        <span className="font-medium text-accent-text">Continue writing</span>
        <span aria-hidden="true">·</span>
        <span>Edited {timeAgo(note.updatedAt)}</span>
        {note.folder && (
          <span className="flex min-w-0 items-center gap-1.5 max-sm:hidden">
            <span aria-hidden="true">·</span><FolderDot color={note.folder.color} className="!h-1.5 !w-1.5" /><span className="truncate">{note.folder.name}</span>
          </span>
        )}
      </div>
      <h2 className={`title-note mt-2 line-clamp-2 text-[26px] leading-[1.2] [overflow-wrap:anywhere] ${note.title ? '' : '!text-fg-3'}`}>{note.title || 'Untitled'}</h2>
      {lines.length > 0 && (
        <p className="mt-2 line-clamp-3 max-w-[60ch] text-sm leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{lines.join(' · ')}</p>
      )}
      <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-fg-2 transition-colors group-hover:text-fg">
        Open note <ArrowRight size={13} className="transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
      </span>
    </Link>
  );
}

// Counts at a glance; each tile with a page of its own links to it.
function Overview({ stats }) {
  const tiles = [
    { icon: FileText, label: 'Notes', value: stats.notes, to: '/notes' },
    { icon: Pin, label: 'Pinned', value: stats.pinned, to: '/pinned' },
    { icon: Folder, label: 'Folders', value: stats.folders },
    { icon: Hash, label: 'Tags', value: stats.tags },
    { icon: Archive, label: 'Archived', value: stats.archived, to: '/archive' },
    { icon: Trash2, label: 'In Trash', value: stats.trash, to: '/trash' },
  ];
  return (
    <section aria-label="Overview" className="mt-8">
      <ul className="grid grid-cols-3 gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-6">
        {tiles.map(({ icon: Icon, label, value, to }) => {
          const body = (
            <>
              <span className="flex items-center gap-1.5 text-xs text-fg-3"><Icon size={13} aria-hidden="true" />{label}</span>
              <span className="mt-1 block font-serif text-[26px] leading-none tabular-nums text-fg">{value}</span>
            </>
          );
          return (
            <li key={label} className="bg-surface">
              {to
                ? <Link to={to} className="block h-full px-4 py-3.5 transition-colors duration-100 hover:bg-surface-2 focus-visible:outline-offset-[-2px]" aria-label={`${label}: ${value}`}>{body}</Link>
                : <div className="h-full px-4 py-3.5">{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PinnedLink({ note }) {
  return (
    <li>
      <Link to={`/notes/${note.id}`} className="-mx-2 flex items-start gap-2 rounded-control px-2 py-1.5 transition-colors duration-100 hover:bg-surface-2">
        <Pin size={12} className="mt-1 shrink-0 fill-current text-accent-text" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`title-note block truncate text-[14.5px] leading-snug ${note.title ? '' : '!text-fg-3'}`}>{note.title || 'Untitled'}</span>
          <span className="flex items-center gap-1 text-xs text-fg-3">
            {timeAgo(note.updatedAt)}
            {note.attachmentCount > 0 && <><span aria-hidden="true">·</span><Paperclip size={10} aria-hidden="true" />{note.attachmentCount}</>}
          </span>
        </span>
      </Link>
    </li>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { openPalette } = useLayout();
  const { folders } = useWorkspace();
  const { createNote, creating } = useCreateNote();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [folderOpen, setFolderOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [openingToday, setOpeningToday] = useState(false);
  const navigate = useNavigate();
  useDocumentTitle('Home');

  // Opens (or starts) today's daily note, in the user's own time zone.
  const openToday = async () => {
    setOpeningToday(true);
    try {
      const { note, created } = await notesApi.openDaily(todayKey());
      navigate(`/notes/${note.id}`, { state: { isNew: created } });
    } catch (err) {
      setError(errorMessage(err, 'Could not open today’s note'));
      setOpeningToday(false);
    }
  };

  const load = useCallback(() => {
    api.get('/dashboard').then((r) => { setData(r.data); setError(''); }).catch((err) => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);
  const actions = useNoteActions(load);

  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const isEmpty = data && data.stats.notes === 0 && data.stats.archived === 0;
  const [latest, ...others] = data?.recent ?? [];
  const recent = others.filter((n) => !n.isPinned); // pinned notes have their own list

  return (
    <>
      <TopBar crumbs={[{ label: 'Home' }]} hideNewNote />
      <div className="mx-auto max-w-[1040px] px-4 pb-20 pt-4 sm:px-8 lg:pt-8">
        <header>
          <p className="text-[13px] text-fg-3">{today}</p>
          <h1 className="title-page mt-1 !text-[32px] sm:!text-[36px]">{greeting()}, {user?.name?.split(' ')[0]}</h1>
          {data && !isEmpty && (
            <p className="mt-1.5 text-sm text-fg-3">
              {plural(data.stats.notes, 'note')} in {plural(data.stats.folders, 'folder')}
              {data.stats.pinned > 0 && ` · ${data.stats.pinned} pinned`}
            </p>
          )}
        </header>

        <button type="button" onClick={openPalette}
          className="mt-6 flex h-11 w-full items-center gap-3 rounded-card border border-line-strong/70 bg-surface px-3.5 text-left text-[15px] text-fg-3 transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-sm">
          <Search size={16} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">Search notes or jump to…</span>
          <kbd className="kbd max-sm:hidden">Ctrl K</kbd>
        </button>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <Button variant="primary" size="sm" icon={Plus} loading={creating} onClick={() => createNote()}>New note</Button>
          <Button variant="ghost" size="sm" icon={CheckSquare} disabled={creating} onClick={() => createNote({ content: EMPTY_CHECKLIST })}>Checklist</Button>
          <Button variant="ghost" size="sm" icon={CalendarDays} loading={openingToday} disabled={creating} onClick={openToday}>Today’s note</Button>
          <Button variant="ghost" size="sm" icon={LayoutTemplate} disabled={creating} onClick={() => setTemplatesOpen(true)}>Template</Button>
          <Button variant="ghost" size="sm" icon={FolderPlus} onClick={() => setFolderOpen(true)}>Folder</Button>
        </div>
        {templatesOpen && <Suspense fallback={null}><TemplateDialog open onClose={() => setTemplatesOpen(false)} /></Suspense>}

        {error && (
          <Notice className="mt-6" action={<Button size="sm" onClick={load}>Try again</Button>}>{error}</Notice>
        )}

        {!data && !error && (
          <div className="mt-9" aria-hidden="true">
            <div className="skeleton h-44 rounded-card" />
            <div className="mt-8"><NoteListSkeleton count={4} /></div>
          </div>
        )}

        {data && !isEmpty && <Overview stats={data.stats} />}

        {isEmpty && (
          <EmptyState icon={NotebookPen} title="Your space is ready"
            message="Capture ideas, checklists and meeting notes. Everything saves automatically as you type."
            action={<Button variant="primary" icon={Plus} onClick={() => createNote()}>Write your first note</Button>} />
        )}

        {data && !isEmpty && (
          <div className="mt-8 grid gap-x-12 gap-y-9 lg:grid-cols-[minmax(0,1fr)_240px]">
            <div className="min-w-0 space-y-8">
              {latest
                ? <ContinueCard note={latest} />
                : <p className="rounded-card border border-dashed border-line-strong px-4 py-6 text-center text-[13px] text-fg-3">All your notes are archived.</p>}
              {recent.length > 0 && (
                <section aria-labelledby="recent-heading">
                  <div id="recent-heading"><SectionHeading title="Recently edited" to="/notes" /></div>
                  <NoteList compact notes={recent} actions={actions} />
                </section>
              )}
            </div>

            <aside className="min-w-0 space-y-8" aria-label="Pinned notes and folders">
              {data.pinned.length > 0 && (
                <section>
                  <SectionHeading title="Pinned" to="/pinned" />
                  <ul className="space-y-px">{data.pinned.map((n) => <PinnedLink key={n.id} note={n} />)}</ul>
                </section>
              )}
              {folders.length > 0 && (
                <section>
                  <SectionHeading title="Folders" />
                  <ul className="space-y-px">
                    {folders.map((f) => (
                      <li key={f.id}>
                        <Link to={`/folders/${f.id}`} className="-mx-2 flex h-8 items-center gap-2.5 rounded-control px-2 text-[13px] text-fg-2 transition-colors duration-100 hover:bg-surface-2 hover:text-fg">
                          <FolderDot color={f.color} />
                          <span className="min-w-0 flex-1 truncate">{f.name}</span>
                          <span className="text-xs tabular-nums text-fg-3">{f.noteCount}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </aside>
          </div>
        )}
      </div>
      <FolderDialog open={folderOpen} folder={null} onClose={() => setFolderOpen(false)} />
    </>
  );
}
