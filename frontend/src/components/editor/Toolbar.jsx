import { useRef, useState } from 'react';
import { useEditorState } from '@tiptap/react';
import {
  Bold, ChevronDown, Code, Heading1, Heading2, Heading3, ImagePlus, Italic, Link2, List, ListChecks, ListOrdered,
  Minus, Pilcrow, Quote, Redo2, Strikethrough, Underline, Undo2,
} from 'lucide-react';
import {
  Button, DialogFooter, DialogHeader, Menu, MenuItem, Modal, Tooltip,
} from '../ui';

export function ToolButton({ active, disabled, onClick, title, shortcut, children, side = 'top', className = '' }) {
  return (
    <Tooltip label={title} shortcut={shortcut} side={side}>
      <button
        type="button"
        aria-label={title}
        aria-pressed={active === undefined ? undefined : active}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()} // keep the editor selection
        onClick={onClick}
        className={`flex h-8 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 transition-colors duration-100 disabled:opacity-35 ${
          active ? 'bg-accent-soft text-accent-text' : 'text-fg-2 hover:bg-surface-2 hover:text-fg'
        } ${className}`}
      >
        {children}
      </button>
    </Tooltip>
  );
}

const Divider = () => <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden="true" />;

export function LinkDialog({ open, initial, onClose, onSave }) {
  const [url, setUrl] = useState(initial);
  return (
    <Modal open={open} onClose={onClose} size="sm" labelledBy="link-dialog-title">
      <form className="p-5" onSubmit={(e) => { e.preventDefault(); onSave(url.trim()); }}>
        <DialogHeader id="link-dialog-title" title={initial ? 'Edit link' : 'Add link'} />
        <input autoFocus className="input mt-4" placeholder="https://example.com" value={url} aria-label="Link URL" onChange={(e) => setUrl(e.target.value)} />
        <DialogFooter>
          {initial && <Button variant="ghost" className="mr-auto !text-danger-text" onClick={() => onSave('')}>Remove link</Button>}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Apply</Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}

// Shared link insert/edit logic for the toolbar and the selection menu.
export function applyLink(editor, url, isLink) {
  const c = editor.chain().focus();
  if (!url) return c.extendMarkRange('link').unsetLink().run();
  const href = /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`;
  if (editor.state.selection.empty && !isLink) {
    return c.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href } }] }).run();
  }
  return c.extendMarkRange('link').setLink({ href }).run();
}

const STYLES = [
  { key: 'p', label: 'Text', icon: Pilcrow, run: (c) => c.setParagraph() },
  { key: 'h1', label: 'Heading 1', icon: Heading1, run: (c) => c.toggleHeading({ level: 1 }) },
  { key: 'h2', label: 'Heading 2', icon: Heading2, run: (c) => c.toggleHeading({ level: 2 }) },
  { key: 'h3', label: 'Heading 3', icon: Heading3, run: (c) => c.toggleHeading({ level: 3 }) },
];

// The formatting dock: floats at the bottom of the canvas so the page itself stays clear for writing.
export default function Toolbar({ editor, onPickImage }) {
  const fileRef = useRef(null);
  const [linkOpen, setLinkOpen] = useState(false);

  // Tiptap v3 doesn't re-render on every transaction; subscribe to just the state the toolbar needs.
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? {
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'),
      strike: e.isActive('strike'), code: e.isActive('code'),
      style: e.isActive('heading', { level: 1 }) ? 'h1' : e.isActive('heading', { level: 2 }) ? 'h2' : e.isActive('heading', { level: 3 }) ? 'h3' : 'p',
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'),
      quote: e.isActive('blockquote'), link: e.isActive('link'), href: e.getAttributes('link').href || '',
      canUndo: e.can().undo(), canRedo: e.can().redo(),
    } : null),
  });

  if (!editor || !s) return null;
  const c = () => editor.chain().focus();
  const current = STYLES.find((x) => x.key === s.style);

  return (
    <div className="pointer-events-none sticky bottom-3 z-20 flex justify-center pb-[env(safe-area-inset-bottom)]">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="no-scrollbar pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-card border border-line bg-surface px-1 py-1 shadow-md"
      >
        <Menu restoreFocus={false} align="left" className="w-44" trigger={({ toggle }) => (
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggle} aria-label={`Text style: ${current.label}`}
            className="flex h-8 w-[6.25rem] shrink-0 items-center justify-between gap-1 whitespace-nowrap rounded-md px-2 text-[13px] font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg">
            {current.label}<ChevronDown size={13} className="text-fg-3" aria-hidden="true" />
          </button>
        )}>
          {STYLES.map((st) => (
            <MenuItem key={st.key} icon={st.icon} checked={s.style === st.key} onClick={() => st.run(c()).run()}>{st.label}</MenuItem>
          ))}
        </Menu>
        <Divider />
        <ToolButton title="Bold" shortcut="Ctrl B" active={s.bold} onClick={() => c().toggleBold().run()}><Bold size={15} /></ToolButton>
        <ToolButton title="Italic" shortcut="Ctrl I" active={s.italic} onClick={() => c().toggleItalic().run()}><Italic size={15} /></ToolButton>
        <ToolButton title="Underline" shortcut="Ctrl U" active={s.underline} onClick={() => c().toggleUnderline().run()}><Underline size={15} /></ToolButton>
        <ToolButton title="Strikethrough" active={s.strike} onClick={() => c().toggleStrike().run()}><Strikethrough size={15} /></ToolButton>
        <ToolButton title="Inline code" active={s.code} onClick={() => c().toggleCode().run()}><Code size={15} /></ToolButton>
        <Divider />
        <ToolButton title="Bullet list" active={s.bullet} onClick={() => c().toggleBulletList().run()}><List size={16} /></ToolButton>
        <ToolButton title="Numbered list" active={s.ordered} onClick={() => c().toggleOrderedList().run()}><ListOrdered size={16} /></ToolButton>
        <ToolButton title="Checklist" active={s.task} onClick={() => c().toggleTaskList().run()}><ListChecks size={16} /></ToolButton>
        <ToolButton title="Quote" active={s.quote} onClick={() => c().toggleBlockquote().run()}><Quote size={15} /></ToolButton>
        <ToolButton title="Divider" onClick={() => c().setHorizontalRule().run()}><Minus size={15} /></ToolButton>
        <Divider />
        <ToolButton title="Link" active={s.link} onClick={() => setLinkOpen(true)}><Link2 size={15} /></ToolButton>
        <ToolButton title="Insert image" onClick={() => fileRef.current?.click()}><ImagePlus size={15} /></ToolButton>
        <Divider />
        <ToolButton title="Undo" shortcut="Ctrl Z" disabled={!s.canUndo} onClick={() => c().undo().run()}><Undo2 size={15} /></ToolButton>
        <ToolButton title="Redo" shortcut="Ctrl Shift Z" disabled={!s.canRedo} onClick={() => c().redo().run()}><Redo2 size={15} /></ToolButton>
        <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPickImage(f); }} />
      </div>
      {linkOpen && (
        <LinkDialog open initial={s.href} onClose={() => setLinkOpen(false)}
          onSave={(url) => { setLinkOpen(false); applyLink(editor, url, s.link); }} />
      )}
    </div>
  );
}
