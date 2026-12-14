import { BookOpen, CalendarCheck, ClipboardList, GraduationCap, NotebookPen, Users } from 'lucide-react';
import { DialogHeader, Modal } from './ui';
import { TEMPLATES } from '../utils/templates';
import { useCreateNote } from '../hooks/useCreateNote';

const ICONS = { meeting: Users, lecture: GraduationCap, journal: NotebookPen, project: ClipboardList, reading: BookOpen, weekly: CalendarCheck };

// Starts a new note from a template. Existing notes are never touched.
export default function TemplateDialog({ open, onClose }) {
  const { createNote, creating } = useCreateNote();
  const use = async (t) => {
    await createNote({ title: t.title, content: t.content });
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} labelledBy="template-title" size="lg">
      <div className="p-5">
        <DialogHeader id="template-title" title="New note from a template" description="Creates a new note; nothing you’ve written is changed." />
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {TEMPLATES.map((t) => {
            const Icon = ICONS[t.id];
            return (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => use(t)}
                  className="flex h-full w-full items-start gap-3 rounded-control border border-line bg-canvas p-3 text-left transition-colors hover:border-accent hover:bg-accent-soft focus-visible:border-accent disabled:opacity-60"
                >
                  <Icon size={18} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
                  <span>
                    <span className="block text-sm font-medium text-fg">{t.name}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-fg-3">{t.description}</span>
                  </span>
                </button>
              </li>
            );
          })}
      </ul>
      </div>
    </Modal>
  );
}
