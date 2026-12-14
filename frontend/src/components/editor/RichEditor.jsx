import { useEffect, useRef } from 'react';
import { attachmentUrl } from '../../api/client';
import { EditorContent, useEditor } from '@tiptap/react';
import { buildExtensions } from './extensions';
import Toolbar from './Toolbar';
import SelectionMenu from './SelectionMenu';

// `onUploadImage(file)` uploads and resolves to an attachment; the image is then embedded in the note.
export default function RichEditor({ content, editable = true, onChange, onUploadImage }) {
  const insertImage = useRef(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  const editor = useEditor({
    extensions: buildExtensions({ placeholder: 'Start writing…' }),
    content,
    editable,
    onUpdate: ({ editor: e }) => changeRef.current?.(e.isEmpty ? '' : e.getHTML()),
    editorProps: {
      // ProseMirror already gives the editable area role="textbox"; this names it for screen readers.
      attributes: { 'aria-label': 'Note body', 'aria-multiline': 'true' },
      handleClickOn: (_view, _pos, node, _nodePos, event) => {
        // Ctrl/Cmd+click opens links while editing.
        const link = event.target.closest?.('a');
        if (link && (event.ctrlKey || event.metaKey)) { window.open(link.href, '_blank', 'noopener'); return true; }
        return false;
      },
      handleDrop: (view, event) => {
        const file = event.dataTransfer?.files?.[0];
        if (!file || !file.type.startsWith('image/') || !view.editable) return false;
        event.preventDefault();
        insertImage.current?.(file);
        return true;
      },
      handlePaste: (view, event) => {
        const file = [...(event.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
        if (!file || !view.editable) return false;
        event.preventDefault();
        insertImage.current?.(file);
        return true;
      },
    },
  });

  insertImage.current = async (file) => {
    const attachment = await onUploadImage?.(file);
    if (attachment && editor) {
      editor.chain().focus().setImage({ src: attachmentUrl(attachment.id), alt: attachment.originalName }).run();
    }
  };

  // `false` = don't emit an update event (which would trigger a needless save).
  useEffect(() => { editor?.setEditable(editable, false); }, [editor, editable]);

  return (
    <div>
      {editable && editor && <SelectionMenu editor={editor} />}
      <EditorContent editor={editor} className="pb-8" />
      {editable && <Toolbar editor={editor} onPickImage={(file) => insertImage.current(file)} />}
    </div>
  );
}
