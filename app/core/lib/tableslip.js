// Oakbloom Core - a digit copied wrong into a table of the answer (2.210; seen: South 6,637.50 in the chat, 5,637.50 in the workbook it had
// just made). Mended only when nothing is left to guess: the table does not add up, exactly one of its numbers is in no step and no message
// of the chat, and the number that makes it add up is there, and looks the same but for a digit or two. No tokens, no extra round.
'use strict';
const TOTAL = /^[\s*_]*(?:grand\s+|sub)?(?:total(?:t|s|er|a)?|sum|summa|delsumma|totalsumma)\b/i;
const SHAPE = /^([^\d\n]*?)(-?\d{1,3}(?:[ ,.\u00a0\u202f']\d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d+)?)([^\d\n]*)$/;
const cents = n => Math.round(n * 100);
// What a written number can mean, in cents: "5,637" is 5637, or 5.637 where a comma is the decimal sign.
function meanings(t) {
  const out = new Set(), s = t.replace(/[ \u00a0\u202f']/g, ''), plain = Number(s); if (!isNaN(plain)) out.add(cents(plain));
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) out.add(cents(Number(s.replace(/,/g, ''))));
  if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s)) out.add(cents(Number(s.replace(/\./g, '').replace(',', '.'))));
  if (/^-?\d+,\d+$/.test(s)) out.add(cents(Number(s.replace(',', '.'))));
  return [...out].filter(n => !isNaN(n));
}
function numbersIn(texts) {
  const known = new Set();
  for (const t of texts) for (const re of [/-?\d{1,3}(?:[ ,.\u00a0\u202f']\d{3})+(?:[.,]\d+)?(?!\d)/g, /-?\d+(?:[.,]\d+)?/g]) for (const m of String(t || '').matchAll(re)) for (const n of meanings(m[0])) known.add(Math.abs(n));
  return known;
}
// The same way of writing, with another number in it; '' when it does not fit.
function rewrite(was, n) {
  const digits = was.replace(/\D/g, ''), dec = (/[.,](\d{1,2})$/.exec(was) || ['', ''])[1].length, now = String(Math.round(Math.abs(n) / 10 ** (2 - dec)));
  if (now.length !== digits.length || (n < 0) !== /^-/.test(was) || Math.abs(n) % 10 ** (2 - dec)) return '';
  let i = 0; return was.replace(/\d/g, () => now[i++]);
}
function tablesOf(text, least = 3) {
  const out = []; let cur = null;
  for (const line of String(text || '').split('\n')) { if (/^\s*\|.*\|\s*$/.test(line)) { if (!cur) out.push(cur = []); cur.push(line.trim().slice(1, -1).split('|').map(c => c.trim())); } else cur = null; }
  return out.filter(t => t.length > least && t[1].every(c => /^:?-{2,}:?$/.test(c))).map(t => [t[0], ...t.slice(2)]);
}
function mendTables(text, texts) {
  const tables = tablesOf(text); if (!tables.length) return { text, mended: [] };
  const known = numbersIn(texts), mended = [];
  const cell = c => { const m = SHAPE.exec(String(c || '').replace(/\*\*/g, '')); if (!m || /%/.test(m[3]) || /[\p{L}]\s*$/u.test(m[1])) return null; const all = meanings(m[2]); return all.length ? { was: m[2], n: all[all.length - 1] } : null; };
  const check = (parts, total) => {
    if (!total || parts.length < 2 || parts.some(p => !p)) return;
    const sum = parts.reduce((a, p) => a + p.n, 0), off = total.n - sum; if (!off) return;
    const strange = [...parts, total].filter(p => !known.has(Math.abs(p.n))); if (strange.length !== 1) return;
    const x = strange[0], right = x === total ? sum : x.n + off, now = known.has(Math.abs(right)) ? rewrite(x.was, right) : '';
    if (now && [...now].filter((c, i) => c !== x.was[i]).length <= 2 && !mended.some(m => m.was === x.was)) mended.push({ was: x.was, now });
  };
  for (const [head, ...rows] of tables) {
    const totals = rows.map((r, i) => (TOTAL.test(r[0]) ? i : -1)).filter(i => i >= 0);
    if (totals.length === 1 && totals[0] === rows.length - 1) for (let c = 1; c < head.length; c++) check(rows.slice(0, -1).map(r => cell(r[c])), cell(rows[rows.length - 1][c]));
    const last = head.length - 1; if (last > 2 && TOTAL.test(head[last])) for (const r of rows) check(r.slice(1, last).map(cell), cell(r[last]));
  }
  for (const m of mended) text = text.replace(new RegExp(`(?<![\\d.,])${m.was.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![.,]?\\d)`, 'g'), m.now);
  return { text, mended };
}
module.exports = { mendTables, numbersIn, tablesOf, meanings, rewrite };
