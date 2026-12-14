// Version history compares note versions with these helpers.
import { describe, expect, it } from 'vitest';
import { diffLines, htmlToLines } from './diff';

describe('htmlToLines', () => {
  it('turns note HTML into one readable line per block', () => {
    const html = '<h2>Plan</h2><p>First <strong>bold</strong> line</p><ul><li><p>item</p></li></ul>'
      + '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>done</p></li><li data-type="taskItem" data-checked="false"><p>todo</p></li></ul>'
      + '<img src="/x" alt="chart"><hr><pre><code>code()</code></pre>';
    expect(htmlToLines(html)).toEqual(['Plan', 'First bold line', '• item', '☑ done', '☐ todo', '[Image: chart]', '———', 'code()']);
  });

  it('parses inertly: handlers in the HTML never run', () => {
    window.__diffXss = undefined;
    htmlToLines('<img src="x" onerror="window.__diffXss = 1"><script>window.__diffXss = 2</script><p>ok</p>');
    expect(window.__diffXss).toBeUndefined();
  });

  it('handles empty input', () => {
    expect(htmlToLines('')).toEqual([]);
    expect(htmlToLines(null)).toEqual([]);
  });
});

describe('diffLines', () => {
  it('reports added, removed and unchanged lines in order', () => {
    expect(diffLines(['a', 'b', 'c'], ['a', 'c', 'd'])).toEqual([
      { type: 'same', text: 'a' }, { type: 'removed', text: 'b' }, { type: 'same', text: 'c' }, { type: 'added', text: 'd' },
    ]);
  });

  it('shows identical versions as unchanged', () => {
    expect(diffLines(['x', 'y'], ['x', 'y']).every((l) => l.type === 'same')).toBe(true);
  });

  it('falls back to showing both sides for very large notes', () => {
    const big = Array.from({ length: 1500 }, (_, i) => `line ${i}`);
    const other = Array.from({ length: 1500 }, (_, i) => `row ${i}`);
    const out = diffLines(big, other);
    expect(out).toHaveLength(3000);
    expect(out.slice(0, 1500).every((l) => l.type === 'removed')).toBe(true);
  });
});
