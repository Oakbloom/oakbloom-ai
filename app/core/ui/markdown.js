// Oakbloom - small, safe Markdown renderer. Everything is HTML-escaped first; only http(s) links are kept.
'use strict';

const Markdown = (() => {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function safeUrl(u) {
    // u is already escaped text; undo &amp; for parsing, re-escape for the attribute
    const raw = u.replace(/&amp;/g, '&');
    try { const p = new URL(raw); if (p.protocol === 'http:' || p.protocol === 'https:') return esc(p.href); } catch {}
    return null;
  }

  function inline(text) {
    // text is escaped. Protect code spans first.
    const codes = [];
    let s = text.replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    const links = [];
    const keep = html => { links.push(html); return `\u0001${links.length - 1}\u0001`; };
    s = s.replace(/\[([^\]\n]+)\]\(\s*(https?:\/\/(?:[^\s()]|\([^\s()]*\))+)(?:\s+&quot;[^\n]*?&quot;)?\s*\)/g, (m, label, url) => {
      const href = safeUrl(url);
      return href ? keep(`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`) : label;
    });
    s = s.replace(/(^|[\s(])(https?:\/\/(?:[^\s<()]|\([^\s<()]*\))*(?:[^\s<().,;:!?'"]|\([^\s<()]*\)))/g, (m, pre, url) => {
      const href = safeUrl(url);
      return href ? pre + keep(`<a href="${href}" target="_blank" rel="noopener noreferrer">${url}</a>`) : m;
    });
    s = s.replace(/\*\*((?:[^*\n]|\*[^*\n]+\*)+)\*\*/g, '<strong>$1</strong>')
         .replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>')
         .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
         .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
         .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => links[+i]);
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[+i]}</code>`);
  }

  const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());

  // 2.180.1: a code block starts with three or more marks, may have more words after its language (```python title="a.py"),
  // and ends with a line of at least as many marks and nothing else, so a block in a block keeps its place.
  const fenceOf = l => /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)([^`]*)$/.exec(l);
  const closes = (l, mark) => { const m = /^\s*(`{3,}|~{3,})\s*$/.exec(l); return !!m && m[1][0] === mark[0] && m[1].length >= mark.length; };

  function render(src) {
    const lines = esc(String(src || '').replace(/\r\n?/g, '\n')).split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      const fence = fenceOf(line);
      if (fence) {
        const body = []; i++;
        while (i < lines.length && !closes(lines[i], fence[1])) body.push(lines[i++]);
        const open = i >= lines.length;       // still streaming
        i++;
        const lang = fence[2] || '';
        out.push(`<div class="code${open ? ' open' : ''}"><div class="code-bar"><span>${lang || 'code'}</span><button type="button" class="copy">Copy</button></div><pre><code>${body.join('\n')}</code></pre></div>`);
        continue;
      }
      if (/^\s*$/.test(line)) { i++; continue; }

      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) { const n = Math.min(h[1].length + 1, 6); out.push(`<h${n}>${inline(h[2].replace(/\s*#+\s*$/, ''))}</h${n}>`); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

      if (/^\s*&gt;/.test(line)) {
        const q = [];
        while (i < lines.length && /^\s*&gt;/.test(lines[i])) q.push(lines[i++].replace(/^\s*&gt;\s?/, ''));
        out.push(`<blockquote>${render.inner(q.join('\n'))}</blockquote>`);
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(line); i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
        out.push('<div class="table"><table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
          rows.map(r => '<tr>' + head.map((_, k) => `<td>${inline(r[k] || '')}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>');
        continue;
      }

      const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
        const base = li[1].length;
        const ordered = /\d/.test(li[2]);
        const sameKind = m => m && m[1].length <= base + 1 && /\d/.test(m[2]) === ordered;
        const items = [];
        let fence = '';
        while (i < lines.length) {
          const l = lines[i];
          const m = ITEM.exec(l);
          if (!fence && sameKind(m)) { items.push({ first: m[3], rest: [] }); i++; continue; }
          if (!items.length) break;
          const cur = items[items.length - 1];
          if (fence) { cur.rest.push(l); if (closes(l, fence)) fence = ''; i++; continue; }
          if (/^\s*$/.test(l)) {
            // a blank line continues the list only if more of this item or another item follows
            let j = i + 1; while (j < lines.length && /^\s*$/.test(lines[j])) j++;
            if (j < lines.length && (/^\s{2,}\S/.test(lines[j]) || sameKind(ITEM.exec(lines[j])))) { cur.rest.push(''); i = j; continue; }
            break;
          }
          if (/^\s{2,}\S/.test(l) || (m && m[1].length > base + 1)) {
            const f = fenceOf(l); if (f) fence = f[1];
            cur.rest.push(l); i++; continue;
          }
          break;
        }
        const tag = ordered ? 'ol' : 'ul';
        const start = ordered ? parseInt(li[2], 10) : 1;
        out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>` + items.map(it => {
          const rest = it.rest;
          while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
          if (!rest.length) return `<li>${inline(it.first)}</li>`;
          const pad = Math.min(...rest.filter(r => r.trim()).map(r => r.match(/^\s*/)[0].length));
          return `<li>${inline(it.first)}${render.inner(rest.map(r => r.slice(pad)).join('\n'))}</li>`;
        }).join('') + `</${tag}>`);
        continue;
      }

      const para = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|&gt;|([-*+]|\d+[.)])\s)/.test(lines[i]) &&
             !(lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1]))) para.push(lines[i++]);
      if (!para.length) para.push(lines[i++]);
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    }
    return out.join('\n');
  }
  // nested blocks receive text that is already escaped: unescape once and render again
  render.inner = s => render(s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));

  return { render, esc };
})();
