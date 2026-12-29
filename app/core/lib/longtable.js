// Oakbloom Core - a long table attached to a message (2.203): the message shows how it begins, how it ends and the rows that are
// unlike the others; the rest is in the saved file (lib/attached.js). With all rows in front of it a model added them up in its
// head or typed them into its program again: minutes for a small sum, and mistakes. Only for tables of numbers and short cells:
// a list of comments is something to read.
'use strict';
const MOST = 40, FIRST = 12, ODD = 6;

// The rows of a CSV text, each with its own text and the line it begins on. A quoted cell may hold line breaks.
function rowsOf(text, sep) {
  const out = []; let cells = [], cell = '', quoted = false, from = 0, line = 1, start = 1;
  const end = i => { cells.push(cell); const raw = text.slice(from, i).replace(/\r$/, ''); if (raw.trim()) out.push({ cells: cells.map(c => c.trim()), raw, line: start }); cells = []; cell = ''; from = i + 1; start = line + 1; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === sep) { cells.push(cell); cell = ''; } else if (c === '\n') end(i); else cell += c;
    if (c === '\n') line++;
  }
  if (quoted) return null;                                               // a quote that never ends: not a table this can read
  end(text.length); return out;
}
const POINT = /^[-+]?\d+(\.\d+)?$/, COMMA = /^[-+]?\d+(,\d+)?$/, bare = c => c.replace(/ \[=.*\]$/s, '');
function shorten(text, sep) {
  const rows = rowsOf(text, sep); if (!rows || rows.length <= MOST + 1) return null;
  const body = rows.slice(1), width = rows[0].cells.length; if (width < 2) return null;
  if (body.reduce((n, r) => n + r.raw.length, 0) / body.length / width > 25) return null;
  const like = rows[0].cells.map((_, c) => [POINT, COMMA].map(re => ({ re, n: body.filter(r => re.test(bare(r.cells[c] || ''))).length })).sort((a, b) => b.n - a.n)[0]).map(x => (x.n >= body.length * 0.8 ? x.re : null));
  if (!like.some(Boolean)) return null;
  const hidden = body.slice(FIRST - 1, -1), last = body[body.length - 1];
  const odd = hidden.filter(r => r.cells.length !== width || like.some((re, c) => re && !re.test(bare(r.cells[c]))));
  return rows.slice(0, FIRST).map(r => r.raw).join('\n') + `\n(… ${hidden.length} more rows, only in the saved file: work with that.${odd.length ? ` Unlike the others among them: ${odd.slice(0, ODD).map(r => `line ${r.line}: ${r.raw}`).join(' | ')}${odd.length > ODD ? ` and ${odd.length - ODD} more` : ''}.` : ''} The last one:)\n${last.raw}`;
}
// What the message shows instead of the text, or null when it shows the text.
function short(name, text) {
  if (/^\[doc:/.test(text)) return null;
  if (/\.(csv|tsv)$/i.test(name)) { const top = text.split('\n', 1)[0], sep = ['\t', ';', ','].map(s => [s, top.split(s).length]).sort((a, b) => b[1] - a[1])[0][0]; return shorten(text, sep); }
  if (!/\.xls[xm]$/i.test(name)) return null;
  let cut = false;
  const out = text.split(/(?=^## Sheet: )/m).map(part => {
    const m = /^(## Sheet: .*\n)([\s\S]*?)(\n\n\(Cells with formulas[^\n]*\)\s*|\s*)$/.exec(part), s = m && shorten(m[2], ','); if (!s) return part;
    cut = true; return m[1] + s + m[3];
  }).join('');
  return cut ? out : null;
}
module.exports = { short };
