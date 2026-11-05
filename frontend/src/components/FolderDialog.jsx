import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button, DialogFooter, DialogHeader, Field, Modal } from './ui';
import { foldersApi, errorMessage } from '../api/client';
import { FOLDER_COLORS } from '../utils/format';
import { useUI } from '../context/UIContext';
import { useWorkspace } from '../context/WorkspaceContext';

// Create (folder = null) or rename/recolor an existing folder.
export default function FolderDialog({ open, folder, onClose, onSaved }) {
  const { toast } = useUI();
  const { refresh } = useWorkspace();
  const [name, setName] = useState('');
  const [color, setColor] = useState('amber');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setName(folder?.name || '');
      setColor(folder?.color || 'amber');
      setError('');
    }
  }, [open, folder]);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setError('Give your folder a name');
    setSaving(true);
    try {
      const saved = folder
        ? await foldersApi.update(folder.id, { name: name.trim(), color })
        : await foldersApi.create({ name: name.trim(), color });
      await refresh();
      toast(folder ? 'Folder updated' : 'Folder created');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="sm" labelledBy="folder-dialog-title">
      <form onSubmit={submit} className="p-5">
        <DialogHeader id="folder-dialog-title" title={folder ? 'Edit folder' : 'New folder'} />
        <div className="mt-4">
          <Field id="folder-name" label="Name" error={error}>
            {(props) => <input {...props} autoFocus className="input" placeholder="e.g. Work" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setError(''); }} />}
          </Field>
        </div>
        <fieldset className="mt-4">
          <legend className="text-[13px] font-medium text-fg-2">Colour</legend>
          <div className="mt-2 flex flex-wrap gap-2" role="radiogroup">
            {Object.entries(FOLDER_COLORS).map(([key, c]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={color === key}
                aria-label={key}
                onClick={() => setColor(key)}
                className={`flex h-7 w-7 items-center justify-center rounded-full ${c.dot} ring-offset-2 ring-offset-surface transition-transform duration-150 hover:scale-110 ${color === key ? 'ring-2 ring-fg-3' : ''}`}
              >
                {color === key && <Check size={13} className="text-white" strokeWidth={3} />}
              </button>
            ))}
          </div>
        </fieldset>
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>{folder ? 'Save' : 'Create folder'}</Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
