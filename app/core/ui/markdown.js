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

  // 2.204: small formulas that a model writes as LaTeX ($2,480 \times 0.175 = 434$, $\rightarrow$) as plain signs, in the window and
  // the terminal. One with a command that is not here stays as it was written, and so does money: "$5 and $6".
  const SIGNS = { times: '×', cdot: '·', div: '÷', pm: '±', approx: '≈', sim: '~', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', equiv: '≡', propto: '∝', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←',
    longrightarrow: '→', Rightarrow: '⇒', implies: '⇒', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓', degree: '°', circ: '°', angle: '∠', sum: '∑', prod: '∏', int: '∫', partial: '∂', in: '∈', cup: '∪', cap: '∩', dots: '…', ldots: '…', cdots: '…', checkmark: '✓', bullet: '•',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', Phi: 'Φ',
    quad: ' ', qquad: ' ', left: '', right: '', big: '', Big: '', displaystyle: '', log: 'log', ln: 'ln', sin: 'sin', cos: 'cos', tan: 'tan', min: 'min', max: 'max' };
  const raised = t => (/^[\d+\-−n]+$/.test(t) ? [...t].map(c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c] || { '+': '⁺', n: 'ⁿ' }[c] || '⁻').join('') : t === '°' ? t : '^' + (t.length > 1 ? `(${t})` : t));
  const lowered = t => (/^\d+$/.test(t) ? [...t].map(c => '₀₁₂₃₄₅₆₇₈₉'[c]).join('') : '_' + t);
  const group = t => (/^\(.*\)$|^[\p{L}\d.,°%]*$/u.test(t) ? t : `(${t})`);
  function tex(src) {
    let t = src, before; const kept = [], keep = s => `\u0002${kept.push(s) - 1}\u0002`;
    t = t.replace(/\\(?:text|mathrm|mathbf|mathit|textbf|operatorname)\s*\{([^{}]*)\}/g, (m, w) => keep(w)).replace(/\\([%$#&_{}])/g, (m, c) => keep(c)).replace(/\\[,;:! ]/g, ' ');
    do {
      before = t;
      t = t.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (m, a, b) => `${group(a.trim())}/${group(b.trim())}`).replace(/\\sqrt\s*\{([^{}]*)\}/g, (m, a) => `√${group(a.trim())}`)
        .replace(/\\boxed\s*\{([^{}]*)\}/g, '$1').replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (m, w) => (Object.hasOwn(SIGNS, w) ? SIGNS[w] : m))
        .replace(/\^\s*(?:\{([^{}\\]*)\}|([^\s{}\\]))/g, (m, a, b) => raised((a ?? b).trim())).replace(/_(?:\{([^{}\\]*)\}|([A-Za-z\d]))/g, (m, a, b) => keep(lowered((a ?? b).trim())));
    } while (t !== before);
    if (/[\\{}]/.test(t)) return null;
    while (/\u0002/.test(t)) t = t.replace(/\u0002(\d+)\u0002/g, (m, i) => kept[+i]);
    return t.replace(/ {2,}/g, ' ').trim();
  }
  const isTex = t => /\\[A-Za-z%$,]|\^[\d{A-Za-z]|(?:^|[^A-Za-z\d_])[A-Za-z]_[\dA-Za-z{]/.test(t) || /^(?:[A-Za-z]|[\d.,]+)$/.test(t);
  // One formula at the start of the text: [its length, its plain words], or null.
  const TEX = /^(?:\$\$([^$\n]{1,400})\$\$|\$((?=[^\s$])(?:\\\$|[^$\n]){1,300})(?<!\s)\$(?![\w$])|\\\(([^\n]{1,300}?)\\\)|\\\[([^\n]{1,400}?)\\\])/;
  function formula(s) {
    const m = TEX.exec(s); if (!m) return null;
    const src = m[1] ?? m[2] ?? m[3] ?? m[4]; if (m[2] !== undefined && !isTex(src)) return null;
    const t = tex(src); return t === null ? null : [m[0].length, t];
  }

  function inline(text) {
    // text is escaped. Protect code spans first.
    const codes = [];
    let s = text.replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    const links = [];
    const keep = html => { links.push(html); return `\u0001${links.length - 1}\u0001`; };
    if (/[$\\]/.test(s)) {
      let done = '', at = 0;
      for (let i = 0; i < s.length; i++) {
        if (s[i] !== '$' && s[i] !== '\\') continue;
        const f = formula(s.slice(i, i + 420)), one = f ? null : /^\\([$*_#|~[\]])/.exec(s.slice(i, i + 2));   // \$ and \* are the sign itself
        if (f || one) { done += s.slice(at, i) + keep(f ? f[1] : one[1]); i += (f ? f[0] : 2) - 1; at = i + 1; }
      }
      s = done + s.slice(at);
    }
    // 2.215: a picture file named in the answer ("![Sales by shop](chart.png)") stands with its step already: here only its words, as a caption
    s = s.replace(/!\[([^\]\n]*)\]\(\s*(?!https?:)[^()\n]*?\.(?:png|jpe?g|svg|webp|gif)\s*\)/gi, (m, label) => (label.trim() ? keep(`<em>${label}</em>`) : ''));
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
         .replace(/(^|[^*\w])\*(?!\s|\.\w)([^*\n]*[^*\s])\*(?!\w|\.\w)/g, '$1<em>$2</em>')
         .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
         .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    while (/\u0001\d/.test(s)) s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => links[+i]);   // a formula can stand in a link
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[+i]}</code>`);
  }

  const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());

  // 2.180.1: a code block starts with three or more marks, may have more words after its language (```python title="a.py"),
  // and ends with a line of at least as many marks and nothing else, so a block in a block keeps its place.
  const fenceOf = l => /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)([^`]*)$/.exec(l);
  const closes = (l, mark) => { const m = /^\s*(`{3,}|~{3,})\s*$/.exec(l); return !!m && m[1][0] === mark[0] && m[1].length >= mark.length; };

  // 2.201: colours in code: comments, strings, numbers, keywords and calls. Works on text that is already escaped and only
  // puts spans round it, so what is copied is the same as before. A language it does not know stays in one colour.
  const LANGS = {};
  const family = (names, f) => names.split(' ').forEach(n => { LANGS[n] = f; });
  const S2 = '&quot;(?:\\\\[^\\n]|(?!&quot;)[^\\n\\\\])*&quot;', S1 = '&#39;(?:\\\\[^\\n]|(?!&#39;)[^\\n\\\\])*&#39;', HASH = '(?:^|(?<=[\\s;(]))#[^\\n]*', SLASH = '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
  const code = (comment, string, words, any) => ({ words: new Set(words.split(' ')), any, re: new RegExp(`(${comment})|(${string})|(&(?:[a-z]+|#\\d+);)|(\\b\\d[\\w.]*)|([A-Za-z_$][\\w$]*)(?=(\\s*\\()?)`, 'gm') });
  family('python py', code(HASH, `&quot;&quot;&quot;[\\s\\S]*?(?:&quot;&quot;&quot;|$(?![\\s\\S]))|${S2}|${S1}`, 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None match case self'));
  family('bash sh shell zsh console', code(HASH, `${S2}|${S1}`, 'if then else elif fi for in do done while until case esac function return export local set unset source sudo exit'));
  family('powershell ps1 pwsh', code(HASH, `${S2}|${S1}`, 'if else elseif foreach for while do switch function param return try catch finally throw in begin process end', true));
  family('yaml yml toml ini conf ruby rb r perl dockerfile makefile', code(HASH, `${S2}|${S1}`, 'true false null yes no def end do class module require if else elsif unless while return FROM RUN COPY CMD WORKDIR ENV'));
  const C_WORDS = 'as async await break case catch class const continue default delete do else enum export extends false final finally for from function get if implements import in instanceof interface let new null of package private protected public return set static super switch this throw true try type typeof undefined var void while yield';
  family('javascript js jsx typescript ts tsx mjs json jsonc json5', code(SLASH, `${S2}|${S1}|\`(?:\\\\[\\s\\S]|[^\`\\\\])*\``, C_WORDS));
  family('c h cpp c++ cs csharp java go rust rs php swift kotlin kt scala dart arduino', code(SLASH, `${S2}|${S1}`, `${C_WORDS} auto bool byte char double float fn func impl int long match mod mut namespace nil override pub ref short signed sizeof string struct template trait typedef uint union unsigned use using val virtual where nullptr include define`));
  family('css scss less', code('\\/\\*[\\s\\S]*?(?:\\*\\/|$)', `${S2}|${S1}`, 'important media keyframes import supports from to'));
  family('sql', code('--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)', `${S2}|${S1}`, 'select from where and or not insert into values update set delete create table alter drop join left right inner outer on as order by group having limit union distinct null primary key foreign references index view case when then else end in is like between exists', true));
  const span = (c, t) => `<span class="${c}">${t}</span>`;
  function colours(text, lang) {
    const l = lang.toLowerCase();
    if (text.length > 60000) return text;
    if (l === 'diff' || l === 'patch') return text.replace(/^(\+.*)|^(-.*)|^(@@.*)/gm, (m, a, d) => span(a ? 'c-add' : d ? 'c-del' : 'c-com', m));
    if (/^(html?|xml|svg|vue)$/.test(l)) return text.replace(/(&lt;!--[\s\S]*?(?:--&gt;|$(?![\s\S])))|(&lt;\/?)([\w:-]+)|(&quot;(?:(?!&quot;)[^\n])*&quot;)/g, (m, com, lt, tag) => (com ? span('c-com', m) : tag ? lt + span('c-key', tag) : span('c-str', m)));
    const f = LANGS[l]; if (!f) return text;
    return text.replace(f.re, (m, com, str, ent, num, word, call) => (com ? span('c-com', m) : str ? span('c-str', m) : num ? span('c-num', m) : !word ? m
      : f.words.has(f.any ? word.toLowerCase() : word) ? span('c-key', m) : call ? span('c-fn', m) : m));
  }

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
        out.push(`<div class="code${open ? ' open' : ''}"><div class="code-bar"><span>${lang || 'code'}</span><button type="button" class="copy">Copy</button></div><pre><code>${colours(body.join('\n'), lang)}</code></pre></div>`);
        continue;
      }
      if (/^\s*$/.test(line)) { i++; continue; }

      const sum = /^\s*(\$\$|\\\[)\s*$/.exec(line), ends = sum && lines.indexOf(sum[1] === '$$' ? '$$' : '\\]', i + 1);   // a formula on lines of its own
      if (sum && ends > i && ends - i < 12) { const t = tex(lines.slice(i + 1, ends).join(' ')); if (t !== null) { out.push(`<p>${t}</p>`); i = ends + 1; continue; } }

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

  return { render, esc, formula };
})();
if (typeof module !== 'undefined') module.exports = Markdown;   // the terminal reads its formulas the same way
