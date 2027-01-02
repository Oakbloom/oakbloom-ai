// Oakbloom Core - the finished answer against what was really made (2.224). Code, not instructions: the same for every model, and no token
// when all is right. What can only be one thing is put right here; what a program cannot decide goes back to the model once, and what is
// still wrong after that is said under the answer.
//   check({ text, rows, books }) -> { text, mended: [{ was, now }], wrong: [{ tell, show }] }
//   books: the workbooks of this answer, [{ name, buffer }]. rows: the chat's messages.
'use strict';
const { textLang } = require('./textlang.cjs'), sums = require('./sums'), { numbersIn, meanings, rewrite, tablesOf, mendTables } = require('./tableslip');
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
      for (const c of s.cells.values()) if (c.hasFormula && typeof c.value === 'number' && Number.isFinite(c.value)) out.push({ n: Math.round(c.value * 100), cell: c.ref, book: b.name, words: words.get(/\d+$/.exec(c.ref)[0]) || [] });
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
  // Only what the workbook works out itself: a typed number may be the wrong one of the two (seen: 9800 typed in the file, 9,801 right in the answer).
  const at = rows.map(r => r.role).lastIndexOf('user'); if (rows.slice(at + 1).some(r => r.role === 'tool' && /^Check |\bCheck the totals?:|\bmake the file again with|^No number stands/im.test(String(r.content || '').replace(/Check that each formula[^\n]*/g, '')))) return [];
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

// The answer's table against the workbook it speaks of, row by row (seen: the months in the file right, 0.00 for three of them in the answer). Rows with
// the same name and one number each in the file; one right and two wrong, or more, so that a table of something else is left alone.
function otherThanBook(text, books) {
  const rows = new Map(), put = (k, v) => rows.set(k, rows.has(k) ? null : v), key = s => String(s || '').replace(/\*\*|__|`/g, '').trim().toLowerCase();
  for (const b of books || []) { let got; try { got = require('./sheetfix').read(b.buffer); } catch { continue; }
    for (const s of got.sheets) { const by = new Map(); for (const c of s.cells.values()) { const r = /\d+$/.exec(c.ref)[0]; by.set(r, [...(by.get(r) || []), c]); }
      for (const l of by.values()) { const w = l.filter(c => typeof c.value === 'string' && !c.hasFormula), n = l.filter(c => typeof c.value === 'number' || c.hasFormula); if (w.length === 1 && n.length === 1 && typeof n[0].value === 'number') put(key(w[0].value), n[0].value); } } }
  for (const [head, ...list] of tablesOf(text, 3)) {
    const same = [], off = []; if (head.length !== 2) continue;
    for (const r of list) { const k = key(r[0]), v = rows.get(k), m = CELL.exec(key(r[1]).replace(/^\D{0,4}(?=\d)/, '')); if (v == null || !m) continue; const all = meanings(m[1]); if (!all.length) continue; (all.some(n => Math.abs(n / 100 - Math.abs(v)) <= (/[.,]\d{1,2}$/.test(m[1]) ? 0.006 : 0.51)) ? same : off).push([String(r[0]).replace(/\*\*/g, '').trim(), +v.toFixed(2)]); }
    if (same.length && off.length > 1) return [...same, ...off].sort((a, b) => list.findIndex(r => key(r[0]) === key(a[0])) - list.findIndex(r => key(r[0]) === key(b[0])));
  }
  return [];
}
// A program in the answer, and "the result is 523.7", with nothing run: the number is a guess.
function notRun(text, rows) {
  const t = String(text || ''), at = rows.map(r => r.role).lastIndexOf('user'), ask = at < 0 ? '' : String(rows[at].content || '');
  if (!/```(?:python|py)\n/.test(t) || rows.slice(at + 1).some(r => r.role === 'tool' && /^run_/.test((r.data && r.data.name) || '')) || /\b(?:code|kod\w*|python|script\w*|skript\w*|program\w*|function\w*|funktion\w*)\b|```/iu.test(ask)) return false;
  return /(?<!\p{L})(?:result|answer|total|sum|output|resultat\w*|svaret|summan?)(?!\p{L})[^.\n]{0,40}\d/iu.test(t.replace(/```[\s\S]*?(?:```|$)/g, ' '));
}

// ---------- tables that count something ----------
const TOTAL = /^[\s*_]*(?:grand\s+|order\s+|invoice\s+)?(?:total(?:t|s|er|a|summa)?|sum|summa|att betala|amount due|to pay)(?![\p{L}])/iu, SUBTOTAL = /^[\s*_]*(?:sub[- ]?total|delsumma|netto|net|summa exkl|total exkl|total excl|sum excl)/iu;
const ONE = /\b(?:rate|price|per|each|unit|average|mean|percent|share|year|date|no|nr|pris|sats|snitt|andel|år|datum|styck|st|cost per|balance|saldo|left|kvar|remaining|cumulative|ackumulerat|week|vecka|age|ålder|score|time|tid|temp\w*)\b|(?:pris|lön|sats|rate)\b|%|[/à@#]/iu;
const QTY = /^(?:qty|quantity|antal|hours|hrs|timmar|tim|units|pieces|pcs|st|number|nights|nätter|days|dagar|km|kg|m²|persons|people)\b/iu, EACH = /\b(?:price|rate|à|a-pris|à-pris|pris|unit|each|per|timpris|timlön|styckpris|kr\/h|wage)\b|pris\b/iu, AMOUNT = /^(?:amount|total|sum|summa|belopp|cost|kostnad|pay|lön|line total|totalt|subtotal|delsumma)\b/iu;
const CELL = /^[^\d\n-]{0,6}([-−]?\d{1,3}(?:[ ,.\u00a0\u202f'’]\d{3})+(?:[.,]\d+)?|[-−]?\d+(?:[.,]\d+)?)\s*(?:\p{L}{1,9}\.?|:-|€|\$|£)?(?:\/\p{L}{1,5})?$/u;
const decimals = t => (/[.,](\d{1,2})$/.exec(t) || ['', ''])[1].length;
const LEFT = /^[\s*_]*(?:(?:money|amount|what(?:'s| is))\s+)?(?:remaining|left(?:[ -]?over)?|balance|kvar|återstår|saldo)(?![\p{L}\p{N}])/iu, INCOME = /^[\s*_]*(?:(?:monthly|total|net|månads)[\s-]*)?(?:income|salary|wages?|inkomst(?:er)?|nettolön|lön|månadslön)(?![\p{L}\p{N}]|\s+tax)/iu, GIVES = why => (/(?:price|total)$/.test(why) ? 'gives' : 'add up to');
// [{ row, col, was, now, why }]: the cells of Markdown tables that do not follow from the others. Only tables with one clear total.
function tableFaults(text) {
  const out = [];
  for (const [head, ...rows] of tablesOf(text, 2)) {
    const bare = s => String(s || '').replace(/\*\*|__|`/g, '').trim();
    const grid = rows.map(r => head.map((_, c) => { const t = bare(r[c]), m = CELL.exec(t); if (!m) return { empty: !t || /^[-–—]+$/.test(t), t }; const all = meanings(m[1].replace('−', '-')); return all.length ? { was: m[1], n: all.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)), all, d: decimals(m[1]), t } : { t }; }));
    const label = r => bare(rows[r].find(c => bare(c))), sums = rows.map((_, i) => i).filter(i => TOTAL.test(label(i)) || SUBTOTAL.test(label(i)));
    const say = (r, c, n, why) => { const was = grid[r][c].was, now = rewriteTo(was, n); if (now && now !== was) out.push({ row: label(r), col: bare(head[c]), was, now, why }); };
    // quantity x price = amount
    const q = head.findIndex(h => QTY.test(bare(h))), e = head.findIndex((h, i) => i !== q && EACH.test(bare(h)) && !/total/i.test(h)), a = head.findIndex((h, i) => i > Math.max(q, e) && AMOUNT.test(bare(h)) && !EACH.test(bare(h)));
    if (q >= 0 && e >= 0 && a >= 0) { const list = rows.map((_, i) => i).filter(i => !sums.includes(i) && [q, e, a].every(c => grid[i][c].n !== undefined)), off = list.filter(i => { const g = grid[i]; return !g[q].all.some(x => g[e].all.some(y => g[a].all.some(z => Math.abs(x * y / 100 - z) <= (g[a].d ? 1 : 51)))); });
      if (list.length > 1 && off.length && off.length <= list.length / 2) for (const i of off) say(i, a, grid[i][q].n * grid[i][e].n / 100, 'quantity x price'); }
    // what is left may stand under the total, with a row or two between them (savings)
    const last = sums[0], under = rows.length - 1 - last, rest = sums.length === 1 && under > 0 && under < 4 && LEFT.test(label(rows.length - 1)) ? rows.length - 1 : -1;
    if (sums.length !== 1 || (under && rest < 0) || last < 2) continue;
    for (let c = 1; c < head.length; c++) {
      const t = grid[last][c], parts = grid.slice(0, last).map(r => r[c]); if (t.n === undefined || ONE.test(bare(head[c])) || parts.some(p => p.n === undefined && !p.empty) || parts.filter(p => p.n !== undefined).length < 2) continue;
      if (grid[last].slice(1, c).some((x, i) => x.n !== undefined && /%/.test(x.t))) continue;
      const nums = parts.filter(p => p.n !== undefined), sum = nums.reduce((x, p) => x + p.n, 0), slack = (t.d ? 1 : 50) + nums.filter(p => !p.d).length * (nums.some(p => p.d) || t.d ? 0 : 0) + (t.d < Math.max(...nums.map(p => p.d)) ? 50 : 0) + nums.length * (t.d ? 0.5 : 0);
      // the income less the total and what stands between: only when the total itself is right, and the two are near each other
      const first = grid[0][c], between = grid.slice(last + 1, rest < 0 ? last + 1 : rest).map(r => r[c]), left = rest < 0 ? null : grid[rest][c];
      const ok = () => { if (!left || left.n === undefined || !INCOME.test(label(0)) || first.n === undefined || between.some(p => p.n === undefined && !p.empty)) return; const now = Math.abs(first.n) - Math.abs(t.n) - between.reduce((x, p) => x + Math.abs(p.n || 0), 0), off = Math.abs(now - left.n); if (off > (left.d ? 1 : 50) && off <= 0.12 * Math.abs(now)) say(rest, c, now, 'the income less the total'); };
      if (Math.abs(sum - t.n) <= slack) { ok(); continue; }
      // the rows right over it alone (costs under an income), or an income less the costs
      let part = 0, fits = false, close = null; for (let k = nums.length - 1; k >= 0; k--) { part += nums[k].n; if (nums.length - k > 1) { if (Math.abs(part - t.n) <= slack) fits = true; else if (k && nums.length - k > 2 && Math.abs(part - t.n) <= 0.03 * Math.abs(t.n)) close = part; } } if (fits || Math.abs(2 * nums[0].n - sum - t.n) <= slack || (close === null && Math.abs(t.n - sum) > Math.abs(sum) * 0.5)) { ok(); continue; }
      say(last, c, close ?? sum, 'the rows above it');
    }
  }
  return out;
}
function rewriteTo(was, cents) {
  const d = decimals(was), v = Math.abs(cents) / 100, sep = (/\d([ ,.\u00a0\u202f'’])\d{3}(?!\d)/.exec(was) || [])[1] || '', point = d ? was.at(-d - 1) : /\.\d{3}/.test(was) ? ',' : '.', full = d || Math.abs(cents) % 100 > 0.5 ? 2 : 0, [a, b] = v.toFixed(full).split('.');
  return (cents < 0 ? '-' : '') + (sep ? a.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : a) + (b ? point + b : '');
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

// Asked in Swedish, answered in English (or the other way round). null when anything speaks for the other language: a word about languages,
// a text of the user's in it, an earlier message in it, or the user's own instructions.
const LANGUAGE = /\b(?:translat\w*|översätt\w*|language|språk\w*|english|engelsk\w*|swedish|svensk\w*|german|tysk\w*|french|fransk\w*|spanish|spansk\w*|norwegian|norsk\w*|danish|dansk\w*|finnish|finsk\w*)\b/iu;
const NAMES = { 'sv-SE': 'Swedish', 'en-GB': 'English', 'de-DE': 'German', 'nb-NO': 'Norwegian', 'da-DK': 'Danish', 'fi-FI': 'Finnish', 'fr-FR': 'French', 'es-ES': 'Spanish' };
function otherLanguage(text, rows, standing) {
  const users = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)).map(r => ({ said: String(r.content || ''), d: r.data || {} })), ask = users[users.length - 1]; if (!ask || ask.said.length > 1500) return null;
  const said = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/^\s*[>|].*$/gm, ' ').replace(/"[^"\n]*"|“[^”\n]*”/g, ' '); if ((said.match(/\p{L}{2,}/gu) || []).length < 40) return null;
  const own = ask.said.replace(/["“”„«»][^"“”„«»\n]+["“”„«»]|(?<!\p{L})['‘’][^'‘’\n]+['‘’](?!\p{L})|```[\s\S]*?(?:```|$)/gu, ' ');   // 'What does "jag har inte tid" mean?' is English
  const from = textLang(own), to = textLang(said); if (!from || !to || from === to || (from !== 'en-GB' && to !== 'en-GB')) return null;
  if (LANGUAGE.test(`${users.map(u => u.said).join('\n')}\n${standing || ''}`) || users.some(u => (u.d.files || []).some(f => textLang(f.text) === to) || (u.d.images || []).length)) return null;
  if (users.some(u => u.said.split(/\n+/).some(p => { const l = textLang(p); return l === to; }))) return null;
  return { from: NAMES[from], to: NAMES[to] };
}
// "Everything is in photos.zip", and no step of this chat ever spoke of such a file.
function notThere(text, rows) {
  const t = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, ' '), known = rows.filter(r => r.role !== 'assistant').map(r => `${r.content || ''} ${JSON.stringify(r.data || {})}`).join('\n').toLowerCase(), out = [];
  if (!rows.some(r => r.role === 'tool')) return out;
  for (const m of t.matchAll(/(?:\*\*|`)([\p{L}\p{N}][\p{L}\p{N} _().-]{0,60}\.(?:zip|docx|xlsx|pptx|pdf|png|jpe?g|csv|mp4|stl|step))(?:\*\*|`)/giu)) {
    // the sentence it stands in: an offer or a question is no claim ("want me to save this as `x.step`?")
    const line = t.slice(t.lastIndexOf('\n', m.index) + 1, m.index).split(/[.!?:]\s+(?=\p{Lu})/u).pop(), rest = /^[^\n]*?(?:[.!?](?=\W*(?:\s|$))|\n|$)/u.exec(t.slice(m.index + m[0].length))[0], name = m[1].toLowerCase(); if (known.includes(name) || known.includes(name.replace(/ /g, '%20'))) continue;
    if (!/\?\s*$/.test(rest) && /\b(?:saved?|created|made|packed|ready|here (?:is|are)|attached|sparat|sparad\w*|skapat|skapad\w*|gjort|packat|klar\w*|här (?:är|finns)|bifogad\w*)\b/iu.test(line) && !/\b(?:can|could|if|would|want|shall|should|for example|such as|like|e\.g|kan|kunde|om|skulle|ska|vill|till exempel|t\.ex)\b/iu.test(line)) out.push(m[1]);
  }
  return [...new Set(out)];
}

// A word in the letters of another language in the middle of a text ("Lycka till med恢复"): some model files slip into them. Not when the user, a page
// or a file of this chat has such letters, or when languages are spoken of, nor a name in its own letters in brackets or quotes: Tokyo (東京).
const OTHER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]+/gu;
const SPOKEN = /\b(?:language|languages|translat\w*|språk\w*|översätt\w*|alphabet\w*|alfabet\w*|(?:chin|japan|kore|kines|russ|rysk|ukrain|arab|hebr|hindi|thai|persi|bulgar|serb|ryska|hanzi|kanji|unicode)\p{L}*)\b|(?<!\p{L})(?:ryss\p{L}*|grek\p{L}*)/iu;
// said: what the user wrote and has as instructions; seen: everything else of the chat that is not the model's.
function foreignLetters(text, said = '', seen = '') {
  const t = String(text || '').replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, m => ' '.repeat(m.length)), found = [...t.matchAll(OTHER)]; if (!found.length || found.length > 8 || found.join('').length > 0.1 * (t.match(/\p{Script=Latin}/gu) || []).length || SPOKEN.test(said) || said.search(OTHER) >= 0 || seen.search(OTHER) >= 0) return [];
  const own = m => { const a = t.slice(0, m.index), b = t.slice(m.index + m[0].length); return /\p{L}\**\s?[(\[]$/u.test(a) && /^[)\]]/.test(b) || /["“”„'‘’]$/.test(a) && /^["“”'‘’]/.test(b) || (!/\p{Script=Latin}$/u.test(a) && /^\s?\(\p{Script=Latin}/u.test(b)) || (/(?:^|\n)\s*(?:[-*•|]\s*)?\**$/.test(a) && /^\**\s*[:|–—-]/.test(b)); };
  return [...new Set(found.filter(m => !own(m)).map(m => /(?:\p{Script=Latin}*)$/u.exec(t.slice(0, m.index))[0] + m[0] + /^\p{Script=Latin}*/u.exec(t.slice(m.index + m[0].length))[0]))];
}
// What the model is asked, to put only those lines right, and the answer with them in it. null: the reply does not fit, the answer stays.
function linesWith(text, pieces, only = null) {
  const lines = only || []; if (!only) for (const p of pieces) { const at = text.indexOf(p); if (at < 0) continue; const from = text.lastIndexOf('\n', at) + 1, end = text.indexOf('\n', at), l = text.slice(from, end < 0 ? text.length : end); if (!lines.includes(l)) lines.push(l); }
  return lines.length && lines.join('').length < 4000 ? { lines, ask: `[Automatic message from Oakbloom, not from the user] In your answer a word slipped into the letters of another language: ${pieces.slice(0, 8).map(p => `"${p}"`).join(', ')}. Write only ${lines.length > 1 ? 'these lines' : 'this line'} again, numbered, each on one line, with that word translated to the language of the answer and everything else unchanged:\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}` } : null;
}
function putLines(text, lines, reply) {
  const own = [...new Set(String(reply || '').replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').flatMap(l => [l.replace(/^\s*\d+[.)]\s?/, ''), l]).map(l => l.trim()).filter(Boolean))], words = x => x.toLowerCase().match(/\p{Script=Latin}{2,}|\d+/gu) || [];
  let t = text; const done = [], left = [];
  for (const was of lines) {
    const lead = /^\s*(?:(?:[-*•]|\d+\.|#+|>)\s*)?/.exec(was)[0], body = was.slice(lead.length), a = words(body); let best = null;
    // the line of the reply that says the same: not shorter or longer by much, most of its words kept, its table cells as many
    for (const l of own) {
      const now = lead.trim() && l.startsWith(lead.trim()) ? l.slice(lead.trim().length).trim() : l, b = new Set(words(now)), kept = a.length ? a.filter(w => b.has(w)).length / a.length : 1;
      if (!now || now.search(OTHER) >= 0 || now.length > body.length * 1.6 + 30 || now.length < body.length * 0.6 || kept < (a.length < 8 ? 0.5 : 0.7) || (body.match(/\|/g) || []).length !== (now.match(/\|/g) || []).length) continue;
      if (!best || kept > best[0]) best = [kept, now];
    }
    if (best) { const now = lead + best[1]; t = t.replace(was, () => now); done.push({ was: was.trim().slice(0, 60), now: now.trim().slice(0, 60), line: now.trim() }); } else left.push(was);
  }
  return { text: t, mended: done, left };
}
// An answer in the wrong language is translated in a request of its own: asked for it again in the chat, one came back wholly in English.
const inLanguage = (text, to) => `Translate the text below to ${to}. Parts of it may be in ${to} already. Keep the Markdown, the numbers, the names and the code, and leave nothing out. Write only the translation.\n\n${text}`;
// { text } or { why }: what in the translation shows that something was lost or left.
function translated(was, now, rows, standing) {
  const t = String(now || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), n = s => (s.match(/\n/g) || []).length;
  if (t.length < was.length * 0.55 || t.length > was.length * 1.4 + 60) return { why: `its length is ${t.length} for ${was.length}` };
  if (Math.abs(n(t) - n(was)) > 4 + n(was) * 0.3) return { why: `it has ${n(t)} lines for ${n(was)}` };
  if (t.search(OTHER) >= 0) return { why: 'it has letters of another language' };
  // "1 960 kr" may become "SEK 1,960", and 9.5 may become 9,5
  const flat = s => s.replace(/(?<=\d)[ ,.\u00a0\u202f](?=\d)/g, ''), have = new Set(flat(t).match(/\d+/g) || []), lost = (flat(was).match(/\d{2,}/g) || []).find(x => !have.has(x)); if (lost) return { why: `the number ${lost} is lost` };
  const wrong = otherLanguage(was, rows, standing), left = wrong && was.replace(/```[\s\S]*?(?:```|$)/g, '').split('\n').map(l => l.replace(/^\s*(?:[-*•>#]+|\d+\.)\s*/, '').trim()).find(l => l.length > 40 && NAMES[textLang(l)] === wrong.to && t.includes(l)); if (left) return { why: `a line is as it was: ${left.slice(0, 60)}` };
  return otherLanguage(t, rows, standing) ? { why: 'it is in the same language' } : { text: t };
}
function check({ text, rows, books, standing, canRun }) {
  const mended = [], wrong = []; let t = String(text || '');
  const put = (was, now) => { if (mended.some(m => m.was === was)) return; t = t.replace(WHOLE(was), now); mended.push({ was, now }); };
  const user = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)).pop(), swedish = require('./offertext').swedish(String((user && user.content) || ''));
  const texts = rows.flatMap(r => (r.role === 'assistant' ? [] : [String(r.content || ''), JSON.stringify((r.data && r.data.args) || '')])), slips = mendTables(t, texts); t = slips.text; mended.push(...slips.mended);   // a digit copied wrong comes first
  // a number that Oakbloom put right in the file in this very answer, still said the old way
  const last = rows.map(r => r.role).lastIndexOf('user'), said0 = numbersIn(rows.filter(r => r.role === 'user').map(r => String(r.content || '')));
  for (const r of rows.slice(last + 1)) if (r.role === 'tool') for (const [, was, now] of String(r.content || '').matchAll(/ said (-?\d+(?:\.\d+)?) and is now =[^,;\n]*, (-?\d+(?:\.\d+)?)(?![\d.]*\d)/g)) {
    const n = Math.round(Math.abs(was) * 100); if (said0.has(n) || n < 10000) continue;
    for (const m of [...t.matchAll(NUMBER)]) if (meanings(m[0]).includes(n) && !ABOUT.test(t.slice(Math.max(0, m.index - 20), m.index))) { const to = rewrite(m[0], Math.round(Math.abs(now) * 100)); if (to && to !== m[0]) put(m[0], to); }
  }
  for (const m of besideBook(t, rows, books)) put(m.was, m.now);
  const known = numbersIn(texts);
  const earlier = new Set();                                 // what a sum above has already come to
  for (const e of sums.equations(t)) {
    const all = meanings(e.got), times = (t.match(WHOLE(e.got)) || []).length;
    // the sum is wrong and not its parts, the number stands only here, and it came from no step: then it can only be the result
    if (e.got && e.exact && times === 1 && !all.some(n => known.has(n)) && e.operands.every(o => meanings(o).some(n => known.has(n) || earlier.has(n)))) { put(e.got, e.right); for (const n of meanings(e.right)) earlier.add(n); continue; }
    if (wrong.length < 3) wrong.push({ tell: `"${e.said}" does not hold: it comes to ${e.right}.`, show: swedish ? `${e.said} stämmer inte: det blir ${e.right}` : `${e.said} does not hold: it comes to ${e.right}` });
  }
  for (let n = 0, seen = new Set(); n < 4; n++) { const f = tableFaults(t).find(x => !seen.has(x.row + x.col)); if (!f) break; seen.add(f.row + f.col);
    // a total that stands nowhere else, over numbers that are all from this chat or none of them: it is the one that was counted wrong
    if (f.why !== 'quantity x price' && (t.match(WHOLE(f.was)) || []).length === 1 && !meanings(f.was).some(n => known.has(n))) { put(f.was, f.now); continue; }
    if (wrong.length < 3) wrong.push({ tell: `In your table, ${f.row}, ${f.col || 'the last column'} says ${f.was}, but ${f.why} ${GIVES(f.why)} ${f.now}.`, show: swedish ? `${f.row}: ${f.was} i tabellen, men det blir ${f.now}` : `${f.row}: the table says ${f.was}, but it comes to ${f.now}` });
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
  const book = otherThanBook(t, books); if (book.length) wrong.push({ tell: `The table in your answer is not what the workbook says. In the workbook: ${book.slice(0, 15).map(([k, v]) => `${k} ${v}`).join(', ')}.`, show: swedish ? `tabellen ovan stämmer inte med filen: ${book.slice(0, 15).map(([k, v]) => `${k} ${v}`).join(', ')}` : `the table above is not what the file says: ${book.slice(0, 15).map(([k, v]) => `${k} ${v}`).join(', ')}` });
  if (canRun && notRun(t, rows)) wrong.push({ tell: 'You gave a program and a result, but the program was never run. Run it with run_python and answer with what it prints.', show: swedish ? 'programmet kördes aldrig, så resultatet är en gissning' : 'the program was never run, so the result is a guess', again: true });
  // told in the step itself, and still so in the newest file
  const plan = rows.slice(last + 1).filter(r => r.role === 'tool' && r.data && r.data.ok !== false && /\.xlsx/i.test(JSON.stringify([r.data.file, r.data.files, r.data.args && r.data.args.path]))).pop(), faults = plan && /(The plan does not add up: [^\n]*?\))\. |(Rows are left out: [^\n.]*)/.exec(String(plan.content || ''));
  if (faults) wrong.push({ tell: `${faults[1] || faults[2]}. This is still so in the file. ${canRun ? 'Let one program with openpyxl work out every row and save the workbook itself (wb.save); do not type the rows.' : 'Make the file again with formulas in the rows.'} Then answer.`, show: swedish ? 'planen i filen går inte ihop, lita inte på dess rader' : 'the plan in the file does not add up, so do not rely on its rows', again: true });
  const gone = notThere(t, rows); if (gone.length) wrong.push({ tell: `You say that ${gone.join(' and ')} is there, but no step of this chat made it. Make it now with your tools, or name the file that is there.`, show: swedish ? `filen ${gone.join(', ')} finns inte` : `there is no file ${gone.join(', ')}`, again: true });
  const mine = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)), strange = foreignLetters(t, `${mine.map(r => r.content || '').join('\n')}\n${standing || ''}`, rows.filter(r => r.role !== 'assistant').map(r => `${r.content || ''} ${((r.data && r.data.files) || []).map(f => f.text || '').join(' ')}`).join('\n'));
  const other = otherLanguage(t, rows, standing);
  return { text: t, mended, wrong, strange, other, fill: toFill(t, rows), swedish };
}
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The weekday of a date in a document that was just made: the note for the model.
const daysNote = text => { const d = sums.weekdays(text).slice(0, 3); return d.length ? `Check the days: ${d.map(x => `"${x.said}", but ${x.date} is a ${DAYS_EN[new Date(x.date).getUTCDay()]}`).join('; ')}. Mend it in the file.` : ''; };
// "Bank address" alone on a line of a letter: a place to fill in, without brackets. The model is told; a heading or a cell of a table is none.
const unfilled = md => { const got = [...new Set([...String(md).matchAll(/^[ \t]*(?:\*\*)?((?:(?:your|my|bank|company|recipient(?:'s)?|landlord(?:'s)?|sender(?:'s)?|insurance company) (?:full )?(?:name|address|phone(?: number)?|e-?mail(?: address)?|city)|(?:today's|current) date|dagens datum|(?:din|min|bankens|mottagarens|avsändarens|hyresvärdens|företagets) (?:adress|e-post(?:adress)?)|(?:ditt|mitt) (?:namn|telefonnummer)|mottagarens namn))(?:\*\*)?[ \t\\]*$/gimu)].map(m => m[1]))]; return got.length ? `Left to fill in: ${got.slice(0, 4).map(x => `"${x}"`).join(', ')}. Use what the user said, write it as [${got[0]}] if only the user knows it, or leave the line out; make the file again under the same name, and say in your answer what is left to fill in.` : ''; };
// A document that is about to be written: { text, note }. A total that only stands in its own cell is put right, the rest is told to the model.
function inDocument(md) {
  let t = String(md || ''); const set = [], tell = [];
  for (let n = 0; n < 4; n++) {                              // a mended amount changes the total under it
    const f = tableFaults(t).find(x => !tell.some(y => y.was === x.was)); if (!f) break;
    if ((t.match(WHOLE(f.was)) || []).length === 1) { t = t.replace(WHOLE(f.was), f.now); set.push(f); } else tell.push(f);
  }
  const say = f => `${f.row}${f.col ? `, ${f.col}` : ''}: ${f.was}, but ${f.why} ${GIVES(f.why)} ${f.now}`;
  const dots = /^\s*\|(?:\s*(?:\.{3}|…)?\s*\|)+\s*$/m.test(t) && /^\s*\|[^\n]*(?:\.{3}|…)[^\n]*\|\s*$/m.test((t.match(/^\s*\|(?:\s*(?:\.{3}|…)?\s*\|)+\s*$/gm) || []).join('\n')) ? 'Rows are left out: a row of "..." stands in the table. Write them all, and make the file again under the same name.' : '';
  return { text: t, note: [dots, set.length ? `Put right in the file: ${set.map(say).join('; ')}. Use these numbers in your answer.` : '', tell.length ? `Check the table: ${tell.map(say).join('; ')}. Mend it and what follows from it, and make the file again under the same name.` : '', daysNote(t), unfilled(t)].filter(Boolean).join('\n') };
}
module.exports = { check, inDocument, tableFaults, lostNumbers, toFill, nothingDone, besideBook, otherThanBook, notRun, daysNote, foreignLetters, linesWith, putLines, inLanguage, translated, otherLanguage, notThere };
