import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * Multi-select for a list of notes. Click a checkbox to toggle; Shift+click selects the range from the
 * last click; Ctrl/Cmd+A selects every loaded note; Escape clears. `mode` is the explicit "Select"
 * mode (needed on touch screens, which have no hover to reveal the checkboxes).
 */
export function useNoteSelection(notes, resetKey) {
  const [ids, setIds] = useState(() => new Set());
  const [mode, setMode] = useState(false);
  const notesRef = useRef(notes);
  notesRef.current = notes || [];
  const anchor = useRef(null);
  const active = mode || ids.size > 0;

  const clear = useCallback(() => { setIds(new Set()); setMode(false); anchor.current = null; }, []);
  useEffect(clear, [resetKey, clear]);

  // Notes that left the list (deleted, moved out of view) leave the selection too.
  useEffect(() => {
    if (!notes) return;
    setIds((prev) => {
      const present = new Set(notes.map((n) => n.id));
      const next = new Set([...prev].filter((id) => present.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [notes]);

  const onSelect = useCallback((note, event) => {
    const list = notesRef.current;
    // Read the anchor now: the state updater below may run after it has moved to this note.
    const from = event?.shiftKey ? anchor.current : null;
    setIds((prev) => {
      const next = new Set(prev);
      if (from) {
        const a = list.findIndex((n) => n.id === from);
        const b = list.findIndex((n) => n.id === note.id);
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(list[i].id);
          return next;
        }
      }
      if (next.has(note.id)) next.delete(note.id); else next.add(note.id);
      return next;
    });
    anchor.current = note.id;
  }, []);

  const selectAll = useCallback(() => { setIds(new Set(notesRef.current.map((n) => n.id))); setMode(true); }, []);

  // Dragging a selected note drags the whole selection; otherwise just that note.
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const getDragIds = useCallback((note) => (idsRef.current.has(note.id) ? [...idsRef.current] : [note.id]), []);

  useEffect(() => {
    const onKey = (e) => {
      if (isTyping(document.activeElement) || document.querySelector('[role="dialog"]')) return;
      if (e.key === 'Escape' && (idsRef.current.size || mode)) { e.preventDefault(); clear(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && notesRef.current.length) { e.preventDefault(); selectAll(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clear, selectAll, mode]);

  const selection = useMemo(() => ({ ids, active, onSelect, getDragIds }), [ids, active, onSelect, getDragIds]);
  return { selection, ids, active, mode, setMode, clear, selectAll };
}
