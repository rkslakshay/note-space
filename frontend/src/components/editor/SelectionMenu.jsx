import { useEffect, useRef, useState } from 'react';
import { useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Bold, Check, Code, Italic, Link2, Strikethrough, Underline, Unlink, X } from 'lucide-react';
import { ToolButton, applyLink } from './Toolbar';

// Compact formatting menu that floats above a text selection. The link button turns the menu into an
// inline URL field, so adding a link never leaves the text.
export default function SelectionMenu({ editor }) {
  const [linking, setLinking] = useState(false);
  const [url, setUrl] = useState('');
  const input = useRef(null);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'),
      strike: e.isActive('strike'), code: e.isActive('code'), link: e.isActive('link'), href: e.getAttributes('link').href || '',
    }),
  });
  const c = () => editor.chain().focus();

  useEffect(() => {
    const reset = () => setLinking(false);
    editor.on('selectionUpdate', reset);
    return () => editor.off('selectionUpdate', reset);
  }, [editor]);

  useEffect(() => { if (linking) input.current?.focus(); }, [linking]);

  const startLink = () => { setUrl(s.href); setLinking(true); };
  const finish = (value) => {
    setLinking(false);
    applyLink(editor, value, s.link);
  };

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'top', offset: 8 }}
      shouldShow={({ editor: e, state, from, to }) => e.isEditable && from !== to && !state.selection.node && !e.isActive('codeBlock')}
      className="z-30 flex items-center gap-0.5 rounded-card border border-line bg-surface p-1 shadow-md"
    >
      {linking ? (
        <form className="flex items-center gap-0.5" onSubmit={(e) => { e.preventDefault(); if (url.trim()) finish(url.trim()); }}>
          <input
            ref={input}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setLinking(false); c().run(); } }}
            placeholder="Paste or type a link"
            aria-label="Link URL"
            className="h-8 w-[min(14rem,60vw)] rounded-md bg-transparent px-2 text-[13px] text-fg outline-none placeholder:text-fg-4 focus-visible:outline-none"
          />
          <ToolButton title="Apply link" side="bottom" onClick={() => url.trim() && finish(url.trim())}><Check size={14} /></ToolButton>
          {s.link && <ToolButton title="Remove link" side="bottom" onClick={() => finish('')}><Unlink size={14} /></ToolButton>}
          <ToolButton title="Cancel" side="bottom" onClick={() => { setLinking(false); c().run(); }}><X size={14} /></ToolButton>
        </form>
      ) : (
        <>
          <ToolButton title="Bold" side="bottom" active={s.bold} onClick={() => c().toggleBold().run()}><Bold size={14} /></ToolButton>
          <ToolButton title="Italic" side="bottom" active={s.italic} onClick={() => c().toggleItalic().run()}><Italic size={14} /></ToolButton>
          <ToolButton title="Underline" side="bottom" active={s.underline} onClick={() => c().toggleUnderline().run()}><Underline size={14} /></ToolButton>
          <ToolButton title="Strikethrough" side="bottom" active={s.strike} onClick={() => c().toggleStrike().run()}><Strikethrough size={14} /></ToolButton>
          <ToolButton title="Inline code" side="bottom" active={s.code} onClick={() => c().toggleCode().run()}><Code size={14} /></ToolButton>
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden="true" />
          <ToolButton title="Link" side="bottom" active={s.link} onClick={startLink}><Link2 size={14} /></ToolButton>
        </>
      )}
    </BubbleMenu>
  );
}
