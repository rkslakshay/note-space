import { DialogHeader, Modal } from './ui';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = isMac ? '⌘' : 'Ctrl';
const ALT = isMac ? '⌥' : 'Alt';

// Every shortcut listed here is implemented: app-wide ones in AppLayout, list ones in useNoteSelection,
// editor ones in NotePage and the Tiptap extensions' own keymaps.
const GROUPS = [
  ['Anywhere', [
    [[MOD, 'K'], 'Search and commands'],
    [[MOD, '\\'], 'Show or hide the sidebar'],
    [['?'], 'Keyboard shortcuts'],
  ]],
  ['Lists', [
    [['Shift', 'Click'], 'Select a range of notes'],
    [[MOD, 'A'], 'Select all loaded notes'],
    [['Esc'], 'Clear the selection'],
  ]],
  ['Writing', [
    [[MOD, 'S'], 'Save now'],
    [[MOD, '.'], 'Focus mode'],
    [[MOD, 'B'], 'Bold'],
    [[MOD, 'I'], 'Italic'],
    [[MOD, 'U'], 'Underline'],
    [[MOD, 'Shift', 'S'], 'Strikethrough'],
    [[MOD, 'E'], 'Inline code'],
    [[MOD, ALT, '1–3'], 'Heading 1 to 3'],
    [[MOD, 'Shift', '8'], 'Bulleted list'],
    [[MOD, 'Shift', '7'], 'Numbered list'],
    [[MOD, 'Shift', '9'], 'Checklist'],
    [[MOD, 'Shift', 'B'], 'Quote'],
    [[MOD, ALT, 'C'], 'Code block'],
    [[MOD, 'Z'], 'Undo'],
  ]],
];

export default function ShortcutsDialog({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} size="lg" labelledBy="shortcuts-title">
      <div className="p-5 sm:p-6">
        <DialogHeader id="shortcuts-title" title="Keyboard shortcuts" description="Press ? anywhere to open this list." />
        <div className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2">
          {GROUPS.map(([title, rows]) => (
            <section key={title} aria-labelledby={`keys-${title}`} className={title === 'Writing' ? 'sm:col-span-2' : ''}>
              <h4 id={`keys-${title}`} className="label-section mb-2">{title}</h4>
              <dl className={`grid gap-x-8 ${title === 'Writing' ? 'sm:grid-cols-2' : ''}`}>
                {rows.map(([keys, label]) => (
                  <div key={label} className="flex items-center justify-between gap-4 border-b border-line py-2 text-[13px] last:border-0">
                    <dt className="text-fg-2">{label}</dt>
                    <dd className="flex shrink-0 gap-1">{keys.map((k) => <kbd key={k} className="kbd">{k}</kbd>)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
