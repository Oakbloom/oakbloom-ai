// Oakbloom Core - amounts written in two ways in one table (2.204). Seen in 3 of 3 jobs: "310,50" among "1250.00" was read as nothing by
// pandas, the total was too low, and the answer said that the comma had been taken care of. The message now says which cells those are.
'use strict';
const DOT = /^-?\d+\.\d+$/, COMMA = /^-?\d+,\d{1,2}$/;
function cells(line, sep) { const out = []; let s = '', q = false; for (const c of line) { if (c === '"') q = !q; else if (c === sep && !q) { out.push(s.trim()); s = ''; } else s += c; } out.push(s.trim()); return out; }
// A line for the model, or ''.
function note(name, text) {
  if (!/\.(csv|tsv)$/i.test(String(name)) || typeof text !== 'string' || text.length > 5e6) return '';
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim()); if (lines.length < 3) return '';
  const sep = ['\t', ';', ','].map(s => [s, cells(lines[0], s).length]).sort((a, b) => b[1] - a[1])[0][0], head = cells(lines[0], sep), cols = head.map(() => ({ dot: 0, comma: [] }));
  lines.slice(1).forEach((l, i) => cells(l, sep).forEach((c, k) => { if (!cols[k]) return; if (DOT.test(c)) cols[k].dot++; else if (COMMA.test(c)) cols[k].comma.push([c, i + 2]); }));
  const bad = cols.map((c, k) => [head[k], c]).filter(([, c]) => c.dot && c.comma.length).slice(0, 3); if (!bad.length) return '';
  return `(In ${name} some amounts have a decimal comma: ${bad.map(([h, c]) => `${c.comma.length} in the column "${h.slice(0, 40)}", such as ${c.comma[0][0]} in line ${c.comma[0][1]}, which is ${c.comma[0][0].replace(',', '.')}`).join('; ')}. Change the comma to a point before you add up, or they are left out.)`;
}
module.exports = { note };
