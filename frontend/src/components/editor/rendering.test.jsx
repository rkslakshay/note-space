// Note HTML is rendered through the editor's schema. These tests feed it hostile and remote content and
// check what actually reaches the DOM: no script, no event handlers, no unsafe links, no remote images.
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { Editor } from '@tiptap/core';
import ReadOnlyContent from './ReadOnlyContent';
import { buildExtensions } from './extensions';

const ID = '319b6cdd-245a-442d-9ff7-9ebc6d5951fe';
const HOSTILE = [
  '<p>before</p>',
  '<script>window.__xss = "script"</script>',
  '<img src="x" onerror="window.__xss = \'onerror\'">',
  '<p onclick="window.__xss = \'onclick\'">click</p>',
  '<p><a href="javascript:window.__xss=1">js link</a></p>',
  '<p><a href="JaVaScRiPt:window.__xss=1">mixed-case js link</a></p>',
  '<p><a href="data:text/html,<script>alert(1)</script>">data link</a></p>',
  '<p><a href="https://ok.example/page">good link</a></p>',
  '<iframe src="https://evil.example"></iframe>',
  '<style>body{display:none}</style>',
  '<p>after</p>',
].join('');

async function renderNote(html) {
  const view = render(<ReadOnlyContent html={html} />);
  await waitFor(() => expect(view.container.querySelector('.ProseMirror')).not.toBeNull());
  return view.container.querySelector('.ProseMirror');
}

describe('rendering stored note HTML', () => {
  it('drops scripts, event handlers, iframes and styles', async () => {
    window.__xss = undefined;
    const root = await renderNote(HOSTILE);
    expect(root.textContent).toContain('before');
    expect(root.textContent).toContain('after');
    expect(root.querySelector('script, iframe, style')).toBeNull();
    expect(root.querySelector('[onerror], [onclick], [onload]')).toBeNull();
    expect(window.__xss).toBeUndefined();
  });

  it('keeps safe links and removes javascript:/data: link targets', async () => {
    const root = await renderNote(HOSTILE);
    const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://ok.example/page');
    expect(hrefs.some((h) => h && /^\s*(javascript|data|vbscript):/i.test(h))).toBe(false);
    const good = [...root.querySelectorAll('a')].find((a) => a.getAttribute('href') === 'https://ok.example/page');
    expect(good.getAttribute('rel')).toContain('noopener');
    expect(good.getAttribute('rel')).toContain('noreferrer');
  });

  it('shows remote images as a placeholder with an explicit, safe link and loads nothing', async () => {
    const root = await renderNote('<img src="https://images.example.org/tracker.png?u=1"><img src="http://plain.example.net/a.gif">');
    expect(root.querySelector('img')).toBeNull();
    const boxes = root.querySelectorAll('.remote-image');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].textContent).toContain('images.example.org');
    const link = boxes[0].querySelector('a');
    expect(link.getAttribute('href')).toBe('https://images.example.org/tracker.png?u=1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(link.getAttribute('aria-label')).toBe('Open image from images.example.org in a new tab');
  });

  it('names the host as text, so a crafted host cannot inject markup', async () => {
    const root = await renderNote('<img src="https://evil.example/x.png?<b>bold</b>">');
    expect(root.querySelector('.remote-image b')).toBeNull();
    expect(root.querySelector('.remote-image-text').textContent).toBe('Image from evil.example not loaded, to keep your reading private.');
  });

  it('shows unsafe or malformed sources as a placeholder with no link', async () => {
    const root = await renderNote([
      '<img src="https://user:secret@creds.example.com/x.png">',
      '<img src="/api/attachments/../account/export">',
      '<img src="//evil.example/x.png">',
      '<img src="javascript:alert(1)">',
    ].join(''));
    expect(root.querySelector('img')).toBeNull();
    const boxes = [...root.querySelectorAll('.remote-image')];
    expect(boxes.length).toBeGreaterThanOrEqual(2);
    for (const box of boxes) expect(box.querySelector('a')).toBeNull();
    expect(root.innerHTML).not.toContain('secret');
  });

  it('still displays uploaded attachment images', async () => {
    const root = await renderNote(`<img src="/api/attachments/${ID}/file" alt="diagram">`);
    const img = root.querySelector('img');
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe(`/api/attachments/${ID}/file`);
    expect(img.getAttribute('alt')).toBe('diagram');
  });
});

describe('editing a note with remote images', () => {
  it('saves the original image sources unchanged (only the display differs)', () => {
    const html = '<p>text</p><img src="https://images.example.org/tracker.png?u=1"><p>more</p>';
    const editor = new Editor({ element: document.createElement('div'), extensions: buildExtensions(), content: html });
    expect(editor.getHTML()).toContain('src="https://images.example.org/tracker.png?u=1"');
    editor.commands.insertContentAt(editor.state.doc.content.size, '<p>appended</p>');
    expect(editor.getHTML()).toContain('src="https://images.example.org/tracker.png?u=1"');
    editor.destroy();
  });

  it('never creates an <img> element for a remote source in the editable view', () => {
    const spy = vi.spyOn(HTMLImageElement.prototype, 'setAttribute');
    const el = document.createElement('div');
    const editor = new Editor({ element: el, extensions: buildExtensions(), content: '<img src="https://tracker.example/p.png">' });
    expect(el.querySelector('img')).toBeNull();
    expect(spy.mock.calls.some(([name, value]) => name === 'src' && String(value).includes('tracker.example'))).toBe(false);
    editor.destroy();
  });
});
