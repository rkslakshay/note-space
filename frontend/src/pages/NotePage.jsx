import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Archive, ArchiveRestore, ArrowLeft, FileDown, FileQuestion, History, Maximize2, Minimize2, MoreHorizontal, Pin, RotateCcw, Trash2,
} from 'lucide-react';
import RichEditor from '../components/editor/RichEditor';
import Attachments, { ACCEPTED_TYPES, MAX_BYTES } from '../components/Attachments';
import {
  Button, EmptyState, IconButton, Menu, MenuItem, MenuSeparator, Notice,
} from '../components/ui';
import TopBar from '../components/TopBar';
import { FolderPicker, TagChips, TagPicker } from '../components/NoteMeta';
import HistoryDialog from '../components/HistoryDialog';
import { notesApi, versionsApi, errorMessage } from '../api/client';
import { discardDraft, readDraft, useAutoSave } from '../hooks/useAutoSave';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNoteActions } from '../hooks/useNoteActions';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { useLayout } from '../context/LayoutContext';
import { formatDateTime, timeAgo } from '../utils/format';
import { htmlToMarkdown, markdownFileName } from '../utils/markdown';

function SaveStatus({ status, error, onRetry }) {
  const map = {
    pending: { text: 'Editing…', dot: 'bg-fg-4', cls: 'text-fg-3' },
    saving: { text: 'Saving...', dot: 'bg-fg-3 animate-pulse', cls: 'text-fg-3' },
    saved: { text: 'Saved', dot: 'bg-success', cls: 'text-fg-3' },
    error: { text: 'Save failed', dot: 'bg-danger', cls: 'text-danger-text font-medium' },
    conflict: { text: 'Save failed', dot: 'bg-danger', cls: 'text-danger-text font-medium' },
  }[status];
  return (
    <span className={`flex h-8 items-center gap-1.5 whitespace-nowrap text-xs transition-colors duration-150 ${map?.cls ?? ''}`} title={error || undefined} role="status" aria-live="polite">
      {map && <><span className={`h-1.5 w-1.5 rounded-full transition-colors duration-150 ${map.dot}`} aria-hidden="true" />{map.text}</>}
      {status === 'error' && <button type="button" onClick={onRetry} className="rounded font-medium underline underline-offset-2">Retry</button>}
      {status === 'conflict' && <button type="button" onClick={() => window.location.reload()} className="rounded font-medium underline underline-offset-2">Reload</button>}
    </span>
  );
}

// Words and reading time (at about 230 words a minute) for the meta line.
function textStats(html) {
  const words = (html || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').split(/\s+/).filter(Boolean).length;
  return { words, minutes: Math.max(1, Math.round(words / 230)) };
}

function Editor({ initial, onReplaced }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast, confirm } = useUI();
  const { refresh } = useWorkspace();
  const [note, setNote] = useState(initial);
  const [title, setTitle] = useState(initial.title);
  const [uploading, setUploading] = useState(null);
  const titleRef = useRef(initial.title);
  const contentRef = useRef(initial.content);
  const inTrash = !!note.deletedAt;
  useDocumentTitle(title || 'Untitled');

  const onSaved = useCallback((saved) => setNote((n) => ({ ...n, updatedAt: saved.updatedAt })), []);
  const { status, error, schedule, flush, drain, getRevision, isClean } = useAutoSave(initial.id, initial.revision, onSaved);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [stats, setStats] = useState(() => textStats(initial.content));
  const statsTimer = useRef(null);
  const { focusMode, setFocusMode } = useLayout();
  useEffect(() => () => { setFocusMode(false); clearTimeout(statsTimer.current); }, [setFocusMode]);
  // Edits left unsaved when a session ended. Only offered if the note hasn't changed since.
  const [draft, setDraft] = useState(() => {
    const saved = readDraft(initial.id);
    if (saved && saved.revision !== initial.revision) { discardDraft(initial.id); return null; }
    return saved;
  });
  const noteRef = useRef(note);
  noteRef.current = note;

  // Lists mark the note you were just in.
  useEffect(() => {
    try { sessionStorage.setItem('ns-last-note', initial.id); } catch { /* ignore */ }
  }, [initial.id]);

  const actions = useNoteActions(useCallback((updated, action) => {
    if (action === 'trash') return goBackOrNotes(navigate);
    if (action === 'destroy') return navigate('/trash', { replace: true });
    if (action === 'restore') return setNote((n) => ({ ...n, deletedAt: null }));
    if (updated) setNote((n) => ({ ...n, ...pickMeta(updated) }));
  }, [navigate]));

  const onTitle = (value) => {
    setTitle(value);
    titleRef.current = value;
    schedule({ title: value, content: contentRef.current });
  };
  const onContent = useCallback((html) => {
    contentRef.current = html;
    schedule({ title: titleRef.current, content: html });
    clearTimeout(statsTimer.current);
    statsTimer.current = setTimeout(() => setStats(textStats(html)), 400);
  }, [schedule]);

  // Ctrl/Cmd+S saves now (instead of the browser's "save page"); Ctrl/Cmd+. toggles focus mode, and
  // Escape leaves it when no menu or dialog is open.
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); flush(); }
      else if (mod && e.key === '.') { e.preventDefault(); setFocusMode((f) => !f); }
      else if (e.key === 'Escape' && focusMode && !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) setFocusMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flush, focusMode, setFocusMode]);

  const updateMeta = async (data, success) => {
    try {
      const updated = await notesApi.update(note.id, data);
      setNote((n) => ({ ...n, ...pickMeta(updated) }));
      refresh().catch(() => {});
      if (success) toast(success);
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  const upload = async (file) => {
    if (!ACCEPTED_TYPES.includes(file.type)) { toast('Only images (PNG, JPEG, GIF, WebP) and PDFs are supported', 'error'); return null; }
    if (file.size > MAX_BYTES) { toast('File is too large (max 10 MB)', 'error'); return null; }
    setUploading(0);
    try {
      const attachment = await notesApi.upload(note.id, file, setUploading);
      setNote((n) => ({ ...n, attachments: [...n.attachments, attachment] }));
      return attachment;
    } catch (err) {
      toast(errorMessage(err, 'Upload failed'), 'error');
      return null;
    } finally { setUploading(null); }
  };

  const deleteAttachment = async (a) => {
    const ok = await confirm({
      title: 'Delete attachment?', message: `“${a.originalName}” will be permanently deleted. Images embedded in the note will stop showing.`,
      confirmText: 'Delete', danger: true,
    });
    if (!ok) return;
    try {
      await notesApi.deleteAttachment(a.id);
      setNote((n) => ({ ...n, attachments: n.attachments.filter((x) => x.id !== a.id) }));
      toast('Attachment deleted');
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  // Live title/content for the history dialog (the editor can't change while the dialog is open).
  const getCurrent = useCallback(() => ({
    title: titleRef.current, content: contentRef.current, updatedAt: noteRef.current.updatedAt,
  }), []);

  const openHistory = () => {
    flush();
    setHistoryOpen(true);
  };

  // Restore safely: save any pending edits first, then restore against the exact revision this editor
  // last saved. If anything changed elsewhere the server answers 409 and nothing is overwritten.
  // Resolves to null on success, or a description of the problem for the history dialog to show.
  const restoreVersion = async (versionId) => {
    await drain();
    if (!isClean()) {
      return { message: 'Your latest edits could not be saved, so nothing was restored. Check your connection and try again.' };
    }
    try {
      const restored = await versionsApi.restore(note.id, versionId, getRevision());
      setHistoryOpen(false);
      toast('Version restored · the previous text is saved in history');
      onReplaced(restored);
      return null;
    } catch (err) {
      return err.response?.status === 409
        ? { conflict: true, message: 'This note changed since it was opened, so nothing was restored.' }
        : { message: errorMessage(err, 'Could not restore this version') };
    }
  };

  const dismissDraft = () => {
    discardDraft(note.id);
    setDraft(null);
  };

  const restoreDraft = async () => {
    try {
      const saved = await notesApi.update(note.id, { title: draft.title, content: draft.content, baseRevision: getRevision() });
      dismissDraft();
      toast('Your unsaved edits were restored');
      onReplaced(saved);
    } catch (err) { toast(errorMessage(err, 'Could not restore your edits'), 'error'); }
  };

  const goBack = async () => {
    await flush();
    goBackOrNotes(navigate);
  };

  return (
    <div className="flex min-h-full flex-col">
      <TopBar
        hideNewNote
        hideSearchOnPhone
        quiet={focusMode}
        leading={(
          <>
            <IconButton label="Back" icon={ArrowLeft} onClick={goBack} />
            <FolderPicker note={note} disabled={inTrash} onChange={(folderId, name) => updateMeta({ folderId }, folderId ? `Moved to ${name}` : 'Removed from folder')} />
          </>
        )}
        actions={(
          <>
            <span className="mr-1.5"><SaveStatus status={status} error={error} onRetry={flush} /></span>
            <IconButton label={focusMode ? 'Leave focus mode' : 'Focus mode'} shortcut="Ctrl ." icon={focusMode ? Minimize2 : Maximize2}
              aria-pressed={focusMode} className="max-lg:hidden" onClick={() => setFocusMode((f) => !f)} />
            <IconButton label="Version history" icon={History} onClick={openHistory} />
            {!inTrash && (
              <>
                <div className="contents max-sm:hidden"><TagPicker note={note} onChange={(tagIds) => updateMeta({ tagIds })} /></div>
                <IconButton label={note.isPinned ? 'Unpin note' : 'Pin note'} icon={Pin} active={note.isPinned} aria-pressed={note.isPinned} className={note.isPinned ? '[&_svg]:fill-current' : ''} onClick={() => actions.togglePin(note)} />
                <Menu className="w-48" trigger={({ toggle }) => <IconButton label="More actions" icon={MoreHorizontal} iconSize={17} onClick={toggle} />}>
                  <MenuItem icon={note.isArchived ? ArchiveRestore : Archive} onClick={() => actions.toggleArchive(note)}>
                    {note.isArchived ? 'Unarchive' : 'Archive'}
                  </MenuItem>
                  <MenuItem icon={History} onClick={openHistory}>Version history</MenuItem>
                  <MenuItem icon={FileDown} onClick={() => downloadMarkdown(title, contentRef.current)}>Download as Markdown</MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={Trash2} danger onClick={async () => { await flush(); actions.trash(note); }}>Move to Trash</MenuItem>
                </Menu>
              </>
            )}
          </>
        )}
      />

      {/* The writing canvas: one comfortable column, nothing else competing for attention. */}
      <div className="mx-auto w-full max-w-[704px] flex-1 px-5 pb-16 sm:px-6">
        {draft && !inTrash && (
          <Notice tone="warning" icon={History} className="mt-3" action={(
            <>
              <Button size="sm" onClick={restoreDraft}>Restore edits</Button>
              <Button size="sm" variant="ghost" onClick={dismissDraft}>Discard</Button>
            </>
          )}>Some edits weren't saved before your session ended.</Notice>
        )}
        {inTrash && (
          <Notice tone="danger" icon={Trash2} className="mt-3" action={(
            <>
              <Button size="sm" icon={RotateCcw} onClick={() => actions.restore(note)}>Restore</Button>
              <Button size="sm" variant="danger" onClick={() => actions.destroy(note)}>Delete forever</Button>
            </>
          )}>This note is in Trash. Restore it to edit.</Notice>
        )}
        {note.isArchived && !inTrash && (
          <Notice tone="warning" icon={Archive} className="mt-3" action={(
            <Button size="sm" icon={ArchiveRestore} onClick={() => actions.toggleArchive(note)}>Unarchive</Button>
          )}>This note is archived.</Notice>
        )}

        <div className="pt-6 sm:pt-10">
          <textarea
            rows={1}
            value={title}
            readOnly={inTrash}
            autoFocus={location.state?.isNew}
            maxLength={200}
            placeholder="Untitled"
            aria-label="Note title"
            onChange={(e) => onTitle(e.target.value.replace(/\n/g, ''))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector('.tiptap')?.focus(); } }}
            ref={(el) => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }}
            className="title-note block w-full resize-none overflow-hidden bg-transparent !text-[30px] leading-[1.14] !tracking-[-0.02em] outline-none placeholder:text-fg-4 focus-visible:outline-none sm:!text-[42px]"
          />
          <div className="mt-3 flex min-h-6 flex-wrap items-center gap-1.5 text-xs text-fg-3">
            <span title={`Created ${formatDateTime(note.createdAt)}`} className="mr-1">Edited {timeAgo(note.updatedAt)}</span>
            <span className="mr-1 tabular-nums" aria-label={`${stats.words} words, about ${stats.minutes} minute read`}>
              <span aria-hidden="true">· {stats.words.toLocaleString()} {stats.words === 1 ? 'word' : 'words'} · {stats.minutes} min read</span>
            </span>
            <TagChips tags={note.tags} onRemove={inTrash ? null : (id) => updateMeta({ tagIds: note.tags.map((t) => t.id).filter((x) => x !== id) })} />
            {!inTrash && <TagPicker inline note={note} onChange={(tagIds) => updateMeta({ tagIds })} />}
          </div>
        </div>

        <div className="mt-7">
          <RichEditor content={initial.content} editable={!inTrash} onChange={onContent} onUploadImage={upload} />
        </div>

        <Attachments attachments={note.attachments} uploading={uploading} editable={!inTrash} onUpload={upload} onDelete={deleteAttachment} />
      </div>

      <HistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} noteId={note.id}
        getCurrent={getCurrent} canRestore={!inTrash} onRestore={restoreVersion} />
    </div>
  );
}

const goBackOrNotes = (navigate) => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/notes'));

const pickMeta = (n) => ({
  folderId: n.folderId, folder: n.folder, tags: n.tags, isPinned: n.isPinned, isArchived: n.isArchived, deletedAt: n.deletedAt, updatedAt: n.updatedAt,
});

function EditorSkeleton() {
  return (
    <>
      <TopBar hideNewNote crumbs={[{ label: 'Notes', to: '/notes' }, { label: 'Loading…' }]} />
      <div className="mx-auto w-full max-w-[704px] px-5 pt-6 sm:px-6 sm:pt-10" aria-hidden="true">
        <div className="skeleton h-11 w-2/3" />
        <div className="skeleton mt-4 h-3 w-32" />
        <div className="mt-9 space-y-3.5">
          <div className="skeleton h-3.5 w-full" /><div className="skeleton h-3.5 w-11/12" /><div className="skeleton h-3.5 w-4/5" />
        </div>
      </div>
    </>
  );
}

export default function NotePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, note: null, error: '' });

  useEffect(() => {
    let active = true;
    setState({ loading: true, note: null, error: '' });
    notesApi.get(id)
      .then((note) => active && setState({ loading: false, note, error: '' }))
      .catch((err) => active && setState({ loading: false, note: null, error: errorMessage(err) }));
    return () => { active = false; };
  }, [id]);

  if (state.loading) return <EditorSkeleton />;
  if (!state.note) {
    return (
      <>
        <TopBar crumbs={[{ label: 'Notes', to: '/notes' }, { label: 'Not found' }]} />
        <EmptyState icon={FileQuestion} title="Note not found" message={state.error || 'It may have been deleted permanently.'}
          action={<Button onClick={() => navigate('/notes')}>Go to all notes</Button>} />
      </>
    );
  }
  return (
    <Editor key={`${state.note.id}:${state.note.revision}`} initial={state.note}
      onReplaced={(note) => setState((st) => ({ ...st, note }))} />
  );
}

// Saves the note, as it is on screen, as a Markdown file (converted in the browser; nothing is sent).
function downloadMarkdown(title, html) {
  const blob = new Blob([htmlToMarkdown(html, title)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = markdownFileName(title);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
