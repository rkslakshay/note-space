import { useCallback, useMemo } from 'react';
import { notesApi, errorMessage } from '../api/client';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';

// Shared note actions with toasts/confirmations. `onDone(note, action)` lets callers update local state.
export function useNoteActions(onDone) {
  const { toast, confirm } = useUI();
  const { refresh } = useWorkspace();

  const run = useCallback(async (fn, success, note, action, undo) => {
    try {
      const updated = await fn();
      onDone?.(updated || note, action);
      refresh().catch(() => {});
      if (success) toast(success, 'success', undo);
      return true;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return false;
    }
  }, [onDone, refresh, toast]);

  // Stable between renders, so memoised note cards only re-render when their own note changes.
  return useMemo(() => {
    const togglePin = (note) =>
      run(() => notesApi.update(note.id, { isPinned: !note.isPinned }), note.isPinned ? 'Unpinned' : 'Pinned', note, 'pin');

    const toggleArchive = (note) =>
      run(() => notesApi.update(note.id, { isArchived: !note.isArchived }),
        note.isArchived ? 'Moved back to notes' : 'Note archived', note, 'archive',
        note.isArchived ? undefined : { label: 'Undo', onClick: () => run(() => notesApi.update(note.id, { isArchived: false }), 'Restored', note, 'archive') });

    const trash = (note) =>
      run(() => notesApi.trash(note.id).then(() => null), 'Moved to Trash', note, 'trash',
        { label: 'Undo', onClick: () => run(() => notesApi.restore(note.id).then(() => null), 'Note restored', note, 'restore') });

    const restore = (note) => run(() => notesApi.restore(note.id).then(() => null), 'Note restored', note, 'restore');

    const destroy = async (note) => {
      const ok = await confirm({
        title: 'Delete forever?',
        message: `"${note.title || 'Untitled'}" and its attachments will be permanently deleted. This can't be undone.`,
        confirmText: 'Delete forever',
        danger: true,
      });
      return ok && run(() => notesApi.destroy(note.id).then(() => null), 'Note permanently deleted', note, 'destroy');
    };

    const moveToFolder = (note, folderId, folderName) =>
      run(() => notesApi.update(note.id, { folderId }), folderId ? `Moved to ${folderName}` : 'Removed from folder', note, 'move');

    return { togglePin, toggleArchive, trash, restore, destroy, moveToFolder };
  }, [run, confirm]);
}
