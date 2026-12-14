import { describe, expect, it } from 'vitest';
import { htmlToMarkdown, markdownFileName } from './markdown';

describe('htmlToMarkdown', () => {
  it('converts the editor’s block and inline nodes', () => {
    const md = htmlToMarkdown('<h2>Plan</h2><p>Some <strong>bold</strong>, <em>italic</em> and <code>x = 1</code>.</p><blockquote><p>Quote</p></blockquote><hr><pre><code>let a;</code></pre>', 'My note');
    expect(md).toBe('# My note\n\n## Plan\n\nSome **bold**, *italic* and `x = 1`.\n\n> Quote\n\n---\n\n```\nlet a;\n```\n');
  });

  it('converts bullet, numbered, nested and task lists', () => {
    const md = htmlToMarkdown('<ul><li><p>One</p><ul><li><p>Inner</p></li></ul></li><li><p>Two</p></li></ul><ol><li><p>First</p></li></ol><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done</p></li><li data-type="taskItem" data-checked="false"><p>Open</p></li></ul>');
    expect(md).toBe('- One\n  - Inner\n- Two\n\n1. First\n\n- [x] Done\n- [ ] Open\n');
  });

  it('never runs scripts or event handlers while parsing', () => {
    window.__pwned = false;
    const md = htmlToMarkdown('<p>Hi</p><script>window.__pwned = true</script><img src="x" onerror="window.__pwned = true">');
    expect(window.__pwned).toBe(false);
    expect(md).not.toMatch(/script|onerror/);
  });

  it('keeps only http(s)/mailto links and escapes Markdown characters in text', () => {
    expect(htmlToMarkdown('<p><a href="javascript:alert(1)">click</a> <a href="https://example.com/a b">site</a></p>')).toBe('click [site](https://example.com/a%20b)\n');
    expect(htmlToMarkdown('<p>*not bold* and [not](a link) # no heading</p>')).toBe('\\*not bold\\* and \\[not\\](a link) \\# no heading\n');
    expect(htmlToMarkdown('<p>1. not a list</p>')).toBe('1\\. not a list\n');
  });

  it('makes safe file names', () => {
    expect(markdownFileName('Plan: Q1 / "launch"')).toBe('Plan Q1 launch.md');
    expect(markdownFileName('')).toBe('Untitled.md');
    expect(markdownFileName('../../etc/passwd')).toBe('etcpasswd.md');
  });
});
