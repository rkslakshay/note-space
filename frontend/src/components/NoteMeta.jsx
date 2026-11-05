import { useState } from 'react';
import { ChevronDown, Folder, FolderMinus, Hash, Plus, Tag } from 'lucide-react';
import {
  FolderDot, IconButton, Menu, MenuItem, MenuSeparator, TagBadge,
} from './ui';
import { tagsApi, errorMessage } from '../api/client';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';

export function FolderPicker({ note, onChange, disabled }) {
  const { folders } = useWorkspace();
  const current = folders.find((f) => f.id === note.folderId);
  return (
    <Menu align="left" className="w-56" trigger={({ toggle }) => (
      <button type="button" onClick={toggle} disabled={disabled} aria-label={`Folder: ${current?.name || 'No folder'}`}
        className="flex h-8 min-w-0 max-w-[11rem] items-center gap-1.5 rounded-control px-2 text-[13px] text-fg-2 transition-colors duration-100 hover:bg-surface-2 hover:text-fg disabled:pointer-events-none max-sm:max-w-[6.5rem]">
        {current ? <FolderDot color={current.color} /> : <Folder size={14} className="shrink-0 text-fg-3" aria-hidden="true" />}
        <span className="truncate">{current?.name || 'No folder'}</span>
        {!disabled && <ChevronDown size={13} className="shrink-0 text-fg-3" aria-hidden="true" />}
      </button>
    )}>
      {folders.length === 0 && <p className="px-2 py-2 text-[13px] text-fg-3">Create a folder from the sidebar first.</p>}
      {folders.map((f) => (
        <MenuItem key={f.id} checked={f.id === note.folderId} onClick={() => onChange(f.id, f.name)}>
          <span className="flex items-center gap-2"><FolderDot color={f.color} /><span className="truncate">{f.name}</span></span>
        </MenuItem>
      ))}
      {note.folderId && (
        <>
          <MenuSeparator />
          <MenuItem icon={FolderMinus} onClick={() => onChange(null)}>Remove from folder</MenuItem>
        </>
      )}
    </Menu>
  );
}

// Tag selector with search and inline creation. `inline` renders a small "Add tag" button.
export function TagPicker({ note, onChange, disabled, inline = false }) {
  const { tags, refresh } = useWorkspace();
  const { toast } = useUI();
  const [query, setQuery] = useState('');
  const selected = new Set(note.tags.map((t) => t.id));
  const q = query.trim().toLowerCase();
  const filtered = tags.filter((t) => t.name.toLowerCase().includes(q));
  const exact = tags.some((t) => t.name.toLowerCase() === q);

  const toggle = (id) => onChange(selected.has(id) ? [...selected].filter((x) => x !== id) : [...selected, id]);

  const create = async () => {
    try {
      const tag = await tagsApi.create(query.trim());
      setQuery('');
      await onChange([...selected, tag.id]);
      refresh();
    } catch (err) { toast(errorMessage(err), 'error'); }
  };

  return (
    <Menu align={inline ? 'left' : 'right'} className="w-60" trigger={({ toggle: t }) => (inline ? (
      <button type="button" onClick={t} disabled={disabled}
        className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-fg-3 transition-colors duration-100 hover:bg-surface-2 hover:text-fg">
        <Plus size={12} aria-hidden="true" /> {note.tags.length ? 'Tag' : 'Add tag'}
      </button>
    ) : (
      <IconButton label="Tags" icon={Tag} disabled={disabled} onClick={t} />
    ))}>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find or create a tag"
        maxLength={40} aria-label="Find or create a tag" className="input !h-8 text-[13px]"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && q && !exact) { e.preventDefault(); create(); }
          if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.parentElement.querySelector('[role^="menuitem"]')?.focus(); }
        }} />
      <div className="mt-1">
        {filtered.map((t) => (
          <MenuItem key={t.id} keepOpen checked={selected.has(t.id)} onClick={() => toggle(t.id)}>
            <span className="flex items-center gap-1.5"><Hash size={12} className="shrink-0 text-fg-3" aria-hidden="true" /><span className="truncate">{t.name}</span></span>
          </MenuItem>
        ))}
        {q && !exact && <MenuItem icon={Plus} keepOpen onClick={create}>Create “{query.trim()}”</MenuItem>}
        {!q && tags.length === 0 && <p className="px-2 py-2 text-xs text-fg-3">Type a name to create your first tag.</p>}
      </div>
    </Menu>
  );
}

export function TagChips({ tags, onRemove }) {
  return tags.map((t) => <TagBadge key={t.id} name={t.name} onRemove={onRemove ? () => onRemove(t.id) : undefined} />);
}
