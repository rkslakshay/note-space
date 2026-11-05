import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder, Selection } from '@tiptap/extensions';

// Only allow images from our own attachment URLs, http(s) or inline raster data.
const SAFE_SRC = /^(\/api\/attachments\/|https?:\/\/|data:image\/(png|jpe?g|gif|webp);)/i;
const SafeImage = Image.extend({
  addAttributes() {
    const attrs = this.parent?.() ?? {};
    return {
      ...attrs,
      src: {
        ...attrs.src,
        parseHTML: (el) => {
          const src = el.getAttribute('src')?.trim() ?? '';
          return SAFE_SRC.test(src) ? src : null;
        },
      },
    };
  },
});

// One schema for the editor and every read-only view (e.g. version previews), so stored HTML is
// always rendered through the same sanitising parser.
export function buildExtensions({ placeholder } = {}) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
    SafeImage.configure({ inline: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    // Editable views only: placeholder text, and the selection stays visible while a menu has focus.
    ...(placeholder ? [Placeholder.configure({ placeholder }), Selection] : []),
  ];
}
