// Oakbloom Core - amounts written in two ways in one table (2.204). Seen in 3 of 3 jobs: "310,50" among "1250.00" was read as nothing by
// pandas, the total was too low, and the answer said that the comma had been taken care of. The message now says which cells those are.
'use strict';
const DOT = /^-?\d+\.\d+$/, COMMA = /^-?\d+,\d{1,2}$/;
function cells(line, sep) { const out = []; let s = '', q = false; for (const c of line) { if (c === '"') q = !q; else if (c === sep && !q) { out.push(s.trim()); s = ''; } else s += c; } out.push(s.trim()); return out; }
// A line for the model, or ''.
function note(name, text) {
  if (!/\.(csv|tsv)$/i.test(String(name)) || typeof text !== 'string' || text.length > 5e6) return '';
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim()); if (lines.length < 3) return '';
  const sep = ['\t', ';', ','].map(s => [s, cells(lines[0], s).length]).sort((a, b) => b[1] - a[1])[0][0], head = cells(lines[0], sep), cols = head.map(() => ({ dot: 0, comma: [], none: [] }));
  lines.slice(1).forEach((l, i) => cells(l, sep).forEach((c, k) => { if (!cols[k]) return; if (DOT.test(c)) cols[k].dot++; else if (COMMA.test(c)) cols[k].comma.push([c, i + 2]); else if (!c) cols[k].none.push(i + 2); }));
  const bad = cols.map((c, k) => [head[k], c]).filter(([, c]) => c.dot && c.comma.length).slice(0, 3);
  // 2.208: one to three amounts missing in a column that is otherwise full of them: the user should hear of it.
  const gaps = cols.map((c, k) => [head[k], c]).filter(([, c]) => c.dot >= 10 && c.none.length && c.none.length <= 3).slice(0, 2);
  const empty = gaps.length ? `In ${name} no amount is given in ${gaps.map(([h, c]) => `line ${c.none.join(', ')} of the column "${h.slice(0, 40)}"`).join('; ')}: tell the user.` : '';
  if (!bad.length) return empty && `(${empty})`;
  return `(In ${name} some amounts have a decimal comma: ${bad.map(([h, c]) => `${c.comma.length} in the column "${h.slice(0, 40)}", such as ${c.comma[0][0]} in line ${c.comma[0][1]}, which is ${c.comma[0][0].replace(',', '.')}`).join('; ')}. Change the comma to a point before you add up, or they are left out.${empty && ` ${empty}`})`;
}
// 2.208: the same for the tables a command names. (Seen: only the first 20 lines were looked at, then awk -F, cut "310,50" in two; the
// month was 310.50 short and nobody was told.) told: the tables already spoken of in this chat.
function inCommand(command, folders, told) {
  const fs = require('node:fs'), path = require('node:path'), out = [];
  for (const m of String(command).slice(0, 20000).matchAll(/"([^"\n]{1,300}\.[ct]sv)"|'([^'\n]{1,300}\.[ct]sv)'|((?:\\ |[^\s"'`;|&<>()=])+\.[ct]sv)\b/gi)) for (const cwd of [].concat(folders)) {
    const f = path.resolve(cwd, (m[1] || m[2] || m[3].replace(/\\ /g, ' ')).replace(/^~(?=[\\/])/, require('node:os').homedir()));
    if (/^[\\/]{2}/.test(f)) continue;
    try {
      const st = fs.statSync(f), key = `${f} ${st.mtimeMs}`; if (told.has(key) || !st.isFile() || st.size > 5e6 || out.length >= 3) continue; told.add(key);
      const n = note(path.basename(f), fs.readFileSync(f, 'utf8')); if (n) out.push(`\n[Oakbloom: ${n.slice(1, -1)} Read it with a program that knows CSV (python3's csv module, Import-Csv), not by cutting at the commas.]`);
    } catch { /* not there */ }
  }
  return out.join('');
}
module.exports = { note, inCommand };
