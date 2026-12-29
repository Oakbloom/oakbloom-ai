// Oakbloom Core - calendar files that a model wrote (2.204). Calendars refuse or quietly drop what is slightly wrong (seen: a reminder with
// TRIGGER:-PT1D, no UID and no DTSTAMP). What has only one meaning is put right; nothing else is touched.
'use strict';
const crypto = require('node:crypto');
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
  return { text: t, said: [...new Set(said)] };
}
// A calendar file was asked for, and a document is about to be made: what to do instead, else ''.
const ASKS = /\b(?:calendar (?:file|invite|entry|event)|\.?ics\b|ical(?:endar)?)|kalender(?:fil|händelse|inbjudan)/i;
function instead(said, file) {
  if (!/\.(pdf|docx|xlsx|pptx)$/i.test(String(file || '').trim()) || !ASKS.test(said) || /\b(?:pdf|word|excel|powerpoint|docx|xlsx|pptx|document|dokument)\b/i.test(said)) return '';
  return 'Not made: the user asked for a calendar file, which no calendar can read from a document. Write a text file that ends in .ics with write_file: BEGIN:VCALENDAR, VERSION:2.0, PRODID, BEGIN:VEVENT, UID, DTSTAMP, DTSTART, DTEND, SUMMARY; for a reminder the day before BEGIN:VALARM, ACTION:DISPLAY, DESCRIPTION, TRIGGER:-P1D, END:VALARM; then END:VEVENT, END:VCALENDAR.';
}
module.exports = { mend, instead };
