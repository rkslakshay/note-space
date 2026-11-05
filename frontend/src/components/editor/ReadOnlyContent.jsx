import { EditorContent, useEditor } from '@tiptap/react';
import { buildExtensions } from './extensions';

// Renders stored note HTML read-only through the editor's schema (never via innerHTML), so it looks
// exactly like the note and anything the schema doesn't allow is dropped.
export default function ReadOnlyContent({ html }) {
  const editor = useEditor({ extensions: buildExtensions(), content: html || '', editable: false }, [html]);
  return <EditorContent editor={editor} className="ns-readonly" />;
}
