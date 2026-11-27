import { useState } from 'react';
import {
  Archive, ArchiveRestore, CheckCheck, FolderInput, FolderMinus, Pin, PinOff, RotateCcw, Trash2, X,
} from 'lucide-react';
import { Button, FolderDot, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from './ui';
import { notesApi } from '../api/client';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';

const plural = (n) => `${n} note${n === 1 ? '' : 's'}`;

// Runs `fn` for every id, four at a time, and reports how many worked.
async function forEachNote(ids, fn) {
  const queue = [...ids];
  let done = 0;
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const id = queue.shift();
      try { await fn(id); done += 1; } catch { /* counted below */ }
    }
  }));
  return { done, failed: ids.length - done };
}

/**
 * Actions for the selected notes, in a bar that floats at the bottom of the list. Each action uses
 * the same per-note API calls as the note menus, so every rule (ownership, Trash, revisions) applies.
 */
export default function BulkBar({ notes, ids, kind, onClear, onSelectAll, onDone }) {
  const { toast, confirm } = useUI();
  const { folders, refresh } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const selected = notes.filter((n) => ids.has(n.id));
  const count = selected.length;
  const inTrash = kind === 'trash';
  const allPinned = count > 0 && selected.every((n) => n.isPinned);
  const allArchived = count > 0 && selected.every((n) => n.isArchived);

  const run = async (fn, message, undo) => {
    const list = selected.map((n) => n.id);
    setBusy(true);
    const { done, failed } = await forEachNote(list, fn);
    setBusy(false);
    onClear();
    onDone();
    refresh().catch(() => {});
    if (failed) toast(`${message(done)}; ${plural(failed)} couldn't be changed`, 'error');
    else toast(message(done), 'success', undo && { label: 'Undo', onClick: async () => { await forEachNote(list, undo); onDone(); refresh().catch(() => {}); } });
  };

  const destroy = async () => {
    const ok = await confirm({
      title: `Delete ${plural(count)} forever?`,
      message: 'They and their attachments will be permanently deleted. This can’t be undone.',
      confirmText: 'Delete forever', danger: true,
    });
    if (ok) await run((id) => notesApi.destroy(id), (n) => `${plural(n)} permanently deleted`);
  };

  return (
    <div className="pointer-events-none sticky bottom-4 z-30 mt-6 flex justify-center">
      <div role="toolbar" aria-label="Selected notes" className="pointer-events-auto flex max-w-full animate-pop-in items-center gap-1 overflow-x-auto rounded-[14px] border border-line bg-surface p-1.5 shadow-lg no-scrollbar">
        <span className="whitespace-nowrap px-2 text-[13px] font-medium tabular-nums text-fg" aria-live="polite">{count ? `${count} selected` : 'Select notes'}</span>
        <IconButton label="Select all loaded notes" shortcut="Ctrl A" icon={CheckCheck} onClick={onSelectAll} />
        <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
        {inTrash ? (
          <>
            <Button size="sm" variant="ghost" icon={RotateCcw} disabled={!count || busy} onClick={() => run((id) => notesApi.restore(id), (n) => `${plural(n)} restored`)}>Restore</Button>
            <Button size="sm" variant="ghost" icon={Trash2} disabled={!count || busy} className="!text-danger-text" onClick={destroy}>Delete forever</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" icon={allPinned ? PinOff : Pin} disabled={!count || busy} aria-label={allPinned ? 'Unpin' : 'Pin'}
              onClick={() => run((id) => notesApi.update(id, { isPinned: !allPinned }), (n) => `${plural(n)} ${allPinned ? 'unpinned' : 'pinned'}`)}>
              <span className="max-sm:hidden">{allPinned ? 'Unpin' : 'Pin'}</span>
            </Button>
            <Button size="sm" variant="ghost" icon={allArchived ? ArchiveRestore : Archive} disabled={!count || busy} aria-label={allArchived ? 'Unarchive' : 'Archive'}
              onClick={() => run((id) => notesApi.update(id, { isArchived: !allArchived }), (n) => `${plural(n)} ${allArchived ? 'moved back to notes' : 'archived'}`,
                (id) => notesApi.update(id, { isArchived: allArchived }))}>
              <span className="max-sm:hidden">{allArchived ? 'Unarchive' : 'Archive'}</span>
            </Button>
            <Menu className="w-56" trigger={({ toggle }) => (
              <Button size="sm" variant="ghost" icon={FolderInput} disabled={!count || busy} aria-label="Move to folder" onClick={toggle}><span className="max-sm:hidden">Move</span></Button>
            )}>
              {folders.length > 0 && <MenuLabel>Move to folder</MenuLabel>}
              {folders.map((f) => (
                <MenuItem key={f.id} onClick={() => run((id) => notesApi.update(id, { folderId: f.id }), (n) => `${plural(n)} moved to ${f.name}`)}>
                  <span className="flex min-w-0 items-center gap-2"><FolderDot color={f.color} /><span className="truncate">{f.name}</span></span>
                </MenuItem>
              ))}
              {folders.length > 0 && <MenuSeparator />}
              <MenuItem icon={FolderMinus} onClick={() => run((id) => notesApi.update(id, { folderId: null }), (n) => `${plural(n)} removed from their folder`)}>Remove from folder</MenuItem>
            </Menu>
            <Button size="sm" variant="ghost" icon={Trash2} disabled={!count || busy} aria-label="Move to Trash" className="hover:!text-danger-text"
              onClick={() => run((id) => notesApi.trash(id), (n) => `${plural(n)} moved to Trash`, (id) => notesApi.restore(id))}>
              <span className="max-sm:hidden">Trash</span>
            </Button>
          </>
        )}
        <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
        <IconButton label="Done selecting" shortcut="Esc" icon={X} onClick={onClear} />
      </div>
    </div>
  );
}

