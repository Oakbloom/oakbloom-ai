// 2.223: days that fall on another date every year, worked out here when the user names one. Seen: a countdown page to Midsummer Eve 2027
// that ended on 18 June (it is the 25th), from a rule the model remembered wrongly. Said only when such a day is named, about 25 tokens.
'use strict';
const DAY = 864e5, utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d)), plus = (d, n) => new Date(+d + n * DAY);
function easter(y) {                                       // Western churches, any year in the Gregorian calendar
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30, l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return utc(y, Math.floor((h + l - 7 * m + 114) / 31), (h + l - 7 * m + 114) % 31 + 1);
}
const from = (d, wd) => plus(d, (wd - d.getUTCDay() + 7) % 7);               // the first such weekday on or after that date
const E = n => y => plus(easter(y), n), SE = 'Sweden and Finland';
// name in English, where it holds (empty: everywhere it is kept), how it is written, the day
const FEASTS = [
  ['Midsummer Eve', SE, /midsummer(?:['’]?s)?[- ]eve|midsommarafton/iu, y => from(utc(y, 6, 19), 5)],
  ['Midsummer Day', SE, /midsummer(?:['’]?s)?[- ]day|midsommardag/iu, y => from(utc(y, 6, 20), 6)],
  ['Shrove Tuesday', '', /shrove tuesday|pancake day|mardi gras|fettisdag/iu, E(-47)],
  ['Ash Wednesday', '', /ash wednesday|askonsdag/iu, E(-46)],
  ['Palm Sunday', '', /palm sunday|palmsöndag/iu, E(-7)],
  ['Maundy Thursday', '', /maundy thursday|skärtorsdag/iu, E(-3)],
  ['Good Friday', '', /good friday|långfredag/iu, E(-2)],
  ['Easter Eve', '', /easter (?:eve|saturday)|påskafton/iu, E(-1)],
  ['Easter Monday', '', /easter monday|annandag påsk/iu, E(1)],
  ['Easter Sunday', 'Western churches', /(?<!orthodox )(?<!greek )easter(?! (?:eve|saturday|monday|island))|påskdag|(?<!annandag )påsk(?:en|helgen)?(?!\p{L})/iu, E(0)],
  ['Ascension Day', '', /ascension(?: day)?|kristi himmelsfärd/iu, E(39)],
  ['Whit Sunday (Pentecost)', '', /pentecost|whit ?sunday|pingst(?:dag|en|helgen)?(?!\p{L})/iu, E(49)],
  ["All Saints' Day", SE, /alla helgons dag/iu, y => from(utc(y, 10, 31), 6)],
  ['the first Sunday of Advent', '', /(?:first sunday (?:of|in) advent|första (?:söndagen i )?advent)/iu, y => plus(from(utc(y, 12, 18), 0), -21)],
  ['Thanksgiving', 'USA', /(?<!canadian )thanksgiving(?! in canada)/iu, y => plus(from(utc(y, 11, 1), 4), 21)],
  ['Black Friday', '', /black friday/iu, y => plus(from(utc(y, 11, 1), 4), 22)],
  ["Mother's Day", 'Sweden', /mors dag/iu, y => from(utc(y, 5, 25), 0)],
  ["Father's Day", 'Sweden', /fars dag/iu, y => plus(from(utc(y, 11, 1), 0), 7)],
];
const said = d => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', '');
// at: when the message was sent, so that the text stays the same for good. Without a year: the next time it comes.
function note(text, at) {
  const t = String(text || '').slice(0, 20000), now = at instanceof Date ? at : new Date(at); if (isNaN(now)) return '';
  const today = utc(now.getFullYear(), now.getMonth() + 1, now.getDate()), years = [...new Set([...t.matchAll(/(?<![\d.,/-])(20\d\d)(?![\d/]|[.,-]\d)/g)].map(m => +m[1]))];
  const hits = FEASTS.filter(f => new RegExp(`(?<!\\p{L})(?:${f[2].source})`, 'iu').test(t)); if (!hits.length || hits.length > 4 || years.length > 3) return '';
  const days = hits.flatMap(([name, where, , day]) => (years.length ? years : [day(today.getUTCFullYear()) < today ? today.getUTCFullYear() + 1 : today.getUTCFullYear()]).map(y => `${name}${where ? ` (${where})` : ''}: ${said(day(y))}`));
  return `[From Oakbloom's calendar, not from the user: ${days.join('; ')}]`;
}
module.exports = { note, easter };
