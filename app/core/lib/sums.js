// Oakbloom Core - does what the finished answer counts out add up? (2.224) The same for every model: nothing here is told to one beforehand.
//   equations(text): "17.5% of 2,480 = 424" -> what is wrong with it;   weekdays(text): "Friday 14 January 2027" (a Thursday).
// Only what can be read in one way is judged, and it is called wrong only when no reading of it holds: rounded numbers, 1,234 as a
// thousand or as a decimal, a minus that is a dash. Units that change along the way (90 min / 60 = 1.5 h) are left alone.
'use strict';
const SUP = { '⁰': 0, '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5, '⁶': 6, '⁷': 7, '⁸': 8, '⁹': 9 };
const NUM = /^(?:\d{1,3}(?:[ \u00a0\u202f'’]\d{3})+(?:[.,]\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?![.,]?\d)/;
// Units that can turn into each other: a result in another one of the same family is a change of unit, not a fault.
const FAMILIES = [/^(?:mm|cm|dm|m|km|µm|um|in|inch|inches|ft|feet|foot|yd|mi|miles?|mil|meters?|metres?|meter)$/, /^(?:mg|g|hg|kg|ton|tonnes?|t|lbs?|oz|gram|grams|kilo)$/, /^(?:ml|cl|dl|l|cups?|tbsp|tsp|msk|tsk|krm|liters?|litres?|liter|gal|gallons?)$/,
  /^(?:ms|s|sec|secs|seconds?|sek|sekunder|min|mins|minutes?|minuter|minut|h|hr|hrs|hours?|tim|timmar|timme|days?|dagar|dag|dygn|weeks?|veckor|vecka|months?|månader|månad|mån|years?|år|yr|yrs)$/, /^(?:b|kb|mb|gb|tb|kib|mib|gib|tib|bytes?|bits?|kbit|mbit|gbit|mbps|gbps)$/, /^(?:w|kw|mw|wh|kwh|mwh|j|kj|mj|cal|kcal)$/, /^(?:öre|kr|sek|tkr|mkr|kronor|eur|euro|€|usd|\$|cents?|£|gbp|dollars?)$/];
const family = u => FAMILIES.findIndex(f => f.test(u));

// What the written number can mean: [value, half of its last shown digit].
function readings(t) {
  const s = t.replace(/[ \u00a0\u202f'’]/g, ''), out = [], add = (v, d) => { if (Number.isFinite(v)) out.push([v, d ? 0.5 * 10 ** -d : 0]); };
  const c = /^(\d+)([.,])(\d+)$/.exec(s);
  if (!/[.,]/.test(s)) add(+s, 0);
  else if (c) { add(+`${c[1]}.${c[3]}`, c[3].length); if (c[3].length === 3 && c[1].length <= 3 && c[1] !== '0') { out[0][1] = 0; add(+(c[1] + c[3]), 0); out.reverse(); } }
  else { const dec = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.', parts = s.split(dec); if ((s.match(/,/g) || []).length > 1 && !s.includes('.')) add(+s.replace(/,/g, ''), 0); else if ((s.match(/\./g) || []).length > 1 && !s.includes(',')) add(+s.replace(/\./g, ''), 0); else add(+`${parts[0].replace(/[.,]/g, '')}.${parts[1]}`, parts[1].length); }
  return out;
}
// A line as numbers (with their units), signs and the rest. LaTeX and Markdown marks are taken out first.
function tidy(l) {
  return l.replace(/\\(?:times|cdot)\b/g, '×').replace(/\\div\b/g, '÷').replace(/\\approx\b/g, '≈').replace(/\\(?:text|mathrm|mathbf|boxed)\s*\{([^{}]*)\}/g, '$1').replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))').replace(/\\([%$#&_])/g, '$1').replace(/\{,\}/g, ',').replace(/\\[,;! ()[\]]|\$\$?(?!\s*\d)/g, ' ').replace(/\\(?:left|right|quad)/g, ' ')
    .replace(/\*\*|__|`/g, '').replace(/(\d)\s*\*\s*(?=[\d(])/g, '$1×').replace(/[−–](?=\s*[\d(])/g, '-');
}
function tokens(l) {
  const out = []; let i = 0;
  while (i < l.length) {
    const rest = l.slice(i), sp = /^\s+/.exec(rest); if (sp) { i += sp[0].length; continue; }
    const before = l[i - 1] || ' ', m = /\d/.test(rest[0]) ? NUM.exec(rest) : null;
    if (m && !/[\p{L}\d_.,:/#]/u.test(before === '/' ? '' : before)) {
      const t = { k: 'n', text: m[0], at: i, end: i + m[0].length, unit: '' }; i = t.end;
      const sup = /^[⁰¹²³⁴⁵⁶⁷⁸⁹]+/.exec(l.slice(i)); if (sup) { t.pow = +[...sup[0]].map(x => SUP[x]).join(''); i += sup[0].length; }
      const pct = /^\s?(?:%|percent\b|procent\b)/.exec(l.slice(i));
      if (pct) { t.pct = true; i += pct[0].length; } else if (/^\s?[:°½¼¾⅓⅔⅛!]/.test(l.slice(i)) || /^\s\d/.test(l.slice(i))) t.odd = true;
      else { const u = /^\s?((?:[\p{L}µ€$£]+(?:\s(?![xX]\s|av\s|of\s|is\s|och\s|and\s|or\s|eller\s|är\s|blir\s)[\p{L}]{2,})?)(?:\/[\p{L}]+)?)([²³]|\^[23])?/u.exec(l.slice(i)); if (u && !/^(?:x|X|of|av|is|är|blir|och|and|or|eller|plus|minus|times|gånger|mod)$/u.test(u[1].split(' ')[0])) { t.unit = u[1].toLowerCase(); i += u[0].length; } }
      if (/^[²³]/.test(l.slice(i))) i++;
      out.push(t); continue;
    }
    const w = /^[\p{L}_][\p{L}\d_]*/u.exec(rest);
    if (w && !(/^[xX]$/.test(w[0]) && /[\d)%\s]/.test(before))) { out.push({ k: /^(?:of|av)$/i.test(w[0]) ? 'of' : 'w', text: w[0], at: i }); i += w[0].length; continue; }
    const c = rest[0]; i++;
    if (/[€$£]/.test(c)) continue;
    out.push({ k: '+-−×xX*·÷/()^'.includes(c) ? 'o' : c === '=' ? '=' : c === '≈' ? '≈' : '?', text: c === '−' ? '-' : /[xX*·]/.test(c) ? '×' : c === '÷' ? '/' : c, at: i - 1 });
  }
  return out;
}
// Every value a row of tokens can have, as [low, high, shown], or null when it is not a whole sum.
const MANY = 48;
function values(ts) {
  let p = 0, fail = false;
  const join = (a, b, f) => { const o = []; for (const x of a) for (const y of b) { const c = [f(x[0], y[0]), f(x[0], y[1]), f(x[1], y[0]), f(x[1], y[1])], v = f(x[2], y[2]); if (c.every(Number.isFinite) && o.length < MANY) o.push([Math.min(...c, v), Math.max(...c, v), v]); } if (!o.length) fail = true; return o; };
  const atom = () => {
    const t = ts[p++]; if (!t) { fail = true; return []; }
    if (t.k === 'o' && t.text === '(') { const v = sum(); if (!(ts[p] && ts[p].text === ')')) { fail = true; return []; } p++; return power(v); }
    if (t.k === 'o' && t.text === '-') return atom().map(([a, b, v]) => [-b, -a, -v]);
    if (t.k !== 'n' || t.odd) { fail = true; return []; }
    let v = readings(t.text).map(([x, d]) => (t.pct ? [(x - d) / 100, (x + d) / 100, x / 100] : [x - d, x + d, x]));
    if (t.pow !== undefined) v = v.map(([a, b, x]) => [a ** t.pow, b ** t.pow, x ** t.pow]);
    return power(v);
  };
  const power = v => { if (ts[p] && ts[p].text === '^') { p++; const e = atom(); return join(v, e, (a, b) => a ** b); } return v; };
  const product = () => { let v = atom(); while (!fail && ts[p] && (ts[p].k === 'of' || '×/'.includes(ts[p].text))) { const t = ts[p++]; if (t.k === 'of' && !ts[p - 2].pct) { fail = true; return []; } v = join(v, atom(), t.text === '/' ? (a, b) => a / b : (a, b) => a * b); } return v; };
  const sum = () => { let v = product(); while (!fail && ts[p] && (ts[p].text === '+' || ts[p].text === '-')) {
    const minus = ts[p++].text === '-', one = ts[p] && ts[p].pct && !(ts[p + 1] && (ts[p + 1].k === 'of' || '×/'.includes(ts[p + 1].text))), b = product();     // 200 + 10% is 220 to most people
    const plain = join(v, b, minus ? (x, y) => x - y : (x, y) => x + y); v = one ? [...plain, ...join(v, b, minus ? (x, y) => x * (1 - y) : (x, y) => x * (1 + y))] : plain; } return v; };
  const v = sum(); return fail || p !== ts.length ? null : v;
}
const AWAY = /\b(?:mod|modulo|not|isn['’]t|wrong|incorrect|false|mistake|instead of|binary|base|hex|inte|fel|felaktig\w*|istället för|i stället för|example of)\b|≠|!=|==|[<>≤≥]=?|:=|=>|✗|❌|\d:\d\d|[∑∫√π]|\\(?:sqrt|pi|sum|int|log|sin|cos|tan)\b|\b(?:sqrt|log|ln|sin|cos|tan|max|min|round|sum|pi)\b\s*\(|\bpi\b/iu;
const ROUGHLY = /\b(?:about|around|roughly|approx\w*|almost|nearly|rounded|ca|cirka|ungefär|runt|nästan|avrundat)\b|~/iu;
const shownAs = (v, like) => {
  const dec = Math.min(6, Math.max((/[.,](\d+)$/.exec(like.replace(/[.,]\d{3}(?!\d)/g, '')) || ['', ''])[1].length, Number.isInteger(+v.toFixed(6)) ? 0 : 2)), [a, b] = Math.abs(v).toFixed(dec).split('.');
  const big = (/\d([ ,.\u00a0\u202f'’])\d{3}(?!\d)/.exec(like) || [])[1] || '', point = /\d,\d{1,2}(?!\d)/.test(like) ? ',' : '.';
  return (v < 0 ? '-' : '') + (big ? a.replace(/\B(?=(\d{3})+(?!\d))/g, big) : a) + (b ? point + b : '');
};
// [{ said, got, right, line, at }]: "3 × 45 = 125" -> said "3 × 45 = 125", got "125", right "135".
function equations(text) {
  const out = [], clean = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, m => m.replace(/[^\n]/g, ' '));
  for (const raw of clean.split('\n')) {
    if (!/[=≈]/.test(raw) || raw.length > 1200 || AWAY.test(raw)) continue;
    for (const piece of raw.split(/\||;|(?<=\D)\. |(?<=[\d)])\. (?=\p{Lu})/u)) {
      const l = tidy(piece).replace(/^\s*(?:[-*+•]|\d{1,2}[.)])\s+/, m => ' '.repeat(m.length)), ts = tokens(l);
      const at = ts.map((t, i) => (t.k === '=' || t.k === '≈' ? i : -1)).filter(i => i >= 0);
      let exactSoFar = true;
      for (let n = 0; n < at.length; n++) {
        const e = at[n], about = ts[e].k === '≈'; if (about) exactSoFar = false;
        // the longest sum that ends at the sign, and the longest that starts there
        const sumLike = t => t && (t.k === 'n' || t.k === 'o' || t.k === 'of'); let a = e; while (a > (n ? at[n - 1] + 1 : 0) && sumLike(ts[a - 1])) a--;
        const stop = n + 1 < at.length ? at[n + 1] : ts.length; let b = e + 1; while (b < stop && sumLike(ts[b])) b++;
        const left = ts.slice(a, e), right = ts.slice(e + 1, b); if (!left.length || !right.length) continue;
        if (left.some(t => t.odd) || right.some(t => t.odd) || ts[b] && ts[b].k === '?' && /[²³!^/\\[\]{]/.test(ts[b].text)) continue;
        // a letter before the sum belongs to it (x + 2 + 3 = 7), a word with a colon or a bullet does not
        const prev = ts[a - 1], first = left[0]; if (first.k === 'of' || (first.k === 'o' && !'(-'.includes(first.text))) continue;
        if (prev && prev.k === 'w' && (prev.text.length < 2 || (first.k === 'o' && first.text !== '('))) continue; if (prev && prev.k === '?' && /[\\[\]{}²³√^_"'“”]/.test(prev.text)) continue;
        if (!left.some(t => t.k === 'o' && !'()'.includes(t.text) || t.k === 'of') || left.filter(t => t.k === 'n').length < 2) continue;      // nothing is worked out here
        const units = left.filter(t => t.unit).map(t => t.unit), ends = right.filter(t => t.unit).map(t => t.unit), fam = u => family(u.split(/[ /]/)[0]);
        if (ends.some(u => units.some(x => x !== u && !x.startsWith(u + '/') && fam(x) >= 0 && fam(x) === fam(u)))) continue;
        if (left.some(t => t.text === '+' || t.text === '-') && new Set(units.filter(u => fam(u) >= 0)).size > 1) continue;
        if (right.length > 1 && right.some(t => t.k === 'o') && !values(right)) continue;
        // a shorter piece of either side may be what is meant: "2 - 5 × 3 = 15"
        const L = [], R = []; for (let i = 0; i < left.length; i++) { const v = values(left.slice(i)); if (v && left.slice(i).some(t => t.k === 'o' || t.k === 'of')) L.push(...v); } for (let j = right.length; j > 0; j--) { const v = values(right.slice(0, j)); if (v) R.push(...v); }
        const whole = values(left); if (!whole || !R.length) continue;
        const pctEnd = right.some(t => t.pct), loose = about || !exactSoFar || ROUGHLY.test(piece), rough = left.some(t => t.text === '/' || t.pct || t.pow !== undefined || t.text === '^' || (t.k === 'n' && readings(t.text)[0][1] > 0));
        const holds = (x, y) => {
          const near = (lo, hi, a2, b2) => { const big = Math.max(Math.abs(hi), Math.abs(b2)), slack = Math.max(1e-9 * big, loose ? 0.03 * big : 0, loose && Number.isInteger(y[2]) ? Math.max(1, 0.5 * 10 ** (/0*$/.exec(String(Math.abs(y[2])))[0].length)) : 0, rough && Number.isInteger(y[2]) ? 1 : 0, rough ? 0.0005 * big : 0); return lo - slack <= b2 && a2 - slack <= hi; };
          return near(x[0], x[1], y[0], y[1]) || (pctEnd && near(x[0], x[1], y[0] * 100, y[1] * 100)) || (!pctEnd && near(x[0] * 100, x[1] * 100, y[0], y[1]) && left.some(t => t.text === '/'));
        };
        if (L.some(x => R.some(y => holds(x, y)))) continue;
        // the reading nearest to what was written; 12,000 for 11,984.5 is a number that is plainly rounded
        const y0 = R[0][2], off = x => Math.abs(Math.log(Math.abs(x[2] * (pctEnd ? 100 : 1) / (y0 * (pctEnd ? 100 : 1))) || 1e-9)), x0 = whole.reduce((a, b) => (off(b) < off(a) ? b : a))[2]; if (rough && /0{2,}$/.test(String(Math.round(Math.abs(y0)))) && Math.abs(x0 - y0) <= 0.01 * Math.abs(x0)) continue;
        if (/\.\.\.|…/.test(l)) continue;
        const one = right.length === 1 ? right[0] : null;
        out.push({ said: l.slice(first.at, (right.at(-1).end || right.at(-1).at + 1)).replace(/\s+/g, ' ').trim(), got: one ? one.text : '', right: shownAs(pctEnd ? x0 * 100 : x0, one ? one.text : ''), exact: !loose, operands: left.filter(t => t.k === 'n').map(t => t.text), line: raw.trim() });
        break;
      }
    }
  }
  return out;
}

// ---------- the day of the week ----------
const MONTHS = ['jan(?:uary|uari)?', 'feb(?:ruary|ruari)?', 'mar(?:ch|s)?', 'apr(?:il)?', 'ma[yj]', 'june?|juni', 'july?|juli', 'aug(?:ust|usti)?', 'sep(?:t|tember)?', 'o[ck]t(?:ober)?', 'nov(?:ember)?', 'de[cs](?:ember)?'];
const DAYS = { en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], sv: ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag'] };
const DAY = `(${DAYS.en.join('|')}|${DAYS.sv.join('|')})`, MON = `(${MONTHS.join('|')})`;
const DATES = [[new RegExp(`(?<!\\p{L})${DAY}(?:en)?,?\\s+(?:the\\s+|den\\s+)?(\\d{1,2})(?:st|nd|rd|th|:e)?\\s+(?:of\\s+)?${MON}\\.?,?\\s+(20\\d\\d)(?!\\d)`, 'giu'), 1, 2, 3, 4],
  [new RegExp(`(?<!\\p{L})${DAY},?\\s+${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)(?!\\d)`, 'giu'), 1, 3, 2, 4],
  [new RegExp(`(?<!\\p{L})(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\.?,?\\s+(20\\d\\d)\\s*(?:\\(|,|is a|was a|är en|var en)\\s*${DAY}(?!\\p{L})`, 'giu'), 4, 1, 2, 3],
  [new RegExp(`(?<!\\p{L})${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)\\s*(?:\\(|,|is a|was a)\\s*${DAY}(?!\\p{L})`, 'giu'), 4, 2, 1, 3],
  [new RegExp(`(?<!\\p{L})${DAY},?\\s*\\(?()(20\\d\\d-\\d\\d-\\d\\d)()(?!\\d)`, 'giu'), 1, 0, 3, 0], [new RegExp(`(?<!\\d)()(20\\d\\d-\\d\\d-\\d\\d)()\\s*(?:\\(|,|is a|är en)\\s*${DAY}(?!\\p{L})`, 'giu'), 4, 0, 2, 0]];
// [{ said, was: "Friday", now: "Thursday", date: "2027-01-14" }]
function weekdays(text) {
  const out = [], t = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/\*\*|__/g, '');
  for (const [re, dw, dd, mm, yy] of DATES) for (const m of t.matchAll(re)) {
    const iso = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(m[mm]), y = iso ? +iso[1] : +m[yy], mo = iso ? +iso[2] - 1 : MONTHS.findIndex(x => new RegExp(`^(?:${x})$`, 'i').test(m[mm])), d = iso ? +iso[3] : +m[dd], when = new Date(Date.UTC(y, mo, d));
    if (mo < 0 || when.getUTCDate() !== d || when.getUTCMonth() !== mo) continue;
    const was = m[dw], sv = DAYS.sv.includes(was.toLowerCase()), list = sv ? DAYS.sv : DAYS.en, now = list[when.getUTCDay()];
    if (now.toLowerCase() === was.toLowerCase() || AWAY.test(t.slice(Math.max(0, m.index - 60), m.index + m[0].length + 30))) continue;
    out.push({ said: m[0].replace(/\s+/g, ' ').trim(), was, now: sv && was[0] === was[0].toUpperCase() ? now[0].toUpperCase() + now.slice(1) : now, date: when.toISOString().slice(0, 10) });
  }
  return out;
}
module.exports = { equations, weekdays, readings, values, tokens, tidy };
