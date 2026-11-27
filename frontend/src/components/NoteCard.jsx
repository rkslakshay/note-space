import { memo } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive, ArchiveRestore, Check, FolderInput, FolderMinus, MoreHorizontal, Paperclip, Pin, PinOff, RotateCcw, Trash2,
} from 'lucide-react';
import {
  ContextMenu, FolderDot, Highlight, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, useContextMenu,
} from './ui';
import { formatDateTime, timeAgo } from '../utils/format';
import { useWorkspace } from '../context/WorkspaceContext';

// When searching, show the part of the excerpt around the first match.
function snippet(text, query) {
  if (!text || !query) return text;
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  return i > 60 ? `…${text.slice(i - 40)}` : text;
}

// The note most recently opened in this tab gets a quiet "you were here" mark in lists.
function lastOpenedId() {
  try { return sessionStorage.getItem('ns-last-note'); } catch { return null; }
}

const revealCls = 'opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100';

// The note's actions, shared by the ⋯ dropdown and the right-click context menu.
function NoteMenuItems({ note, actions, includePin = false }) {
  const { folders } = useWorkspace();
  if (note.deletedAt) {
    return (
      <>
        <MenuItem icon={RotateCcw} onClick={() => actions.restore(note)}>Restore</MenuItem>
        <MenuSeparator />
        <MenuItem icon={Trash2} danger onClick={() => actions.destroy(note)}>Delete forever</MenuItem>
      </>
    );
  }
  const moveTargets = folders.filter((f) => f.id !== note.folderId);
  return (
    <>
      {includePin && (
        <MenuItem icon={note.isPinned ? PinOff : Pin} onClick={() => actions.togglePin(note)}>{note.isPinned ? 'Unpin' : 'Pin'}</MenuItem>
      )}
      <MenuItem icon={note.isArchived ? ArchiveRestore : Archive} onClick={() => actions.toggleArchive(note)}>
        {note.isArchived ? 'Unarchive' : 'Archive'}
      </MenuItem>
      {(moveTargets.length > 0 || note.folderId) && <MenuSeparator />}
      {moveTargets.length > 0 && <MenuLabel>Move to folder</MenuLabel>}
      {moveTargets.map((f) => (
        <MenuItem key={f.id} icon={FolderInput} onClick={() => actions.moveToFolder(note, f.id, f.name)}>{f.name}</MenuItem>
      ))}
      {note.folderId && <MenuItem icon={FolderMinus} onClick={() => actions.moveToFolder(note, null)}>Remove from folder</MenuItem>}
      <MenuSeparator />
      <MenuItem icon={Trash2} danger onClick={() => actions.trash(note)}>Move to Trash</MenuItem>
    </>
  );
}

// Inline actions, rendered above the note's stretched link.
function NoteActions({ note, actions, className = '', pinClass = '' }) {
  if (note.deletedAt) {
    return (
      <div className={`flex gap-0.5 ${className}`}>
        <IconButton label="Restore" icon={RotateCcw} iconSize={14} className="!h-7 !w-7" onClick={() => actions.restore(note)} />
        <IconButton label="Delete forever" icon={Trash2} iconSize={14} className="!h-7 !w-7 hover:!text-danger-text" onClick={() => actions.destroy(note)} />
      </div>
    );
  }
  return (
    <div className={`flex gap-0.5 ${className}`}>
      <IconButton label={note.isPinned ? 'Unpin' : 'Pin'} icon={note.isPinned ? PinOff : Pin} iconSize={14} className={`!h-7 !w-7 ${pinClass}`} onClick={() => actions.togglePin(note)} />
      <Menu className="w-52" trigger={({ toggle }) => (
        <IconButton label="More actions" icon={MoreHorizontal} iconSize={15} className="!h-7 !w-7" onClick={toggle} />
      )}>
        <NoteMenuItems note={note} actions={actions} includePin={!!pinClass} />
      </Menu>
    </div>
  );
}

function Meta({ note, showFolder }) {
  const date = note.deletedAt || note.updatedAt;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-fg-3">
      {note.folder && showFolder && (
        <>
          <FolderDot color={note.folder.color} className="!h-1.5 !w-1.5" />
          <span className="truncate">{note.folder.name}</span>
          <span aria-hidden="true">·</span>
        </>
      )}
      <time className="shrink-0" dateTime={date} title={formatDateTime(date)}>
        {note.deletedAt ? `Deleted ${timeAgo(note.deletedAt)}` : timeAgo(note.updatedAt)}
      </time>
      {note.attachmentCount > 0 && (
        <span className="flex shrink-0 items-center gap-0.5" title={`${note.attachmentCount} attachment${note.attachmentCount === 1 ? '' : 's'}`}>
          <span aria-hidden="true">·</span><Paperclip size={11} aria-hidden="true" />{note.attachmentCount}
        </span>
      )}
    </div>
  );
}

const Tags = ({ tags, max = 3 }) => (tags?.length ? (
  <div className="flex min-w-0 items-center justify-end gap-1.5 overflow-hidden text-[11px] font-medium text-fg-3">
    {tags.slice(0, max).map((t) => <span key={t.id} className="max-w-[7rem] truncate">#{t.name}</span>)}
    {tags.length > max && <span className="shrink-0">+{tags.length - max}</span>}
  </div>
) : null);

// MIME type for notes dragged onto a sidebar folder (see Sidebar). Carries the note ids.
export const NOTE_DRAG_TYPE = 'application/x-notespace-notes';

// Selection checkbox. Shown on hover or focus, always while selecting; `className` positions it.
function SelectBox({ note, title, selected, selecting, onSelect, className = '' }) {
  return (
    <button
      type="button" role="checkbox" aria-checked={selected} aria-label={`Select ${title}`}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(note, e); }}
      className={`z-20 flex h-6 w-6 items-center justify-center rounded-md border shadow-xs transition-[opacity,background-color,border-color] duration-150 ${
        selected ? 'border-accent bg-accent text-accent-fg' : 'border-line-strong bg-surface text-transparent hover:border-accent-text'
      } ${selecting || selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:hidden'} ${className}`}
    >
      <Check size={14} strokeWidth={2.5} aria-hidden="true" />
    </button>
  );
}

// Shared behaviour of cards and rows: while selecting, a click selects instead of opening; on
// pointer devices, notes can be dragged onto a folder in the sidebar (the selection, if this note is in it).
function useItemBehaviour({ note, selecting, onSelect, getDragIds }) {
  return {
    linkProps: {
      draggable: false,
      onClick: selecting && onSelect ? (e) => { e.preventDefault(); onSelect(note, e); } : undefined,
    },
    dragProps: getDragIds && !note.deletedAt ? {
      draggable: true,
      onDragStart: (e) => {
        const ids = getDragIds(note);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(NOTE_DRAG_TYPE, JSON.stringify(ids));
        e.dataTransfer.setData('text/plain', ids.length > 1 ? `${ids.length} notes` : note.title || 'Untitled');
      },
    } : {},
  };
}

const PinMark = ({ size }) => <Pin size={size} className="shrink-0 fill-current text-accent-text" aria-label="Pinned" />;

const NoteCard = memo(function NoteCard({ note, actions, view, query, selected = false, selecting = false, onSelect, getDragIds }) {
  const title = note.title || 'Untitled';
  const ctx = useContextMenu();
  const isLast = lastOpenedId() === note.id;
  const { linkProps, dragProps } = useItemBehaviour({ note, selecting, onSelect, getDragIds });
  return (
    <article
      {...dragProps}
      onContextMenu={actions && !selecting ? ctx.onContextMenu : undefined}
      className={`group relative flex h-52 flex-col rounded-card border bg-surface p-4 transition-[border-color,box-shadow,background-color] duration-150 focus-within:border-line-strong hover:border-line-strong hover:shadow-sm has-[[aria-expanded=true]]:border-line-strong ${
        selected ? '!border-accent-text shadow-[0_0_0_1px_var(--accent-text)]' : ctx.point ? 'border-line-strong shadow-sm' : isLast ? 'border-accent-text/35' : 'border-line'
      }`}
    >
      <Link to={`/notes/${note.id}`} {...linkProps} className="absolute inset-0 rounded-card focus-visible:outline-offset-0" aria-label={title} />
      {onSelect && <SelectBox note={note} title={title} selected={selected} selecting={selecting} onSelect={onSelect} className="absolute -left-2 -top-2" />}
      <div className="flex items-start gap-2 [@media(hover:none)]:pr-7">
        <h3 className={`title-note line-clamp-2 min-w-0 flex-1 text-[17px] leading-[1.28] [overflow-wrap:anywhere] ${note.title ? '' : '!text-fg-3'}`}>
          <Highlight text={title} query={query} />
        </h3>
        {note.isPinned && !note.deletedAt && <span className="mt-1"><PinMark size={13} /></span>}
      </div>
      <p className="mt-2 line-clamp-4 overflow-hidden whitespace-pre-line text-[13px] leading-[1.55] text-fg-2 [overflow-wrap:anywhere]">
        {note.excerpt ? <Highlight text={snippet(note.excerpt, query)} query={query} /> : <span className="text-fg-4">No content</span>}
      </p>
      <div className="mt-auto flex items-center justify-between gap-3 pt-3">
        <Meta note={note} showFolder={view !== 'folder'} />
        <Tags tags={note.tags} max={2} />
      </div>
      {actions && !selecting && (
        <NoteActions note={note} actions={actions} pinClass="[@media(hover:none)]:hidden"
          className={`absolute right-2 top-2 z-10 rounded-control border border-line bg-surface p-0.5 shadow-sm [@media(hover:none)]:border-transparent [@media(hover:none)]:bg-transparent [@media(hover:none)]:shadow-none ${revealCls}`} />
      )}
      {ctx.point && (
        <ContextMenu point={ctx.point} onClose={ctx.close} className="w-52">
          <NoteMenuItems note={note} actions={actions} includePin />
        </ContextMenu>
      )}
    </article>
  );
});

// One line of a list: built to stay scannable with hundreds of notes.
export const NoteRow = memo(function NoteRow({ note, actions, view, query, compact = false, selected = false, selecting = false, onSelect, getDragIds }) {
  const title = note.title || 'Untitled';
  const ctx = useContextMenu();
  const isLast = lastOpenedId() === note.id;
  const { linkProps, dragProps } = useItemBehaviour({ note, selecting, onSelect, getDragIds });
  return (
    <article
      {...dragProps}
      onContextMenu={actions && !selecting ? ctx.onContextMenu : undefined}
      className={`group relative -mx-3 flex items-center gap-4 rounded-control px-3 py-2.5 [@media(hover:none)]:pr-10 transition-colors duration-100 focus-within:bg-surface-2 hover:bg-surface-2 has-[[aria-expanded=true]]:bg-surface-2 ${selected ? '!bg-accent-soft' : ctx.point ? 'bg-surface-2' : isLast ? 'bg-accent-soft/60' : ''}`}
    >
      <Link to={`/notes/${note.id}`} {...linkProps} className="absolute inset-0 rounded-control focus-visible:outline-offset-[-2px]" aria-label={title} />
      {/* While selecting the box takes its own place in the row; otherwise it appears in the margin on hover. */}
      {onSelect && (selecting
        ? <SelectBox note={note} title={title} selected={selected} selecting onSelect={onSelect} className="relative shrink-0" />
        : <SelectBox note={note} title={title} selected={selected} onSelect={onSelect} className="absolute -left-6 top-1/2 -translate-y-1/2 max-sm:hidden" />)}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {note.isPinned && !note.deletedAt && <PinMark size={12} />}
          <h3 className={`title-note truncate text-[15.5px] leading-snug ${note.title ? '' : '!text-fg-3'}`}><Highlight text={title} query={query} /></h3>
        </div>
        <p className="mt-0.5 truncate text-[13px] text-fg-3">
          {note.excerpt ? <Highlight text={snippet(note.excerpt.replace(/\s*\n\s*/g, ' · '), query)} query={query} /> : 'No content'}
        </p>
      </div>
      {!compact && <div className="hidden w-32 shrink-0 md:block"><Tags tags={note.tags} max={2} /></div>}
      <div className={`hidden shrink-0 justify-end sm:flex ${compact ? 'max-w-[11rem]' : 'w-48'}`}><Meta note={note} showFolder={view !== 'folder'} /></div>
      {/* Overlays the metadata on hover so it needs no reserved width; always visible on touch screens. */}
      {actions && !selecting && <NoteActions note={note} actions={actions} pinClass="[@media(hover:none)]:hidden" className={`absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-control bg-surface-2 pl-1 [@media(hover:none)]:bg-transparent ${revealCls}`} />}
      {ctx.point && (
        <ContextMenu point={ctx.point} onClose={ctx.close} className="w-52">
          <NoteMenuItems note={note} actions={actions} includePin />
        </ContextMenu>
      )}
    </article>
  );
});

// `selection` (optional): { ids: Set, active, onSelect, getDragIds } from the page that owns the list.
export function NoteGrid({ notes, actions, view, query, selection }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {notes.map((n) => (
        <NoteCard key={n.id} note={n} actions={actions} view={view} query={query}
          selected={!!selection?.ids.has(n.id)} selecting={!!selection?.active} onSelect={selection?.onSelect} getDragIds={selection?.getDragIds} />
      ))}
    </div>
  );
}

export function NoteList({ notes, actions, view, query, compact = false, selection }) {
  return (
    <div className="space-y-px">
      {notes.map((n) => (
        <NoteRow key={n.id} note={n} actions={actions} view={view} query={query} compact={compact}
          selected={!!selection?.ids.has(n.id)} selecting={!!selection?.active} onSelect={selection?.onSelect} getDragIds={selection?.getDragIds} />
      ))}
    </div>
  );
}

export default NoteCard;
