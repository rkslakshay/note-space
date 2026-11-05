import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { notesApi, errorMessage } from '../api/client';
import { useUI } from '../context/UIContext';

// Starting content for a new checklist note (Tiptap task-list HTML).
export const EMPTY_CHECKLIST = '<ul data-type="taskList"><li data-checked="false" data-type="taskItem"><p></p></li></ul>';

export function useCreateNote() {
  const navigate = useNavigate();
  const { toast } = useUI();
  const [creating, setCreating] = useState(false);

  const createNote = useCallback(async (data = {}) => {
    setCreating(true);
    try {
      const note = await notesApi.create(data);
      navigate(`/notes/${note.id}`, { state: { isNew: true } });
    } catch (err) {
      toast(errorMessage(err, 'Could not create note'), 'error');
    } finally {
      setCreating(false);
    }
  }, [navigate, toast]);

  return { createNote, creating };
}
