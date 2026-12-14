import { describe, expect, it } from 'vitest';
import { classifyImageSrc, isRemoteImage } from './extensions';

const ORIGIN = 'https://notes.example.app';
const ID = '319b6cdd-245a-442d-9ff7-9ebc6d5951fe';

describe('classifyImageSrc: which images may load automatically', () => {
  it.each([
    [`/api/attachments/${ID}/file`, 'attachment'],
    [`${ORIGIN}/api/attachments/${ID}/file`, 'attachment'],
    [`/api/attachments/${ID}/file?download=1`, 'attachment'],
    ['data:image/png;base64,iVBORw0KGgo=', 'inline'],
    ['data:image/webp;base64,UklGR', 'inline'],
  ])('%s loads (%s)', (src, kind) => {
    expect(classifyImageSrc(src, ORIGIN)).toBe(kind);
  });

  it.each([
    ['https://images.example.org/tracker.png?u=1'],
    ['http://plain.example.net/a.gif'],
    ['https://cdn.example.com:8443/pic.jpg'],
  ])('%s is remote: never loaded, offered as a link', (src) => {
    expect(classifyImageSrc(src, ORIGIN)).toBe('remote');
    expect(isRemoteImage(src)).toBe(true);
  });

  it.each([
    ['credentials', 'https://user:secret@creds.example.com/x.png'],
    ['username only', 'https://user@creds.example.com/x.png'],
    ['traversal to another API path', '/api/attachments/../account/export'],
    ['encoded traversal', `/api/attachments/%2e%2e/account/export`],
    ['another same-origin API path', '/api/account/export'],
    ['same-origin absolute non-attachment', `${ORIGIN}/api/notes`],
    ['attachment id that is not a uuid', '/api/attachments/abc/file'],
    ['attachment with other query', `/api/attachments/${ID}/file?x=1`],
    ['attachment with fragment', `/api/attachments/${ID}/file#x`],
    ['protocol-relative', '//evil.example/x.png'],
    ['javascript:', 'javascript:alert(1)'],
    ['JavaScript: mixed case', 'JaVaScRiPt:alert(1)'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['svg data', 'data:image/svg+xml,<svg onload=alert(1)>'],
    ['html data', 'data:text/html,<script>alert(1)</script>'],
    ['file:', 'file:///etc/passwd'],
    ['blob: from elsewhere', 'blob:https://evil.example/123'],
    ['malformed', 'https://'],
    ['relative path', 'pic.png'],
  ])('%s is rejected', (_label, src) => {
    expect(classifyImageSrc(src, ORIGIN)).toBe('invalid');
  });

  it('a missing source is reported as missing (renders a placeholder, requests nothing)', () => {
    expect(classifyImageSrc(null, ORIGIN)).toBe('missing');
    expect(classifyImageSrc('', ORIGIN)).toBe('missing');
  });
});
