// Converts a note's editor HTML to Markdown for download. The HTML is parsed with DOMParser into an
// inert document (scripts never run, nothing is loaded), and only the editor's own node types are
// converted; anything else contributes its text only. Markdown special characters in text are escaped
// so the output reads back as the same text.
const escape = (s) => s.replace(/([\\`*_[\]#<>|])/g, '\\$1')
  .replace(/^(\s*)([-+])(\s)/gm, '$1\\$2$3') // "- x" would become a bullet
  .replace(/^(\s*)(\d+)\.(\s)/gm, '$1$2\\.$3'); // "1. x" would become a numbered item

function inline(node) {
  if (node.nodeType === 3) return escape(node.nodeValue.replace(/\s+/g, ' '));
  if (node.nodeType !== 1) return '';
  const inner = () => [...node.childNodes].map(inline).join('');
  switch (node.tagName) {
    case 'STRONG': case 'B': return wrap('**', inner());
    case 'EM': case 'I': return wrap('*', inner());
    case 'S': case 'DEL': return wrap('~~', inner());
    case 'CODE': return `\`${node.textContent.replace(/`/g, '\u02cb')}\``;
    case 'BR': return '  \n';
    case 'A': {
      const href = node.getAttribute('href') || '';
      return /^(https?:|mailto:)/i.test(href) ? `[${inner()}](${href.replace(/[()\s]/g, encodeURIComponent)})` : inner();
    }
    case 'IMG': {
      const alt = escape(node.getAttribute('alt') || 'image');
      const src = node.getAttribute('src') || '';
      return /^https?:/i.test(src) ? `![${alt}](${src.replace(/[()\s]/g, encodeURIComponent)})` : `[${alt}]`;
    }
    default: return inner();
  }
}
// Keeps markers outside surrounding spaces ("** bold **" isn't bold in Markdown).
const wrap = (m, s) => (s.trim() ? s.replace(/^(\s*)(.*?)(\s*)$/s, `$1${m}$2${m}$3`) : s);

function block(node, depth = 0) {
  if (node.nodeType === 3) return node.nodeValue.trim() ? `${escape(node.nodeValue.trim())}\n\n` : '';
  if (node.nodeType !== 1) return '';
  const indent = '  '.repeat(depth);
  switch (node.tagName) {
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6':
      return `${'#'.repeat(Number(node.tagName[1]))} ${inline(node).trim()}\n\n`;
    case 'P': { const t = inline(node).trim(); return t ? `${t}\n\n` : ''; }
    case 'BLOCKQUOTE': {
      const body = [...node.childNodes].map((c) => block(c)).join('').trim();
      return `${body.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n`;
    }
    case 'PRE': return `\`\`\`\n${node.textContent.replace(/```/g, '`\u200b``')}\n\`\`\`\n\n`;
    case 'HR': return '---\n\n';
    case 'UL': case 'OL': {
      const task = node.getAttribute('data-type') === 'taskList';
      const items = [...node.children].filter((li) => li.tagName === 'LI').map((li, i) => {
        const marker = task ? `- [${li.getAttribute('data-checked') === 'true' ? 'x' : ' '}]` : node.tagName === 'OL' ? `${i + 1}.` : '-';
        const own = [...li.childNodes].filter((c) => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)));
        const nested = [...li.childNodes].filter((c) => c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName));
        const text = own.map((c) => (c.nodeType === 1 && c.tagName === 'P' ? inline(c) : c.nodeType === 1 && c.tagName === 'LABEL' ? '' : c.nodeType === 1 && c.tagName === 'DIV' ? [...c.childNodes].map(inline).join(' ') : inline(c))).join(' ').trim();
        return `${indent}${marker} ${text}\n${nested.map((n) => block(n, depth + 1)).join('')}`;
      }).join('');
      return depth ? items : `${items}\n`;
    }
    default: return [...node.childNodes].map((c) => block(c, depth)).join('');
  }
}

export function htmlToMarkdown(html, title = '') {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const body = [...doc.body.childNodes].map((n) => block(n)).join('').replace(/\n{3,}/g, '\n\n').trim();
  const heading = title.trim() ? `# ${escape(title.trim())}\n\n` : '';
  return `${heading}${body}\n`;
}

// A safe file name for the download: letters, digits, spaces, dashes; never empty.
export const markdownFileName = (title) => `${(title || 'Untitled').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled'}.md`;
