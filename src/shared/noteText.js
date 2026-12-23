/** A note's rich text as plain Markdown-ish text an agent can read. */
export function noteText(html) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const inline = (node) => Array.from(node.childNodes).map(walkInline).join('');
  function walkInline(n) {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    const tag = n.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'strong' || tag === 'b') return `**${inline(n)}**`;
    if (tag === 'em' || tag === 'i') return `_${inline(n)}_`;
    if (tag === 'code') return `\`${n.textContent}\``;
    if (tag === 'a') return `[${inline(n)}](${n.getAttribute('href') || ''})`;
    if (tag === 'img') return `[picture: ${n.getAttribute('alt') || 'image'}]`;
    return inline(n);
  }
  const out = [];
  function block(n, depth = 0) {
    if (n.nodeType === 3) {
      const t = n.textContent.trim();
      if (t) out.push(t);
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) out.push(`${'#'.repeat(Number(tag[1]))} ${inline(n).trim()}`);
    else if (tag === 'p') { const t = inline(n).trim(); if (t) out.push(t); }
    else if (tag === 'ul' || tag === 'ol') {
      Array.from(n.children).forEach((li, i) => {
        const checked = li.getAttribute('data-checked');
        const mark = checked != null ? (checked === 'true' ? '[x] ' : '[ ] ') : '';
        out.push(`${'  '.repeat(depth)}${tag === 'ol' ? `${i + 1}.` : '-'} ${mark}${inline(li).trim()}`);
      });
    } else if (tag === 'table') {
      Array.from(n.querySelectorAll('tr')).forEach(tr => out.push(`| ${Array.from(tr.children).map(c => c.textContent.trim()).join(' | ')} |`));
    } else if (tag === 'pre') out.push('```\n' + n.textContent + '\n```');
    else if (tag === 'blockquote') out.push(`> ${inline(n).trim()}`);
    else if (tag === 'hr') out.push('---');
    else if (tag === 'img') out.push(walkInline(n));
    else Array.from(n.childNodes).forEach(c => block(c, depth));
  }
  Array.from(doc.body.childNodes).forEach(c => block(c));
  return out.join('\n\n');
}
