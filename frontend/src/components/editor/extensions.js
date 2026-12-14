import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder, Selection } from '@tiptap/extensions';

// Image sources a note may contain: our own attachment URLs, http(s) and inline raster data. Anything
// else (javascript:, data:image/svg+xml, file:, protocol-relative //host) is dropped when parsed.
export const SAFE_SRC = /^(\/api\/attachments\/|https?:\/\/|data:image\/(png|jpe?g|gif|webp);)/i;

// How an image source is displayed. Only these load automatically:
//   'attachment'  this app's own attachment files: /api/attachments/<id>/file (relative or same-origin)
//   'inline'      data:image/png|jpeg|gif|webp (no request at all)
// Never loaded automatically (the page CSP also forbids them):
//   'remote'      a valid http(s) URL on another site: a placeholder with an explicit "Open image" link,
//                 because loading would tell that site the reader's IP address and when they read.
//   'invalid'     anything else (malformed URLs, URLs with credentials, other API paths such as
//                 /api/attachments/../account/export): a placeholder with no link and no request.
//   'missing'     no source (the parser dropped an unsafe one).
// The stored note HTML is never changed by this; it only decides what is rendered.
const ATTACHMENT_PATH = /^\/api\/attachments\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/file$/i;
const INLINE = /^data:image\/(png|jpe?g|gif|webp);/i;

export function classifyImageSrc(src, origin = window.location.origin) {
  if (!src) return 'missing';
  if (INLINE.test(src)) return 'inline';
  let url;
  try { url = new URL(src, origin); } catch { return 'invalid'; }
  const relative = src.startsWith('/') && !src.startsWith('//');
  if (!relative && !/^https?:\/\//i.test(src)) return 'invalid';
  if (url.username || url.password || !url.hostname) return 'invalid';
  if (url.origin === origin) return ATTACHMENT_PATH.test(url.pathname) && (!url.search || url.search === '?download=1') && !url.hash && !/\.\.|%2e/i.test(src) ? 'attachment' : 'invalid';
  return relative ? 'invalid' : 'remote';
}

export const isRemoteImage = (src) => classifyImageSrc(src) === 'remote';

// Placeholder built with DOM APIs (no HTML strings). For a remote image it names the host and offers
// to open the image in a new tab, so a request only ever happens when the reader clicks.
function imagePlaceholder(src, kind) {
  const box = document.createElement('div');
  box.className = 'remote-image';
  box.contentEditable = 'false';
  const text = document.createElement('span');
  text.className = 'remote-image-text';
  if (kind === 'remote') {
    const host = new URL(src).host;
    text.textContent = `Image from ${host} not loaded, to keep your reading private.`;
    const link = document.createElement('a');
    link.className = 'remote-image-link';
    link.href = src;
    link.target = '_blank';
    link.rel = 'noopener noreferrer nofollow';
    link.setAttribute('referrerpolicy', 'no-referrer');
    link.textContent = 'Open image';
    link.setAttribute('aria-label', `Open image from ${host} in a new tab`);
    box.append(text, link);
  } else {
    text.textContent = 'Image not shown: its address is not a valid image link.';
    box.append(text);
  }
  return box;
}

const SafeImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const { src, alt, title } = node.attrs;
      const kind = classifyImageSrc(src);
      if (kind !== 'attachment' && kind !== 'inline') {
        return { dom: imagePlaceholder(src, kind), update: (next) => next.type === node.type && next.attrs.src === src };
      }
      const img = document.createElement('img');
      img.src = src;
      if (alt) img.alt = alt;
      if (title) img.title = title;
      return { dom: img, update: (next) => next.type === node.type && next.attrs.src === src && next.attrs.alt === alt && next.attrs.title === title };
    };
  },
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
