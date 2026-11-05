const BLOCKS = 'h1, h2, h3, p, pre, img, hr';

// Turns note HTML into one plain-text line per block. DOMParser documents are inert: scripts don't
// run and images don't load.
export function htmlToLines(html) {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  const lines = [];
  for (const el of doc.body.querySelectorAll(BLOCKS)) {
    if (el.tagName === 'P' && el.closest('pre')) continue;
    if (el.tagName === 'IMG') { lines.push(`[Image${el.alt ? `: ${el.alt}` : ''}]`); continue; }
    if (el.tagName === 'HR') { lines.push('———'); continue; }
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const task = el.closest('li[data-type="taskItem"]');
    const prefix = /^H[1-3]$/.test(el.tagName) ? '' : task ? (task.dataset.checked === 'true' ? '☑ ' : '☐ ') : el.closest('li') ? '• ' : '';
    lines.push(prefix + text);
  }
  return lines;
}

/**
 * Line diff (longest common subsequence) from `before` to `after`.
 * Returns [{ type: 'same' | 'removed' | 'added', text }].
 */
export function diffLines(before, after) {
  const n = before.length;
  const m = after.length;
  if (n * m > 2_000_000) {
    // Too large to diff cheaply; show both sides in full.
    return [...before.map((text) => ({ type: 'removed', text })), ...after.map((text) => ({ type: 'added', text }))];
  }
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = before[i] === after[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) { out.push({ type: 'same', text: before[i] }); i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) out.push({ type: 'removed', text: before[i++] });
    else out.push({ type: 'added', text: after[j++] });
  }
  while (i < n) out.push({ type: 'removed', text: before[i++] });
  while (j < m) out.push({ type: 'added', text: after[j++] });
  return out;
}
