// Oakbloom Core - calendar files that a model wrote (2.204). Calendars refuse or quietly drop what is slightly wrong (seen: a reminder with
// TRIGGER:-PT1D, no UID and no DTSTAMP). What has only one meaning is put right; nothing else is touched.
'use strict';
const crypto = require('node:crypto');
// 2.209: the model wrote the time zone out from memory (seen: Europe/Stockholm at +0200, one hour off for a calendar that trusts it). When its
// numbers are not that zone's, the times are written in UTC, which every calendar shows in the user's own time, and the block goes.
const clocks = new Map();
function away(zone, ms) {                                    // minutes from UTC in that zone at that moment; null: no such zone
  try { if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    const p = Object.fromEntries(clocks.get(zone).formatToParts(ms).map(x => [x.type, x.value]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60000); } catch { return null; }
}
// 2.216: a zone written out as calendars want it, from the rules this computer knows, from the year before the event on.
const pad = n => String(n).padStart(2, '0'), wall = d => d.toISOString().slice(0, 19).replace(/[-:]/g, ''), offset = m => `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}${pad(Math.abs(m) % 60)}`;
function zoneBlock(zone, year) {
  const DAY = 864e5, YEARS = 7, turns = [], first = Date.UTC(year - 1, 0, 1), start = away(zone, first);
  for (let a = first, o = start; a < Date.UTC(year - 1 + YEARS, 0, 1); a += DAY) {
    const next = away(zone, a + DAY); if (next === o) continue;
    let lo = a, hi = a + DAY; while (hi - lo > 60000) { const mid = lo + Math.floor((hi - lo) / 120000) * 60000; if (away(zone, mid) === o) lo = mid; else hi = mid; }
    turns.push({ from: o, to: next, d: new Date(hi + o * 60000) }); o = next;
  }
  const part = (from, to, at, rule) => { const k = to > from ? 'DAYLIGHT' : 'STANDARD'; return [`BEGIN:${k}`, `DTSTART:${at}`, `TZOFFSETFROM:${offset(from)}`, `TZOFFSETTO:${offset(to)}`, ...(rule ? [`RRULE:${rule}`] : []), `END:${k}`]; };
  const rule = list => {                                     // "the last Sunday of March", when it holds every year
    const [f] = list, same = g => list.every(x => g(x) === g(f)), nth = x => Math.ceil(x.d.getUTCDate() / 7), last = x => new Date(+x.d + 7 * DAY).getUTCMonth() !== x.d.getUTCMonth();
    if (list.length !== YEARS || !same(x => x.d.getUTCMonth()) || !same(x => x.d.getUTCDay()) || !same(x => x.d.toISOString().slice(11)) || !same(x => `${x.from} ${x.to}`)) return '';
    const n = list.every(last) ? -1 : same(nth) ? nth(f) : 0; return n && `FREQ=YEARLY;BYMONTH=${f.d.getUTCMonth() + 1};BYDAY=${n}${['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][f.d.getUTCDay()]}`;
  };
  const up = turns.filter(x => x.to > x.from), down = turns.filter(x => x.to < x.from), rules = [up, down].map(l => l.length && rule(l));
  const body = turns.length && rules.every(Boolean) ? [up, down].flatMap((l, i) => part(l[0].from, l[0].to, wall(l[0].d), rules[i])) : [...part(start, start, '19700101T000000'), ...turns.flatMap(x => part(x.from, x.to, wall(x.d)))];
  return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...body, 'END:VTIMEZONE'];
}
// 2.216: times without a zone are the user's own clock, but GNOME Calendar shows such a time an hour off (seen on Fedora). They get the zone of this
// computer. A computer set to UTC tells nothing about where the user is: left as it is.
const here = () => { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return z && !/^(?:Etc\/.*|UTC|GMT)$/.test(z) ? z : null; };
const inUtc = (z, s) => { const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d))?/.exec(s), at = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] ?? 23), +(m[5] ?? 59), +(m[6] ?? 59)); let ms = at - away(z, at) * 60000; ms = at - away(z, ms) * 60000; return `${wall(new Date(ms))}Z`; };
function zoned(t) {
  const z = here(); if (!z) return t;
  return t.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT[ \t]*$/gm, ev => (!/^DTSTART(?:;VALUE=DATE-TIME)?:\d{8}T\d{6}[ \t]*\r?$/m.test(ev) ? ev : ev
    .replace(/^(DTSTART|DTEND|EXDATE|RDATE|RECURRENCE-ID)(?:;VALUE=DATE-TIME)?:(\d{8}T\d{6}(?:,\d{8}T\d{6})*)(?=[ \t]*\r?$)/gm, `$1;TZID=${z}:$2`)
    .replace(/^(RRULE:[^\r\n]*\bUNTIL=)(\d{8}(?:T\d{6})?)(?![\dTZ])/gm, (m, a, d) => a + inUtc(z, d))));             // with a zone, "until" is in UTC (RFC 5545)
}
const NAMED = /^(?:DTSTART|DTEND);TZID="?([^":;\r\n]+)"?:/gm;
function withBlocks(t) {                                     // every zone an event names stands in the file
  const there = new Set([...t.matchAll(/^BEGIN:VTIMEZONE\r?\n[\s\S]*?^TZID:([^\r\n]+?)\s*$/gm)].map(m => m[1])), year = +((/^DTSTART;TZID[^:\r\n]*:(\d{4})/m.exec(t) || [])[1] || 2027), nl = /\r\n/.test(t) ? '\r\n' : '\n';
  const add = [...new Set([...t.matchAll(NAMED)].map(m => m[1]))].filter(z => !there.has(z) && away(z, Date.UTC(year, 0, 10)) !== null);
  return add.length ? t.replace(/^BEGIN:VEVENT/m, () => add.flatMap(z => zoneBlock(z, year)).join(nl) + nl + 'BEGIN:VEVENT') : t;
}
function zones(t, said) {
  const BLOCK = /^BEGIN:VTIMEZONE\r?\n[\s\S]*?^END:VTIMEZONE[ \t]*\r?\n?/gm, wrong = new Set(), year = +((/^DTSTART[^:\r\n]*:(\d{4})/m.exec(t.replace(BLOCK, '')) || [])[1] || 2027);
  for (const b of t.match(BLOCK) || []) {
    const zone = (/^TZID:([^\r\n]+?)\s*$/m.exec(b) || [])[1], real = Array.from({ length: 12 }, (_, m) => zone && away(zone, Date.UTC(year, m, 10))); if (real.includes(null) || !zone) continue;
    const told = [...b.matchAll(/^TZOFFSETTO:([-+])(\d\d)(\d\d)/gm)].map(m => (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]));
    if (told.some(x => !real.includes(x))) wrong.add(zone);
  }
  // Named in an event, but not in the file: every zone must be (RFC 5545), and some calendars guess or refuse.
  const there = new Set((t.match(BLOCK) || []).map(b => (/^TZID:([^\r\n]+?)\s*$/m.exec(b) || [])[1])), missing = new Set([...t.matchAll(/^(?:DTSTART|DTEND);TZID="?([^":;\r\n]+)"?:/gm)].map(m => m[1]).filter(z => !there.has(z) && away(z, Date.UTC(year, 0, 10)) !== null));
  const bad = [...wrong]; for (const z of missing) wrong.add(z);
  if (!wrong.size) return t;
  const before = t;
  t = t.replace(BLOCK, b => (wrong.has((/^TZID:([^\r\n]+?)\s*$/m.exec(b) || [])[1]) ? '' : b));
  t = t.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT[ \t]*$/gm, ev => (/^RRULE/m.test(ev) ? ev : ev.replace(/^(DTSTART|DTEND);TZID="?([^":;\r\n]+)"?:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)[ \t]*$/gm, (m, k, z, ...d) => {
    if (!wrong.has(z)) return m; const at = Date.UTC(+d[0], d[1] - 1, +d[2], +d[3], +d[4], +d[5]); let ms = at - away(z, at) * 60000; ms = at - away(z, ms) * 60000;
    return `${k}:${new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '')}`; })));
  t = withBlocks(t);                                         // a repeated event keeps its zone, and the right hours of it
  if (t === before) return t;
  if (bad.length) said.push(`the hours of the time zone ${bad.join(', ')} were wrong and are put right; the times show right in the user's calendar`);
  if (missing.size) said.push(`the time zone ${[...missing].join(', ')} was named but not in the file; that is mended, and the times show right in the user's calendar`);
  return t;
}
function mend(text, now = new Date()) {
  const said = []; if (typeof text !== 'string' || !/^BEGIN:VCALENDAR\s*$/m.test(text)) return { text, said };
  let t = text.replace(/^(TRIGGER[^:\r\n]*:[-+]?P)T(\d+)([DW])[ \t]*$/gm, (m, a, n, u) => { said.push(`${m.trim()} is no valid time, it is now ${a.replace(/^.*:/, 'TRIGGER:')}${n}${u}`); return a + n + u; });
  t = t.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT[ \t]*$/gm, ev => {
    const own = ev.replace(/^BEGIN:VALARM[\s\S]*?^END:VALARM[ \t]*\r?\n?/gm, ''), add = [];     // an alarm has its own fields
    if (!/^UID[;:]/m.test(own)) add.push(`UID:${crypto.randomUUID()}@oakbloom`);
    if (!/^DTSTAMP[;:]/m.test(own)) add.push(`DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, '')}`);
    if (!add.length) return ev; said.push(`${add.map(x => x.split(':')[0]).join(' and ')} added, which every event must have`);
    const nl = /\r\n/.test(ev) ? '\r\n' : '\n'; return ev.replace(/^BEGIN:VEVENT\r?\n/, m => m + add.join(nl) + nl);
  });
  // 2.215: an alarm that stands after its event instead of in it is dropped by calendars (seen: "remind me a day before", and it would never have rung)
  t = t.replace(/^END:VEVENT[ \t]*\r?\n((?:\s*BEGIN:VALARM[ \t]*\r?\n(?:(?!END:VALARM|BEGIN:)[^\n]*\n)*END:VALARM[ \t]*\r?\n)+)/gm, (m, alarms) => { said.push('the alarm stood outside its event and is in it now'); return alarms + m.slice(0, m.length - alarms.length); });
  t = zones(t, said);
  const own = zoned(t); if (own !== t) { t = withBlocks(own); said.push(`the times had no time zone and are in the user's own now, ${here()}`); }
  return { text: t, said: [...new Set(said)] };
}
// 2.215: when each event starts and rings, on the user's own clock: said to the model after it wrote the file, so that a wrong hour or day shows itself
// (seen: "at 10" written as 08:00 UTC, which is 9 in Sweden; "tomorrow", asked on 30 December, as 30 July of that year). Told, never refused or
// changed: a past day can be what was meant.
const two = n => String(n).padStart(2, '0'), dayOf = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const said = d => `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${dayOf(d)} ${two(d.getHours())}:${two(d.getMinutes())}`;
function moment(ev, key) {                                   // { at, day }: that field as a moment here; day: a whole day
  const m = new RegExp(`^${key}([^:\\r\\n]*):(\\d{4})(\\d\\d)(\\d\\d)(?:T(\\d\\d)(\\d\\d)(\\d\\d)?(Z)?)?`, 'm').exec(ev); if (!m) return null;
  const d = [+m[2], m[3] - 1, +m[4], +(m[5] || 0), +(m[6] || 0)], zone = (/TZID="?([^";]+)/.exec(m[1]) || [])[1], utc = Date.UTC(...d);
  if (m[8]) return { at: new Date(utc) };
  const off = m[5] && zone ? away(zone, utc) : null;
  return off === null ? { at: new Date(...d), day: !m[5] } : { at: new Date(utc - away(zone, utc - off * 60000) * 60000) };
}
// When the user asked to be reminded: minutes before the event (0: at that time), null when the words do not say it plainly.
const NUM = { a: 1, an: 1, one: 1, en: 1, ett: 1, two: 2, två: 2, three: 3, tre: 3, half: 0.5, halv: 0.5 }, UNIT = [[/^(m|min)/, 1], [/^(h|t)/, 60], [/^d/, 1440], [/^(w|v)/, 10080]];
function ahead(words) {
  const t = String(words || '').toLowerCase().replace(/(?<!\p{L})(?:en )?kvart(?= (?:innan|före|tidigare|i förväg))|\b(?:a )?quarter (?:of an |-)?hour\b/gu, '15 minutes').replace(/(?<!\p{L})(?:en )?halvtimme(?!\p{L})|\bhalf(?: |-)hour\b/gu, '30 minutes');
  if (!/\b(?:remind|reminder|alarm)|påminn/u.test(t)) return null;
  const all = [...t.matchAll(/(?<![\p{L}\d])(\d+|an?|one|two|three|half an?|en halv|ett|en|två|tre)\s*(minutes?|mins?|minuter|minut|hours?|h|timmar|timme|days?|dagar|dag|dygn|weeks?|veckor|vecka)\s+(?:before|earlier|ahead|in advance|innan|före|i förväg|tidigare)(?!\p{L})/gu)];
  if (all.length === 1) { const n = /^(half|en halv)/.test(all[0][1]) ? 0.5 : NUM[all[0][1]] || +all[0][1]; return n * UNIT.find(u => u[0].test(all[0][2]))[1]; }
  if (all.length || /\b(?:before|earlier|ahead|advance|innan|före|förväg|tidigare)\b/u.test(t)) return /\b(?:the day before|dagen innan|dagen före)\b/u.test(t) && !all.length ? 1440 : null;
  return /^\s*(?:(?:hi|hey|hej|please|can you|could you|kan du)[ ,]+)*(?:remind me|påminn mig)\b/u.test(t) && /\d|\bnoon\b/.test(t) ? 0 : null;
}
// Is that hour of the day in the words? "10", "10:00", "9.30", "2 pm"; a number up to 12 can be meant for the afternoon.
const clock = (words, d) => [...String(words || '').matchAll(/(?<![\d.:,])(\d{1,2})(?:[:.](\d\d))?(?![\d:])(?!\s*(?:min|h\b|hour|tim|day|dag|week|veck))\s*(am|pm)?/gi)].some(m => { const h = +m[1], min = +(m[2] || 0), p = (m[3] || '').toLowerCase(); return min === d.getMinutes() && (p ? h % 12 + (p === 'pm' ? 12 : 0) === d.getHours() : h === d.getHours() || (h <= 12 && h % 12 === d.getHours() % 12)); });
// The one day of the week the user named (0: Sunday), else null. Seen: "on Tuesday" put on a Wednesday and called Tuesday in the answer.
const DAYS = ['sunday|söndag', 'monday|måndag', 'tuesday|tisdag', 'wednesday|onsdag', 'thursday|torsdag', 'friday|fredag', 'saturday|lördag'].map(d => new RegExp(`(?<!\\p{L})(?:${d})(?:s|en|ar)?(?!\\p{L})`, 'iu'));
const weekday = words => { const w = String(words || ''), hit = DAYS.flatMap((re, i) => (re.test(w) ? [i] : [])); return hit.length === 1 && !/(?<!\p{L})(?:before|after|innan|före|efter)\s+(?:next |nästa )?\p{L}*day\b|(?<!\p{L})(?:före|efter|innan)\s+\p{L}+dag/iu.test(w) ? hit[0] : null; };
const trigger = m => (!m ? 'PT0S' : m % 1440 === 0 ? `-P${m / 1440}D` : m % 60 === 0 ? `-PT${m / 60}H` : `-PT${m}M`);
function times(text, now = new Date(), words = '', tool = false) {   // tool: made by make_reminder, and put right with it
  if (typeof text !== 'string' || !/^BEGIN:VCALENDAR\s*$/m.test(text)) return '';
  const all = text.match(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT/gm) || [], out = [], old = []; let first = null;
  for (const ev of all) {
    const own = ev.replace(/^BEGIN:VALARM[\s\S]*?^END:VALARM[ \t]*\r?\n?/gm, ''), start = moment(own, 'DTSTART'); if (!start || Number.isNaN(+start.at)) continue;
    const name = `"${((/^SUMMARY[^:\r\n]*:([^\r\n]*)/m.exec(own) || [])[1] || 'event').trim().slice(0, 60)}"`, rings = [];
    for (const [, how, sign, w, d, h, min] of ev.matchAll(/^TRIGGER([^:\r\n]*):([-+]?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?[ \t]*$/gm)) {
      const from = /RELATED=END/i.test(how) ? moment(own, 'DTEND') : start; if (!from) continue;
      rings.push(new Date(+from.at + (sign === '-' ? -1 : 1) * (((+w || 0) * 7 + (+d || 0)) * 1440 + (+h || 0) * 60 + (+min || 0)) * 60000));
    }
    first = first || { start, rings };
    out.push(`${name} ${start.day ? said(start.at).slice(0, -6) + ' (all day)' : said(start.at)}${rings.length ? `, alarm ${rings.map(said).join(' and ')}` : ''}`);
    if (!/^(RRULE|RDATE)[;:]/m.test(own) && dayOf(start.at) < dayOf(now)) old.push(name);
  }
  if (!out.length) return '';
  // the alarm that was asked for in plain words, held against the one in the file (seen: a day before at 08:00 for an event at 9.30; 15 minutes before for "at 9")
  const want = all.length === 1 && first && !first.start.day ? ahead(words) : null, right = want === null ? null : new Date(+first.start.at - want * 60000);
  // 2.216: the event put at the hour of its alarm (seen: "15 minutes before the meeting at 10" as an event at 09:45)
  const meant = want ? new Date(+first.start.at + want * 60000) : null, moved = meant && clock(words, meant) && !clock(words, first.start.at) ? `The user's event is at ${said(meant).slice(-5)}, not ${said(first.start.at).slice(-5)}, which is when it should ring: ${tool ? `call make_reminder again with "start": "${said(meant).slice(4)}" and "alarm": ${want}` : `put the event at ${said(meant)} with TRIGGER:${trigger(want)}`}. ` : '';
  const alarm = moved || (right && !first.rings.some(r => +r === +right) ? `The user asked for the alarm at ${said(right)}: if the event's own time is right, that is ${tool ? `"alarm": ${want}. Call make_reminder again` : `TRIGGER:${trigger(want)} in the event. Put it right`}. ` : '');
  const named = all.length === 1 && first ? weekday(words) : null, off = named === null ? 0 : (named - first.start.at.getDay() + 7) % 7, near = !!off && new Date(first.start.at.getFullYear(), first.start.at.getMonth(), first.start.at.getDate() + (off > 3 ? off - 7 : off));
  if (near && dayOf(near) < dayOf(now)) near.setDate(near.getDate() + 7);
  const day = off ? `The user said ${near.toLocaleDateString('en-GB', { weekday: 'long' })}, and ${dayOf(first.start.at)} is a ${first.start.at.toLocaleDateString('en-GB', { weekday: 'long' })}: the ${near.toLocaleDateString('en-GB', { weekday: 'long' })} is ${dayOf(near)}. ${tool ? 'Call make_reminder again' : 'Write the file again'} with that day. ` : '';
  return `Once the user opens the file, their calendar has: ${out.slice(0, 5).join('; ')}${out.length > 5 ? `; and ${out.length - 5} more` : ''}. ${day}${alarm}` + (old.length
    ? `${old.slice(0, 3).join(', ')}${old.length > 3 ? ` and ${old.length - 3} more` : ''} ${old.length > 1 ? 'are' : 'is'} on a day that has passed: today is ${dayOf(now)}. Unless the user meant a past day, ${tool ? 'call make_reminder again' : 'write the file again'} with the right date.`
    : `If a day or time is not what the user asked for, ${tool ? 'call make_reminder again' : 'write the file again'}.`);
}
// A calendar file was asked for, and a document is about to be made: what to do instead, else ''.
const ASKS = /\b(?:calendar (?:file|invite|entry|event)|\.?ics\b|ical(?:endar)?)|kalender(?:fil|händelse|inbjudan)/i;
function instead(said, file) {
  if (!/\.(pdf|docx|xlsx|pptx)$/i.test(String(file || '').trim()) || !ASKS.test(said) || /\b(?:pdf|word|excel|powerpoint|docx|xlsx|pptx|document|dokument)\b/i.test(said)) return '';
  return 'Not made: the user asked for a calendar file, which no calendar can read from a document. Make it with make_reminder.';
}
// 2.216: make_reminder. The model gives what and when, Oakbloom writes the file (by hand it cost 1,200 to 1,900 written tokens, and hours and alarms came
// out wrong). The times stand in this computer's own zone, so a repeated event stays at its hour when the clocks change.
const DEF = { type: 'function', function: { name: 'make_reminder',
  description: 'Make a calendar file (.ics) of events. The user opens it and their calendar rings; you cannot.',
  parameters: { type: 'object', properties: { events: { type: 'array', items: { type: 'object', properties: {
    title: { type: 'string' }, start: { type: 'string', description: 'Of the event itself, local: "2027-01-31 09:00"; whole day: the date' }, end: { type: 'string' },
    alarm: { type: 'integer', description: 'Minutes before, if asked; else 0' },
    repeat: { type: 'string', description: '"FREQ=WEEKLY;BYDAY=MO"' }, place: { type: 'string' }, notes: { type: 'string' } }, required: ['title', 'start'] } } }, required: ['events'] } } };
function when(v) {                                           // { d, day } or null
  const m = /^\s*(\d{4})-(\d\d?)-(\d\d?)(?:[T ]+(\d\d?)[:.](\d\d)(?::\d\d(?:\.\d+)?)?\s*(Z|[-+]\d\d:?\d\d)?)?\s*$/i.exec(String(v ?? '')); if (!m) return null;
  const n = [+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)], d = new Date(...n);
  if (d.getMonth() !== n[1] || d.getDate() !== n[2] || n[3] > 23 || n[4] > 59) return null;
  return { d, day: m[4] === undefined, n };
}
const flat = w => `${w.n[0]}${two(w.n[1] + 1)}${two(w.n[2])}` + (w.day ? '' : `T${two(w.n[3])}${two(w.n[4])}00`), later = (w, days, min) => { const d = new Date(Date.UTC(...w.n) + (days * 1440 + min) * 60000); return { day: w.day, n: [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()] }; };
const inText = s => String(s).trim().replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
// No line over 75 bytes (RFC 5545); a letter is never cut in two.
const folded = l => { const out = []; let row = '', n = 0; for (const c of l) { const b = Buffer.byteLength(c); if (n + b > 74) { out.push(row); row = ' '; n = 1; } row += c; n += b; } return [...out, row].join('\r\n'); };
const RULE = /^(?=[^\n]*\bFREQ=(?:HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)\b)[A-Z]+=[\w,+-]+(?:;[A-Z]+=[\w,+-]+)*$/;
function made(args, now = new Date()) {                      // { path, content } or { error }
  const list = Array.isArray(args && args.events) ? args.events : args && args.events && typeof args.events === 'object' ? [args.events] : args && args.title ? [args] : [];
  if (!list.length) return { error: 'give "events": a list with "title" and "start" for each' };
  if (list.length > 200) return { error: 'at most 200 events in one file' };
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Oakbloom AI//EN', 'CALSCALE:GREGORIAN'], stamp = now.toISOString().slice(0, 10).replace(/-/g, '') + 'T000000Z';
  for (const [i, e] of list.entries()) {
    const at = `event ${i + 1}`, title = String((e && e.title) || '').trim(); if (!title) return { error: `${at} has no "title"` };
    const start = when(e.start); if (!start) return { error: `${at}: "start" is ${JSON.stringify(e.start ?? null)}; write it as "2027-01-31 09:00", or "2027-01-31" for a whole day` };
    let end = e.end == null || e.end === '' ? null : when(e.end); if (!end && e.end) return { error: `${at}: "end" is ${JSON.stringify(e.end)}; write it like "start"` };
    if (end && end.day !== start.day) return { error: `${at}: give "start" and "end" both with a time, or both without` };
    if (end && (start.day ? end.d < start.d : end.d <= start.d)) return { error: `${at}: "end" is not after "start"` };
    end = start.day ? later(end || start, 1, 0) : end || later(start, 0, 30);                        // the day after the last one, as the format wants it
    const alarm = e.alarm == null || e.alarm === '' ? 0 : Number(e.alarm); if (!Number.isInteger(alarm) || alarm < 0) return { error: `${at}: "alarm" is a whole number of minutes before the start, 0 or more` };
    const rule = String(e.repeat || '').trim().replace(/^RRULE:/i, '').toUpperCase().replace(/;$/, ''), plain = /^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(rule) ? `FREQ=${rule}` : rule;
    if (plain && !RULE.test(plain)) return { error: `${at}: "repeat" is not a rule a calendar knows; write it like "FREQ=WEEKLY;BYDAY=MO"` };
    const kind = start.day ? ';VALUE=DATE' : '', ring = start.day ? 540 - alarm : -alarm, m = Math.abs(ring);     // a whole day rings at nine that morning, or so long before that
    const body = [`DTSTART${kind}:${flat(start)}`, `DTEND${kind}:${flat(end)}`, ...(plain ? [`RRULE:${plain}`] : []), `SUMMARY:${inText(title)}`, ...(e.place ? [`LOCATION:${inText(e.place)}`] : []), ...(e.notes ? [`DESCRIPTION:${inText(e.notes)}`] : [])];
    // The same file opened twice is one event. Anything changed, the alarm too, makes another: GNOME Calendar refuses a known UID without a word, and
    // the old alarm would go on ringing. The model is told to have the old event deleted (agent.js).
    const uid = crypto.createHash('sha1').update([...body, ring].join('\n')).digest('hex').slice(0, 32);
    out.push('BEGIN:VEVENT', `UID:${uid}@oakbloom`, `DTSTAMP:${stamp}`, ...body, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${inText(title)}`, `TRIGGER:${ring < 0 ? '-' : ''}${m % 1440 === 0 && m ? `P${m / 1440}D` : m % 60 === 0 && m ? `PT${m / 60}H` : `PT${m}M`}`, 'END:VALARM', 'END:VEVENT');
  }
  const name = String(list[0].title).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-$/, '') || 'reminder';
  return { path: `${list.length > 1 ? `${name}-and-${list.length - 1}-more` : name}.ics`, content: withBlocks(zoned([...out, 'END:VCALENDAR'].join('\r\n'))).split('\r\n').map(folded).join('\r\n') + '\r\n', n: list.length };
}
const words = t => (String(t).match(/^SUMMARY:[^\r\n]*/gm) || []).flatMap(l => l.slice(8).toLowerCase().match(/\p{L}{3,}/gu) || []);   // of the titles
module.exports = { DEF, made, words, times, ahead, mend, instead };
