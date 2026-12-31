// 2.216: make_reminder: the model gives what and when, Oakbloom writes the calendar file, in the workspace (which may stay asleep) and on the computer itself.
'use strict';
process.env.TZ = 'Europe/Stockholm';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), L = f => require('../app/core/lib/' + f);
const ics = L('ics'), agent = L('agent'), { makeTools } = L('tools'), now = new Date(2026, 11, 31, 10);
const one = (e, n) => ics.made({ events: [e] }, n || now), has = (e, re) => assert.match(one(e).content, re);
// times, alarms, whole days, repeats
has({ title: 'Call Eva; now, please', start: '2027-01-07 09:00', alarm: 60 }, /DTSTART;TZID=Europe\/Stockholm:20270107T090000\r\nDTEND;TZID=Europe\/Stockholm:20270107T093000\r\nSUMMARY:Call Eva\\; now\\, please\r\n[\s\S]*TRIGGER:-PT1H\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n$/);
has({ title: 'a', start: '2027-01-07T09:00' }, /TRIGGER:PT0M/); has({ title: 'a', start: '2027-01-07 09:00', alarm: 1440 }, /TRIGGER:-P1D/); has({ title: 'a', start: '2027-01-07 23:50' }, /DTEND;TZID=Europe\/Stockholm:20270108T002000/);
has({ title: 'Bins', start: '2027-12-31', repeat: 'weekly' }, /DTSTART;VALUE=DATE:20271231\r\nDTEND;VALUE=DATE:20280101\r\nRRULE:FREQ=WEEKLY\r\n[\s\S]*TRIGGER:PT9H/);
has({ title: 'a', start: '2027-01-07', alarm: 1440 }, /TRIGGER:-PT15H/); has({ title: 'a', start: '2027-01-07', repeat: 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6' }, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6\r\n/);
for (const l of one({ title: 'å'.repeat(200), start: '2027-01-07' }).content.split('\r\n')) assert(Buffer.byteLength(l) <= 75 && !l.includes('\ufffd'), l);
for (const [e, re] of [[{ start: '2027-01-07' }, /title/], [{ title: 'a', start: 'tomorrow' }, /"start" is "tomorrow"/], [{ title: 'a', start: '2027-02-30' }, /start/], [{ title: 'a', start: '2027-01-07 10:00', end: '2027-01-07 09:00' }, /not after/], [{ title: 'a', start: '2027-01-07', repeat: 'FREQ=WEEKLY\nX:1' }, /repeat/], [{ title: 'a', start: '2027-01-07 09:00', alarm: -5 }, /alarm/]]) assert.match(one(e).error, re);
assert.equal(one({ title: '../../Ring Åsa!', start: '2027-01-07' }).path, 'ring-åsa.ics'); assert.equal(ics.made({ events: [{ title: 'A b', start: '2027-01-07' }, { title: 'C', start: '2027-01-08' }] }).path, 'a-b-and-1-more.ics');
assert.equal(one({ title: 'a', start: '2027-01-07' }).content, one({ title: 'a', start: '2027-01-07' }, new Date(2026, 11, 31, 11)).content, 'the same call is the same step');
for (const [t, n] of [['Påminn mig varje måndag kl 7.30, en kvart innan.', 15], ['Remind me a quarter of an hour before', 15], ['Remind me half an hour before', 30], ['påminn mig en halvtimme före', 30], ['Påminn mig en timme innan', 60], ['Påminn mig kvart över nio', null]]) assert.equal(ics.ahead(t), n, t);
// the same event is the same; anything changed is another (GNOME Calendar refuses a known one without a word, and the old alarm goes on)
const id = e => ics.made({ events: [e] }).content.match(/UID:\S+/)[0], ev = { title: 'Laundry', start: '2027-01-02 15:00', alarm: 30, notes: 'Rings 14:30' };
assert.equal(id(ev), id({ ...ev })); for (const x of [{ alarm: 10 }, { notes: 'x' }, { title: 'Laundry 2' }, { start: '2027-01-03 15:00' }, { repeat: 'WEEKLY' }]) assert.notEqual(id(ev), id({ ...ev, ...x }));
// the zone of this computer stands in the file, with its rules (GNOME Calendar shows a time without one an hour off)
const week = one({ title: 'a', start: '2027-01-07 09:00', repeat: 'FREQ=WEEKLY;UNTIL=20270601' });
has({ title: 'a', start: '2027-01-07 09:00' }, /BEGIN:VTIMEZONE\r\nTZID:Europe\/Stockholm\r\nBEGIN:DAYLIGHT\r\nDTSTART:20260329T020000\r\nTZOFFSETFROM:\+0100\r\nTZOFFSETTO:\+0200\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nEND:DAYLIGHT\r\nBEGIN:STANDARD\r\nDTSTART:20261025T030000\r\n[\s\S]*BYMONTH=10;BYDAY=-1SU\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT/);
assert.match(week.content, /UNTIL=20270601T215959Z/); assert(!/VTIMEZONE/.test(one({ title: 'a', start: '2027-01-07' }).content), 'a whole day has no zone');
assert.deepEqual(ics.mend(week.content), { text: week.content, said: [] });
const loose = ics.mend('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTAMP:20260101T000000Z\nDTSTART:20270107T090000\nRRULE:FREQ=DAILY\nEXDATE:20270108T090000\nEND:VEVENT\nEND:VCALENDAR\n');
assert.match(loose.text, /END:VTIMEZONE\nBEGIN:VEVENT[\s\S]*DTSTART;TZID=Europe\/Stockholm:20270107T090000\n[\s\S]*EXDATE;TZID=Europe\/Stockholm:/); assert.match(loose.said[0], /no time zone/);
for (const [z, re] of [['America/New_York', /BYMONTH=3;BYDAY=2SU[\s\S]*BYMONTH=11;BYDAY=1SU/], ['Asia/Kolkata', /TZOFFSETTO:\+0530\nEND:STANDARD\nEND:VTIMEZONE/], ['Asia/Jerusalem', /DTSTART:20270326T020000/]]) assert.match(ics.mend(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTAMP:20260101T000000Z\nDTSTART;TZID=${z}:20270107T090000\nRRULE:FREQ=DAILY\nEND:VEVENT\nEND:VCALENDAR\n`).text, re, z);
// the event put at the hour of its alarm: the note names the event's own time (three questions of a real test round)
for (const [q, start, re] of [['Påminn mig en kvart innan mötet med banken på måndag kl 10.', '2027-01-04 09:45', /is at 10:00, not 09:45.*"start": "2027-01-04 10:00" and "alarm": 15/], ['I have a job interview on Tuesday at 1 pm. Remind me half an hour before.', '2027-01-05 12:30', /"start": "2027-01-05 13:00" and "alarm": 30/], ['Påminn mig 30 minuter innan tvättiden på lördag kl 15.', '2027-01-02 14:30', /"start": "2027-01-02 15:00" and "alarm": 30/]]) {
  assert.match(ics.times(one({ title: 'a', start }).content, now, q, true), re); assert(!/user's event|asked for the alarm/.test(ics.times(one({ title: 'a', start: /"start": "([^"]+)/.exec(re.source)?.[1] || start, alarm: +/(\d+)\/?$/.exec(re.source)[1] }).content, now, q, true)), q);
}
// the day of the week the user named
const on = (q, start) => ics.times(one({ title: 'a', start }).content, now, q, true);
assert.match(on('I have a job interview on Tuesday at 1 pm.', '2027-01-06 13:00'), /said Tuesday, and 2027-01-06 is a Wednesday: the Tuesday is 2027-01-05\. Call make_reminder again/); assert.match(on('Tvättid på lördag kl 15', '2027-01-03 15:00'), /the Saturday is 2027-01-02/); assert.match(on('on Tuesday at 9', '2027-01-01 09:00'), /the Tuesday is 2027-01-05/);
for (const [q, s] of [['on Tuesday at 1 pm', '2027-01-05 13:00'], ['remind me on Monday about the dinner on Friday', '2027-01-06 13:00'], ['the day before Tuesday', '2027-01-04 09:00'], ['dagen före tisdag', '2027-01-04 09:00'], ['tomorrow at 9', '2027-01-01 09:00'], ['varje fredag', '2027-01-01']]) assert(!/The user said/.test(on(q, s)), q);
// a whole answer
async function go(said, calls, folder, past = []) {
  const rows = [...past, { id: 1, role: 'user', content: said, data: {} }], asked = [], steps = []; let id = 1, step = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
  const tools = makeTools({ web: false, chatId: 'c', ...folder });
  const llama = { streamChat: async () => { const c = calls[step++]; return { content: c ? '' : 'Ready. Open the file.', thinking: '', toolCalls: c ? [{ id: 'c' + step, name: 'make_reminder', arguments: JSON.stringify(c) }] : [], finishReason: c ? 'tool_calls' : 'stop', stats: {} }; } };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: e => { if (e.type === 'step') steps.push(e); }, dataUrl: null, approve: async q => { asked.push(q); return 'once'; } });
  return { rows, steps, asked, tools, told: rows.filter(r => r.role === 'tool').map(r => r.content) };
}
(async () => {
  const disk = {}, files = { writeBytes: async (p, b) => { disk[p] = String(b); return p; }, fileExists: async p => p in disk, readBytes: async p => Buffer.from(disk[p]) };
  let woke = 0; const ws = { ...files, definitions: () => { woke++; return []; }, execute: async () => { throw new Error('the workspace was not needed'); } };
  for (const folder of [{ files }, { workspace: ws, wsAsleep: true }]) {
    for (const k of Object.keys(disk)) delete disk[k];
    const r = await go('Remind me on 7 January 2099 to call the bank at 9, one hour before.', [{ events: [{ title: 'Call the bank', start: '7 January' }] }, { events: [{ title: 'Call the bank', start: '2099-01-07 09:00' }] }, { events: [{ title: 'Call the bank', start: '2099-01-07 09:00', alarm: 60 }] }], folder);
    assert.match(r.told[0], /Error: event 1: "start" is "7 January"/); assert.match(r.told[1], /alarm at Wed 2099-01-07 08:00: if the event's own time is right, that is "alarm": 60\. Call make_reminder again/);
    assert.match(r.told[2], /Created call-the-bank\.ics \(Calendar file, 1 event\)[\s\S]*alarm Wed 2099-01-07 08:00\. If/); assert.deepEqual(Object.keys(disk), ['call-the-bank.ics']); assert.match(disk['call-the-bank.ics'], /TRIGGER:-PT1H/);
    assert.equal(r.steps.filter(s => s.status === 'done').pop().file, 'call-the-bank.ics'); assert(r.rows.some(x => x.role === 'assistant' && /make_reminder/.test(JSON.stringify(x.data)) && !/VCALENDAR/.test(JSON.stringify(x.data))), 'the model keeps its own short call');
  }
  assert.equal(woke, 0);
  // told wrong, then right under another title: one file, the right one
  for (const k of Object.keys(disk)) delete disk[k];
  const fix = await go('Remind me 30 minutes before the laundry on Saturday at 15.', [{ events: [{ title: 'Laundry soon', start: '2099-01-03 14:30', alarm: 30 }] }, { events: [{ title: 'Laundry', start: '2099-01-03 15:00', alarm: 30 }] }, { events: [{ title: 'Laundry money', start: '2099-01-03 16:00' }] }], { files });
  assert.match(fix.told[0], /is at 15:00, not 14:30/); assert.deepEqual(Object.keys(disk).sort(), ['laundry-money.ics', 'laundry-soon.ics']); assert.match(disk['laundry-soon.ics'], /T150000/);
  for (const k of Object.keys(disk)) delete disk[k];
  const again = await go('Make it 10 minutes instead.', [{ events: [{ title: 'Laundry soon', start: '2099-01-07 15:00', alarm: 10 }] }], { files }, [{ id: -2, role: 'user', content: 'x', data: {} }, { id: -1, role: 'tool', content: 'Created laundry.ics (Calendar file, 1 event).', data: { name: 'make_reminder' } }]);
  assert.match(again.told.pop(), /made earlier in this chat: laundry\.ics\. If the new file takes its place, tell the user to open only laundry-soon\.ics/);
  for (const k of Object.keys(disk)) delete disk[k];
  const kept = await go('Make it 10 minutes instead.', [{ events: [{ title: 'Laundry', start: '2099-01-07 15:00', alarm: 10 }] }], { files }, [{ id: -2, role: 'user', content: 'x', data: {} }, { id: -1, role: 'tool', content: 'Created laundry.ics (Calendar file, 1 event).', data: { name: 'make_reminder' } }]);
  assert.match(kept.told.pop(), /takes the place of the laundry\.ics made earlier in this chat\. If the user had opened that file, the old event stays/);
  // on the computer itself: offered when it is spoken of
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't242-')), comp = said => L('computer').make({ dataDir: path.join(dir, 'data') }).forChat('c', { base: dir, said });
  const names = said => makeTools({ web: false, workspace: comp(said) }).definitions().map(d => d.function.name);
  assert(names('Påminn mig om mötet').includes('make_reminder') && !names('Why is my disk full?').includes('make_reminder') && !names('open the terminal').includes('make_reminder'));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('t242_make_reminder_unit passed');
})().catch(e => { console.error(e); process.exit(1); });
