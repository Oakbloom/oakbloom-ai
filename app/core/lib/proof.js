// Oakbloom Core - the finished answer against what was really made (2.224). Code, not instructions: the same for every model, and no token
// when all is right. What can only be one thing is put right here; what a program cannot decide goes back to the model once, and what is
// still wrong after that is said under the answer.
//   check({ text, rows, books }) -> { text, mended: [{ was, now }], wrong: [{ tell, show }] }
//   books: the workbooks of this answer, [{ name, buffer }]. rows: the chat's messages.
'use strict';
const sums = require('./sums'), { numbersIn, meanings, rewrite } = require('./tableslip');
const ABOUT = /\b(?:about|around|roughly|approx\w*|almost|nearly|over|under|more than|less than|rounded|some|ca|cirka|ungefär|runt|nästan|drygt|knappt|över|under|avrundat|omkring)\s*$|[~≈<>]\s*$/iu;
const escaped = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WHOLE = s => new RegExp(`(?<![\\d.,])${escaped(s)}(?![.,]?\\d)`, 'g');
const NUMBER = /(?<![\p{L}\d.,:/#_-])\d{1,3}(?:[ ,.\u00a0\u202f'’]\d{3})+(?:[.,]\d{1,2})?(?![\d\p{L}:/_-]|[.,]\d)|(?<![\p{L}\d.,:/#_-])\d{3,}(?:[.,]\d{1,2})?(?![\d\p{L}:/_-]|[.,]\d)/gu;

// The numbers of a workbook in cents, each with the words of its row.
function bookNumbers(books) {
  const out = [];
  for (const b of books || []) {
    let got; try { got = require('./sheetfix').read(b.buffer); } catch { continue; }
    for (const s of got.sheets) {
      const words = new Map(); for (const c of s.cells.values()) if (typeof c.value === 'string' && !c.formula) { const r = /\d+$/.exec(c.ref)[0]; words.set(r, [...(words.get(r) || []), c.value.trim().toLowerCase()]); }
      for (const c of s.cells.values()) if (typeof c.value === 'number' && Number.isFinite(c.value)) out.push({ n: Math.round(c.value * 100), cell: c.ref, book: b.name, words: words.get(/\d+$/.exec(c.ref)[0]) || [] });
    }
  }
  return out;
}
// One digit another, or two beside each other in the wrong order.
function slip(a, b) {
  const x = String(a), y = String(b); if (x.length !== y.length || x.length < 4) return false;
  const d = [...x].map((c, i) => (c !== y[i] ? i : -1)).filter(i => i >= 0);
  return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && x[d[0]] === y[d[1]] && x[d[1]] === y[d[0]]);
}
// "Costs 22,200" where the workbook of this answer says 22,199, and 22,200 is nowhere in the chat.
function besideBook(text, rows, books) {
  const cells = bookNumbers(books); if (!cells.length) return [];
  const known = numbersIn(rows.flatMap(r => (r.role === 'assistant' ? [] : [String(r.content || ''), JSON.stringify((r.data && r.data.args) || '')]))); for (const c of cells) known.add(Math.abs(c.n));
  const out = [], plain = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, m => m.replace(/[^\n]/g, ' ')), totals = new Set(cells.map(c => Math.abs(c.n)).filter(n => n >= 100000));
  for (const line of plain.split('\n')) for (const m of line.matchAll(NUMBER)) {
    const all = meanings(m[0]); if (!all.length || known.has(Math.max(...all)) || /^\s?%/.test(line.slice(m.index + m[0].length)) || ABOUT.test(line.slice(0, m.index)) || /^(?:19|20)\d\d$/.test(m[0])) continue;
    const n = Math.max(...all), whole = n % 100 === 0; if (whole && [...known].some(k => Math.round(k / 100) * 100 === n && k % 100)) continue;      // 5,638 for 5637.5 is a rounded number
    const fits = f => [...totals].filter(k => (k % 100 === 0) === whole && f(k)), round = /0$/.test(String(n / 100)) ? fits(k => Math.abs(k - n) <= 0.002 * k && Math.abs(k - n) < 1000) : [], near = round.length ? round : fits(k => slip(n, k)); if (near.length !== 1) continue;
    const now = rewrite(m[0], near[0]); if (now && now !== m[0] && !out.some(x => x.was === m[0])) out.push({ was: m[0], now });
  }
  return out;
}

const PLACE = /\[(?:(?:your|recipient|sender|company|landlord|bank|phone|e-?mail|address|date|name|city|postal|zip|signature|insert|add|fill|ditt|din|dina|mottagar\w*|avsändar\w*|företag\w*|hyresvärd\w*|telefon\w*|e-post\w*|adress\w*|datum|namn|ort|postnummer|underskrift|fyll|ange|skriv)\b[^\]\n]{0,60})\](?!\()/giu;
// What the document leaves for the user to fill in and the answer does not speak of.
function toFill(text, rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'), last = new Map();
  for (const r of rows.slice(at + 1)) if (r.role === 'tool' && r.data && r.data.ok !== false && !r.data.notWritten && r.data.name === 'create_document' && r.data.args) last.set(String(r.data.args.path), r.data);
  const found = [...last.values()].map(d => ({ name: String(d.file || d.args.path).split(/[\\/]/).pop(), holes: [...new Set([...String(d.args.markdown || d.args.content || '').matchAll(PLACE)].map(m => m[0]))] })).filter(x => x.holes.length);
  if (!found.length || /\[|\b(?:fill in|placeholder\w*|replace the|bracket\w*|blanks?|fyll(?:a)? i|hakparentes\w*|klammer\w*|byt(?:a)? ut|platshållare\w*|ersätt)\b/iu.test(String(text || ''))) return null;
  return found;
}

// Numbers of the text that was to be translated and that the translation does not have.
const TRANSLATE = /\b(?:translat\w*|översätt\w*|in (?:swedish|english|german|french|spanish|norwegian|danish|finnish)|(?:till|på) (?:svenska|engelska|tyska|franska|spanska|norska|danska|finska))\b/iu;
function lostNumbers(source, made, asked) {
  if (!TRANSLATE.test(String(asked || '')) || /\b(?:summar\w*|short\w*|only|part|sammanfatt\w*|kort\w*|bara|del)\b/iu.test(asked)) return [];
  const have = numbersIn([made]), flat = String(made || '').replace(/\D/g, ' '), all = [...new Set([...String(source || '').matchAll(/(?<![\p{L}\d.,-])\d{1,3}(?:[ ,.\u00a0\u202f]\d{3})+(?:[.,]\d+)?(?!\d)|(?<![\p{L}\d.,-])\d{2,}(?:[.,]\d+)?(?![\d\p{L}])/gu)].map(m => m[0]))];
  if (all.length < 3) return [];
  const lost = all.filter(t => !meanings(t).some(n => have.has(n)) && !new RegExp(`(?<!\\d)${t.replace(/\D/g, '\\D?')}(?!\\d)`).test(flat));
  return lost.length <= Math.max(1, all.length * 0.34) ? lost : [];
}

const CHANGED = /(?:^|[.!:\n]\s*|\b(?:done|klart)\b\W*)(?:\*\*)?(?:(?:I|jag)(?:['’]ve| have| har)?|har jag(?: nu)?)\s+(?:(?:now|just|also|nu|också|även)\s+)*(?:changed|updated|fixed|moved|removed|replaced|adjusted|corrected|increased|enlarged|renamed|rewritten|rewrote|ändrat|uppdaterat|rättat|fixat|flyttat|bytt|justerat|ökat|gjort om|tagit bort)\b/iu;
// "I've made the background dark blue", in a chat with files, in an answer that did nothing at all.
function nothingDone(text, rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'); if (at < 0) return false;
  const before = rows.slice(0, at), now = rows.slice(at + 1), t = String(text || '');
  if (now.some(r => r.role === 'tool') || /```/.test(t) || !CHANGED.test(t) || /\?\s*$/.test(String(rows[at].content || ''))) return false;
  return before.some(r => r.role === 'tool' && r.data && r.data.ok !== false && !r.data.notWritten && (/^(create_document|write_file|edit_file)$/.test(r.data.name || '') || (/^run_/.test(r.data.name || '') && ((r.data.files || []).length || r.data.file))));
}

function check({ text, rows, books }) {
  const mended = [], wrong = []; let t = String(text || '');
  const put = (was, now) => { if (mended.some(m => m.was === was)) return; t = t.replace(WHOLE(was), now); mended.push({ was, now }); };
  const user = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)).pop(), swedish = require('./offertext').swedish(String((user && user.content) || ''));
  for (const m of besideBook(t, rows, books)) put(m.was, m.now);
  const known = numbersIn(rows.flatMap(r => (r.role === 'assistant' ? [] : [String(r.content || ''), JSON.stringify((r.data && r.data.args) || '')])));
  const earlier = new Set();                                 // what a sum above has already come to
  for (const e of sums.equations(t)) {
    const all = meanings(e.got), times = (t.match(WHOLE(e.got)) || []).length;
    // the sum is wrong and not its parts, the number stands only here, and it came from no step: then it can only be the result
    if (e.got && e.exact && times === 1 && !all.some(n => known.has(n)) && e.operands.every(o => meanings(o).some(n => known.has(n) || earlier.has(n)))) { put(e.got, e.right); for (const n of meanings(e.right)) earlier.add(n); continue; }
    if (wrong.length < 3) wrong.push({ tell: `"${e.said}" does not hold: it comes to ${e.right}.`, show: swedish ? `${e.said} stämmer inte: det blir ${e.right}` : `${e.said} does not hold: it comes to ${e.right}` });
  }
  const said = rows.map(r => (r.role === 'assistant' ? '' : String(r.content || ''))).join('\n').toLowerCase();
  for (const d of sums.weekdays(t)) {
    const at = t.replace(/\*\*|__/g, '').indexOf(d.said); if (at < 0) continue;
    // the day is the user's own word, or the date is: then the other one is the slip
    const dayGiven = said.includes(d.was.toLowerCase());
    if (!dayGiven && t.includes(d.said)) { t = t.replace(d.said, d.said.replace(d.was, d.now)); mended.push({ was: d.said, now: d.said.replace(d.was, d.now) }); continue; }
    if (wrong.length < 3) wrong.push({ tell: `"${d.said}": ${d.date} is a ${DAYS_EN[new Date(d.date).getUTCDay()]}. Check which of the two is meant.`, show: swedish ? `${d.said}: ${d.date} är en ${d.now.toLowerCase()}` : `${d.said}: ${d.date} is a ${d.now}` });
  }
  if (nothingDone(t, rows)) wrong.push({ tell: 'You wrote that it is changed, but no tool was used in this answer, so no file was changed. Change it now with your tools, or say plainly that it is not done.', show: swedish ? 'inget ändrades i någon fil i det här svaret' : 'no file was changed in this answer', again: true });
  return { text: t, mended, wrong, fill: toFill(t, rows), swedish };
}
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The weekday of a date in a document that was just made: the note for the model.
const daysNote = text => { const d = sums.weekdays(text).slice(0, 3); return d.length ? `Check the days: ${d.map(x => `"${x.said}", but ${x.date} is a ${DAYS_EN[new Date(x.date).getUTCDay()]}`).join('; ')}. Mend it in the file.` : ''; };
module.exports = { check, lostNumbers, toFill, nothingDone, besideBook, daysNote };
