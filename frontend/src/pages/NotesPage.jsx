import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Archive, ArrowDownUp, FileText, Folder, Hash, LayoutGrid, List, ListChecks, ListFilter, MoreHorizontal, Pencil, Pin, Plus, Search, Trash2, X,
} from 'lucide-react';
import {
  Button, EmptyState, FolderDot, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, NoteGridSkeleton, NoteListSkeleton, Notice, Tooltip,
} from '../components/ui';
import { NoteGrid, NoteList } from '../components/NoteCard';
import TopBar from '../components/TopBar';
import FolderDialog from '../components/FolderDialog';
import { notesApi, foldersApi, errorMessage } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNoteActions } from '../hooks/useNoteActions';
import { useCreateNote } from '../hooks/useCreateNote';
import { useAuth, useNotesView } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import { useNoteSelection } from '../hooks/useNoteSelection';
import BulkBar from '../components/BulkBar';
import { useWorkspace } from '../context/WorkspaceContext';
import { groupByRecency } from '../utils/format';

function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

const PAGE_SIZE = 60;
const SORTS = { updated: 'Last modified', created: 'Date created', title: 'Title' };
const NO_FILTER = { folderId: null, tagId: null };

function ViewToggle({ value, onChange }) {
  const options = [{ v: 'grid', icon: LayoutGrid, label: 'Grid view' }, { v: 'list', icon: List, label: 'List view' }];
  return (
    <div className="flex h-8 rounded-control bg-surface-2 p-0.5" role="radiogroup" aria-label="Layout">
      {options.map(({ v, icon: Icon, label }) => (
        <Tooltip key={v} label={label}>
          <button type="button" role="radio" aria-checked={value === v} aria-label={label} onClick={() => onChange(v)}
            className={`flex w-7 items-center justify-center rounded-md transition-[background-color,color,box-shadow] duration-100 ${value === v ? 'bg-surface text-fg shadow-xs' : 'text-fg-3 hover:text-fg'}`}>
            <Icon size={14} aria-hidden="true" />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

// A removable pill showing an active filter.
function FilterChip({ icon: Icon, leading, label, onRemove }) {
  return (
    <span className="inline-flex h-7 max-w-[16rem] items-center gap-1.5 rounded-control bg-accent-soft pl-2 pr-1 text-xs font-medium text-accent-text">
      {leading || <Icon size={12} aria-hidden="true" />}
      <span className="truncate">{label}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove filter ${label}`} className="flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-accent-text/15"><X size={12} /></button>
    </span>
  );
}

export default function NotesPage({ kind }) {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { folders, tags, loaded, refresh } = useWorkspace();
  const { toast, confirm } = useUI();
  const { createNote } = useCreateNote();
  const q = useDebounced(searchParams.get('q')?.trim() || '');
  const [sort, setSort] = useState('updated');
  const { savePreferences } = useAuth();
  const view = useNotesView();
  const [filter, setFilter] = useState(NO_FILTER);
  const rawQuery = searchParams.get('q') || '';
  const [notes, setNotes] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestId = useRef(0);
  const [error, setError] = useState('');
  const [editFolder, setEditFolder] = useState(false);

  const folder = kind === 'folder' ? folders.find((f) => f.id === id) : null;
  const tag = kind === 'tag' ? tags.find((t) => t.id === id) : null;

  const params = useMemo(() => {
    const extra = {
      ...(filter.folderId && kind !== 'folder' ? { folderId: filter.folderId } : {}),
      ...(filter.tagId && kind !== 'tag' ? { tagId: filter.tagId } : {}),
    };
    switch (kind) {
      case 'pinned': return { view: 'pinned', ...extra };
      case 'archive': return { view: 'archived', ...extra };
      case 'trash': return { view: 'trash' };
      case 'folder': return { view: 'all', ...extra, folderId: id };
      case 'tag': return { view: 'all', ...extra, tagId: id };
      case 'search': return { view: 'all', q, ...extra };
      default: return { view: 'all', ...extra };
    }
  }, [kind, id, q, filter]);

  const config = useMemo(() => {
    switch (kind) {
      case 'pinned': return { title: 'Pinned', icon: Pin, empty: 'Pin a note from its menu or from the editor to keep it close.' };
      case 'archive': return { title: 'Archive', icon: Archive, empty: 'Archived notes stay out of the way but are never deleted.' };
      case 'trash': return { title: 'Trash', icon: Trash2, empty: 'Deleted notes appear here until you restore them or delete them forever.' };
      case 'folder': return { title: folder?.name || 'Folder', icon: Folder, empty: 'This folder is empty. Create a note or move one here.' };
      case 'tag': return { title: tag ? `#${tag.name}` : 'Tag', icon: Hash, empty: 'No notes with this tag yet.' };
      case 'search': return { title: 'Search', icon: Search, empty: 'Try a different word, or search by tag name.' };
      default: return { title: 'All notes', icon: FileText, empty: 'Create your first note to get started.' };
    }
  }, [kind, folder, tag]);

  useDocumentTitle(config.title);

  // Reloads from the top, keeping as many notes as are already shown. Responses from superseded
  // requests (e.g. earlier search keystrokes) are ignored so they can't overwrite newer results.
  const loadedCount = useRef(0);
  const load = useCallback(async () => {
    const reqId = ++requestId.current;
    if (kind === 'search' && !q) { setNotes([]); setHasMore(false); return; }
    try {
      const limit = Math.min(200, Math.max(PAGE_SIZE, loadedCount.current));
      const page = await notesApi.list({ ...params, sort, limit });
      if (reqId !== requestId.current) return;
      setError('');
      setNotes(page.notes);
      setHasMore(page.hasMore);
      loadedCount.current = page.notes.length;
    } catch (err) {
      if (reqId !== requestId.current) return;
      setError(errorMessage(err));
      setNotes((n) => n || []);
    }
  }, [params, sort, kind, q]);

  const loadingMoreRef = useRef(false);
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    const reqId = requestId.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await notesApi.list({ ...params, sort, limit: PAGE_SIZE, offset: loadedCount.current });
      if (reqId !== requestId.current) return;
      setNotes((n) => {
        const seen = new Set(n.map((x) => x.id));
        const merged = [...n, ...page.notes.filter((x) => !seen.has(x.id))];
        loadedCount.current = merged.length;
        return merged;
      });
      setHasMore(page.hasMore);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [params, sort, toast]);

  useEffect(() => { setNotes(null); setFilter(NO_FILTER); loadedCount.current = 0; }, [location.pathname]);
  useEffect(() => { loadedCount.current = 0; }, [filter, sort]);
  useEffect(() => { load(); }, [load]);

  // Keep loading as the end of the list scrolls near (the button stays as a fallback).
  const sentinel = useRef(null);
  useEffect(() => {
    if (!hasMore || !sentinel.current) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore(); },
      { root: document.getElementById('main'), rootMargin: '400px' },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [hasMore, loadMore, notes]);

  const actions = useNoteActions(load);
  const { selection, ids: selectedIds, active: selecting, setMode: setSelectMode, clear: clearSelection, selectAll } =
    useNoteSelection(notes, `${location.pathname}|${filter.folderId}|${filter.tagId}|${sort}|${q}`);

  // Notes moved by dragging them onto a sidebar folder.
  useEffect(() => {
    window.addEventListener('ns:notes-changed', load);
    return () => window.removeEventListener('ns:notes-changed', load);
  }, [load]);

  const emptyTrash = async () => {
    const ok = await confirm({
      title: 'Empty Trash?', message: `${notes.length === 1 && !hasMore ? 'The note' : `All ${hasMore ? '' : `${notes.length} `}notes`} in Trash and their attachments will be permanently deleted.`,
      confirmText: 'Empty Trash', danger: true,
    });
    if (!ok) return;
    try {
      const count = await notesApi.emptyTrash();
      toast(`${count} note${count === 1 ? '' : 's'} permanently deleted`);
      load();
      refresh();
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const deleteFolder = async () => {
    const ok = await confirm({
      title: `Delete “${folder.name}”?`, message: 'Notes inside it are kept and moved to All notes.',
      confirmText: 'Delete folder', danger: true,
    });
    if (!ok) return;
    try {
      await foldersApi.remove(folder.id);
      await refresh();
      toast('Folder deleted');
      navigate('/notes');
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const changeView = (v) => savePreferences({ notesView: v });
  const newNoteData = { ...(kind === 'folder' ? { folderId: id } : {}), ...(kind === 'tag' ? { tagIds: [id] } : {}) };

  const crumbs = [
    { label: 'Home', to: '/' },
    ...(kind === 'folder' || kind === 'tag' ? [{ label: 'All notes', to: '/notes' }] : []),
    { label: config.title, color: folder?.color },
  ];

  if (kind === 'folder' && loaded && !folder) {
    return (
      <>
        <TopBar crumbs={[{ label: 'Home', to: '/' }, { label: 'Folder not found' }]} />
        <EmptyState icon={Folder} title="Folder not found" message="It may have been deleted."
          action={<Button onClick={() => navigate('/notes')}>Go to all notes</Button>} />
      </>
    );
  }

  const canCreate = !['trash', 'archive', 'search'].includes(kind);
  const canFilter = kind !== 'trash' && (folders.length > 0 || tags.length > 0);
  const hasFilter = filter.folderId || filter.tagId;
  const filterFolder = filter.folderId === 'none' ? { name: 'No folder' } : folders.find((f) => f.id === filter.folderId);
  const filterTag = tags.find((t) => t.id === filter.tagId);

  const pinnedNotes = kind !== 'pinned' && sort === 'updated' && notes ? notes.filter((n) => n.isPinned && !n.deletedAt) : [];
  const pinnedSet = new Set(pinnedNotes);
  const otherNotes = notes ? notes.filter((n) => !pinnedSet.has(n)) : [];
  const Collection = view === 'list' ? NoteList : NoteGrid;
  const highlight = kind === 'search' ? q : '';
  const countLabel = notes ? `${notes.length}${hasMore ? '+' : ''} ${kind === 'search' ? 'result' : 'note'}${notes.length === 1 && !hasMore ? '' : 's'}` : '';

  // Group by recency when the order is by date; search and title order stay flat.
  const sections = kind === 'trash'
    ? groupByRecency(otherNotes, (n) => n.deletedAt)
    : sort === 'title' || kind === 'search'
      ? [{ label: pinnedNotes.length ? 'Notes' : null, items: otherNotes }]
      : groupByRecency(otherNotes, (n) => (sort === 'created' ? n.createdAt : n.updatedAt));

  return (
    <>
      <TopBar crumbs={crumbs} hideNewNote={!canCreate} newNote={newNoteData} />
      <div className="mx-auto max-w-[1120px] px-4 pb-20 pt-3 sm:px-8 lg:pt-5">
        <header className="mb-6 flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-56">
            <div className="flex items-center gap-1.5">
              {folder && <FolderDot color={folder.color} className="mr-1 !h-2.5 !w-2.5" />}
              <h1 className="title-page truncate">{config.title}</h1>
              {folder && (
                <Menu align="left" className="w-44" trigger={({ toggle }) => (
                  <IconButton label="Folder options" icon={MoreHorizontal} onClick={toggle} />
                )}>
                  <MenuItem icon={Pencil} onClick={() => setEditFolder(true)}>Rename folder</MenuItem>
                  <MenuItem icon={Trash2} danger onClick={deleteFolder}>Delete folder</MenuItem>
                </Menu>
              )}
            </div>
            <p className="mt-1 h-5 text-[13px] text-fg-3">
              {countLabel}{kind === 'trash' && notes?.length > 0 && ' · Restore or delete forever'}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {canFilter && (
              <Menu className="w-56" trigger={({ toggle }) => (
                <Button variant="ghost" size="sm" icon={ListFilter} onClick={toggle} aria-label="Filter notes" className={hasFilter ? '!text-accent-text' : ''}>
                  <span className="max-sm:hidden">Filter</span>
                </Button>
              )}>
                {kind !== 'folder' && folders.length > 0 && (
                  <>
                    <MenuLabel>Folder</MenuLabel>
                    <MenuItem keepOpen checked={filter.folderId === 'none'} onClick={() => setFilter((f) => ({ ...f, folderId: f.folderId === 'none' ? null : 'none' }))}>No folder</MenuItem>
                    {folders.map((f) => (
                      <MenuItem key={f.id} keepOpen checked={filter.folderId === f.id} onClick={() => setFilter((x) => ({ ...x, folderId: x.folderId === f.id ? null : f.id }))}>
                        <span className="flex items-center gap-2"><FolderDot color={f.color} /><span className="truncate">{f.name}</span></span>
                      </MenuItem>
                    ))}
                  </>
                )}
                {kind !== 'folder' && folders.length > 0 && kind !== 'tag' && tags.length > 0 && <MenuSeparator />}
                {kind !== 'tag' && tags.length > 0 && (
                  <>
                    <MenuLabel>Tag</MenuLabel>
                    {tags.map((t) => (
                      <MenuItem key={t.id} keepOpen icon={Hash} checked={filter.tagId === t.id} onClick={() => setFilter((x) => ({ ...x, tagId: x.tagId === t.id ? null : t.id }))}>{t.name}</MenuItem>
                    ))}
                  </>
                )}
              </Menu>
            )}
            {kind !== 'trash' && (
              <Menu className="w-48" trigger={({ toggle }) => (
                <Button variant="ghost" size="sm" icon={ArrowDownUp} onClick={toggle} aria-label={`Sort: ${SORTS[sort]}`}>
                  <span className="max-sm:hidden">{SORTS[sort]}</span>
                </Button>
              )}>
                <MenuLabel>Sort by</MenuLabel>
                {Object.entries(SORTS).map(([k, v]) => <MenuItem key={k} checked={sort === k} onClick={() => setSort(k)}>{v}</MenuItem>)}
              </Menu>
            )}
            {notes?.length > 0 && (
              <Button variant="ghost" size="sm" icon={ListChecks} aria-pressed={selecting} aria-label="Select notes" onClick={() => (selecting ? clearSelection() : setSelectMode(true))}
                className={selecting ? '!bg-surface-2 !text-fg' : ''}>
                <span className="max-sm:hidden">Select</span>
              </Button>
            )}
            <ViewToggle value={view} onChange={changeView} />
            {kind === 'trash' && notes?.length > 0 && (
              <Button size="sm" icon={Trash2} className="!text-danger-text" onClick={emptyTrash}>Empty Trash</Button>
            )}
          </div>
        </header>

        {kind === 'search' && (
          <div className="relative mb-6">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <input
              type="search"
              autoFocus={!rawQuery}
              value={rawQuery}
              onChange={(e) => navigate(`/search?q=${encodeURIComponent(e.target.value)}`, { replace: true })}
              placeholder="Search titles, content and tags"
              aria-label="Search notes"
              className="input !h-11 !pl-10 !pr-10 !text-[15px] [&::-webkit-search-cancel-button]:hidden"
            />
            {rawQuery && (
              <IconButton label="Clear search" icon={X} iconSize={15} className="absolute right-2 top-1/2 -translate-y-1/2"
                onClick={() => navigate('/search', { replace: true })} />
            )}
          </div>
        )}

        {hasFilter && (
          <div className="mb-5 flex flex-wrap items-center gap-1.5">
            {filterFolder && (
              <FilterChip icon={Folder} leading={filterFolder.color ? <FolderDot color={filterFolder.color} /> : undefined} label={filterFolder.name}
                onRemove={() => setFilter((f) => ({ ...f, folderId: null }))} />
            )}
            {filterTag && <FilterChip icon={Hash} label={filterTag.name} onRemove={() => setFilter((f) => ({ ...f, tagId: null }))} />}
            <Button variant="ghost" size="sm" className="!h-7 !text-xs" onClick={() => setFilter(NO_FILTER)}>Clear all</Button>
          </div>
        )}

        {error && <Notice className="mb-4">{error}</Notice>}

        {notes === null ? (view === 'list' ? <NoteListSkeleton count={9} /> : <NoteGridSkeleton />) : notes.length === 0 ? (
          <EmptyState
            icon={config.icon}
            title={kind === 'search' && !q ? 'Search your notes' : hasFilter ? 'No notes match these filters' : kind === 'search' ? 'No matching notes' : kind === 'trash' ? 'Trash is empty' : 'Nothing here yet'}
            message={kind === 'search' && !q ? 'Find notes by title, content or tag name.' : hasFilter ? 'Try removing a filter.' : config.empty}
            action={canCreate && !hasFilter && <Button variant="primary" icon={Plus} onClick={() => createNote(newNoteData)}>New note</Button>}
          />
        ) : (
          <div className="space-y-7">
            {pinnedNotes.length > 0 && (
              <section aria-labelledby="pinned-heading">
                <h2 id="pinned-heading" className="label-section mb-2.5">Pinned</h2>
                <Collection notes={pinnedNotes} actions={actions} view={kind} query={highlight} selection={selection} />
              </section>
            )}
            {sections.filter((s) => s.items.length).map((s) => (
              <section key={s.label ?? 'notes'} aria-label={s.label ?? undefined}>
                {s.label && <h2 className="label-section mb-2.5">{s.label}</h2>}
                <Collection notes={s.items} actions={actions} view={kind} query={highlight} selection={selection} />
              </section>
            ))}
            {hasMore && (
              <div ref={sentinel} className="flex justify-center">
                <Button loading={loadingMore} onClick={loadMore}>Load more notes</Button>
              </div>
            )}
          </div>
        )}

        {selecting && notes && (
          <BulkBar notes={notes} ids={selectedIds} kind={kind} onClear={clearSelection} onSelectAll={selectAll} onDone={load} />
        )}

        {folder && <FolderDialog open={editFolder} folder={folder} onClose={() => setEditFolder(false)} />}
      </div>
    </>
  );
}
