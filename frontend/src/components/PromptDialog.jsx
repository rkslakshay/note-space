import { useEffect, useState } from 'react';
import { Button, DialogFooter, DialogHeader, Modal } from './ui';
import { errorMessage } from '../api/client';

// Single-field dialog; `onSubmit(value)` may throw to show an inline error.
export default function PromptDialog({ open, title, label, initialValue = '', placeholder, submitText = 'Save', maxLength = 60, onSubmit, onClose }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setValue(initialValue); setError(''); }
  }, [open, initialValue]);

  const submit = async (e) => {
    e.preventDefault();
    if (!value.trim()) return setError('This field is required');
    setBusy(true);
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="sm" labelledBy="prompt-title">
      <form onSubmit={submit} className="p-5">
        <DialogHeader id="prompt-title" title={title} description={label} />
        <input autoFocus className="input mt-4" value={value} maxLength={maxLength} placeholder={placeholder}
          aria-label={title} aria-invalid={!!error} onChange={(e) => { setValue(e.target.value); setError(''); }} />
        {error && <p className="mt-2 text-[13px] text-danger-text" role="alert">{error}</p>}
        <DialogFooter>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>{submitText}</Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
