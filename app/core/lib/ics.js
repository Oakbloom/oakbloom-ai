// Oakbloom Core - calendar files that a model wrote (2.204). Calendars refuse or quietly drop what is slightly wrong (seen: a reminder with
// TRIGGER:-PT1D, no UID and no DTSTAMP). What has only one meaning is put right; nothing else is touched.
'use strict';
const crypto = require('node:crypto');
// 2.209: the model wrote the time zone out from memory (seen: Europe/Stockholm at +0200, one hour off for a calendar that trusts it). When its
// numbers are not that zone's, the times are written in UTC, which every calendar shows in the user's own time, and the block goes.
function away(zone, ms) {                                    // minutes from UTC in that zone at that moment; null: no such zone
  try { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ms).map(x => [x.type, x.value]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60000); } catch { return null; }
}
function zones(t, said) {
  const BLOCK = /^BEGIN:VTIMEZONE\r?\n[\s\S]*?^END:VTIMEZONE[ \t]*\r?\n?/gm, wrong = new Set(), year = +((/^DTSTART[^:\r\n]*:(\d{4})/m.exec(t.replace(BLOCK, '')) || [])[1] || 2027);
  for (const b of t.match(BLOCK) || []) {
    const zone = (/^TZID:([^\r\n]+?)\s*$/m.exec(b) || [])[1], real = [0, 6].map(m => zone && away(zone, Date.UTC(year, m, 10))); if (real.includes(null) || !zone) continue;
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
  if (t === before) return t;
  if (bad.length) said.push(`the hours of the time zone ${bad.join(', ')} were wrong and are taken out; the times are in UTC now and show right in the user's calendar`);
  if (missing.size) said.push(`the time zone ${[...missing].join(', ')} was named but not in the file; the times are in UTC now and show right in the user's calendar`);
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
  t = zones(t, said);
  return { text: t, said: [...new Set(said)] };
}
// 2.215: an event on a day that has been (seen once in 17: "remind me tomorrow", asked on 30 December, came out as 30 July of that year, and the user
// would have missed the dentist). Only told, never refused or changed: a past day can be what was meant. Not for one that repeats.
function past(text, now = new Date()) {
  if (typeof text !== 'string' || !/^BEGIN:VCALENDAR\s*$/m.test(text)) return '';
  const two = n => String(n).padStart(2, '0'), today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`, old = [];
  for (const ev of text.match(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT/gm) || []) {
    if (/^(RRULE|RDATE)[;:]/m.test(ev)) continue;
    const d = /^DTSTART[^:\r\n]*:(\d{4})(\d\d)(\d\d)/m.exec(ev), day = d && `${d[1]}-${d[2]}-${d[3]}`;
    if (day && day < today) old.push(`"${((/^SUMMARY[^:\r\n]*:([^\r\n]*)/m.exec(ev) || [])[1] || 'an event').trim().slice(0, 60)}" is on ${day}`);
  }
  if (!old.length) return '';
  return `${old.slice(0, 3).join(', ')}${old.length > 3 ? ` and ${old.length - 3} more events` : ''}. That day has passed: today is ${today}. Unless the user meant a past day, write the file again with the right date.`;
}
// A calendar file was asked for, and a document is about to be made: what to do instead, else ''.
const ASKS = /\b(?:calendar (?:file|invite|entry|event)|\.?ics\b|ical(?:endar)?)|kalender(?:fil|händelse|inbjudan)/i;
function instead(said, file) {
  if (!/\.(pdf|docx|xlsx|pptx)$/i.test(String(file || '').trim()) || !ASKS.test(said) || /\b(?:pdf|word|excel|powerpoint|docx|xlsx|pptx|document|dokument)\b/i.test(said)) return '';
  return 'Not made: the user asked for a calendar file, which no calendar can read from a document. Write a text file that ends in .ics with write_file: BEGIN:VCALENDAR, VERSION:2.0, PRODID, BEGIN:VEVENT, UID, DTSTAMP, DTSTART, DTEND, SUMMARY; for a reminder the day before BEGIN:VALARM, ACTION:DISPLAY, DESCRIPTION, TRIGGER:-P1D, END:VALARM; then END:VEVENT, END:VCALENDAR.';
}
module.exports = { past, mend, instead };
