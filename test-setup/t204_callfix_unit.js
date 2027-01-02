// 2.204: steps that a model wrote almost right, all seen with Gemma 4 12B: pieces of the step in its text, a promise with nothing done,
// a workbook's table in the wrong place, and "corrected" when it is not.   node test-setup/t204_callfix_unit.js
'use strict';
const assert = require('node:assert/strict'), path = require('node:path'), LIB = path.join(__dirname, '..', 'app', 'core', 'lib');
const { mend, onlyPromised, leftUndone, readable, brokenAt } = require(path.join(LIB, 'callfix')), office = require(path.join(LIB, 'office'));
const W = ['path', 'content', 'why'], page = '<!doctype html>\n<p>Hi</p>\n</html>\n', is = (args, want) => assert.deepEqual(mend(args, W).args, want);

is({ content: page + '`,path:' , path: 'a.html' }, { content: page, path: 'a.html' });
is({ content: page + '```,path: "~/x/snake.html",why:' }, { content: page, path: '~/x/snake.html' });
is({ content: page + '```,path: "~/x/snake.html",why: "The game"', path: 'b.html' }, { content: page, path: 'b.html', why: 'The game' });
is({ content: page + '```\n<|tool_call>call:write_file{content:', path: 'a.html' }, { content: page.trimEnd(), path: 'a.html' });
is({ path: '~/snake_game/index.html",why:', content: page }, { path: '~/snake_game/index.html', content: page });
is({ content: page + '```', path: 'a.html' }, { content: page, path: 'a.html' });
// what stays: ordinary files that look a little like it
for (const content of [page, 'const a = {b:"x",path:"y"}', '{"name":"x","path":"y"}', 'say("a",\n  why: "b")', '# Notes\n```js\nx("a")\n```\n', 'path: "a"\ncontent: "b"\n', "print('a', path='b')", 'The mark <tool_call> is Gemma\'s.\n', 'a: "x", why: "because"\nend'])
  assert.equal(mend({ path: 'a.txt', content }, W).cut, 0, content);

// arguments that are no JSON do not go back to the engine
const broken = '{"commands":[{"command":"sketch.create","params":{"name":"base\\", plane: \\"XY\\"}},{command:"},"sketch.rectangle.center';
assert.equal(readable(broken), '{}'); assert.equal(readable('{"a":1}'), '{"a":1}'); assert.equal(readable(''), '{}'); assert.equal(readable('[1]'), '{}'); assert.equal(readable('null'), '{}');
assert.match(brokenAt(broken), /^ \(it breaks after …".*command:/); assert.equal(brokenAt('{}'), '');
const { toModelMessages } = require(path.join(LIB, 'agent')), sent = toModelMessages([{ role: 'user', content: 'box' }, { role: 'assistant', content: '', data: { toolCalls: [{ id: '1', name: 'x', arguments: broken }] } }, { role: 'tool', content: 'Error', data: { toolCallId: '1', name: 'x' } }], () => null);
assert.equal(sent.find(m => m.tool_calls).tool_calls[0].function.arguments, '{}');

for (const t of ['I will fix that now.', 'You are right, the date is wrong.\n\nI will fix that now...', "I'll create the page now:", 'Sorry. Let me rewrite the file.', 'Jag ska rätta det nu.', "I'm now updating the workbook."]) assert.ok(onlyPromised(t), t);
for (const t of ['The page is ready.', 'I will fix that when you tell me the date.', "Let me know if you want changes.", 'I will remember that.', 'Do you want me to go on? I will fix it then.\n\nWhich file is it?', 'I created the page. If you want, I can add a map.', 'From now on I will write in Swedish.', "I'm happy to help.", 'Open it, and I will be here.', 'Here is how:\n```\nlet me fix\n```', '', 'I will not change your files.'])
  assert.ok(!onlyPromised(t), t);
const rows = content => [{ role: 'user' }, { role: 'tool', content, data: { name: 'create_document' } }], bad = 'Created a.xlsx.\nCheck the total: B9 says 87.5, but the numbers above it add up to 97.5 (=SUM(B2:B8)). If it is meant…';
assert.match(leftUndone('I have recreated hours.xlsx with the correct sums.', rows(bad)), /has not been made again.*97\.5/);
assert.equal(leftUndone('I have recreated hours.xlsx with the correct sums.', [...rows(bad), ...rows('Created a.xlsx.').slice(1)]), ''); // not a word about the wrong total is sent back too; an answer that gives the right sum has seen it
assert.match(leftUndone('The file is ready.', rows(bad)), /a total that is wrong, and your answer does not say so.*97\.5/); assert.equal(leftUndone('The total says 87.5, though the rows give 97.5.', rows(bad)), ''); assert.match(leftUndone('Raderna ger 97,5 timmar.', rows(bad)), /your answer does not say so/);
for (const t of ['It says 22,200, but it is 22,199 in all.', 'Där står 22 200, men summan är 22 199 kr.']) assert.equal(leftUndone(t, rows('Check the total: B8 says 22200, but the numbers above it add up to 22199 (=SUM(B3:B7)).')), '', t);

for (const t of ["I've created a reminder for you on 13 January.", 'I have noted that you prefer short answers.', 'Jag har lagt in en påminnelse i kalendern.', "I've sent the email to Eva.", 'I have deleted the three files.']) {
  assert.match(leftUndone(t, [{ role: 'user' }]), /no tool was used in this chat/, t); assert.equal(leftUndone(t, [{ role: 'tool', data: { name: 'run_command' } }, { role: 'user' }]), '', t); }
for (const t of ["I've created a table of the costs.", 'I have made a letter that you can send as an email.', "Here is the text. I've added a line about the calendar year.", 'I have not set a reminder: I cannot do that here.', 'Have you sent the email?']) assert.equal(leftUndone(t, [{ role: 'user' }]), '', t);
const export1 = [{ role: 'user', content: 'cut it' }, { role: 'tool', content: 'Saved /p/part.step', data: { ok: true, name: 'cad', args: { path: '/p/part.step' } } }];
assert.match(leftUndone('The cut is done. I have saved it as `part-cut.step` and **part-cut.stl**.', export1), /part-cut\.step and part-cut\.stl were saved, but no step/); assert.match(leftUndone('Saved files:\n\n- part.step\n- part-cut.stl', export1), /that part-cut\.stl was saved/);
assert.match(leftUndone('The file `photos_archive.zip` is also in the Workspace folder.', export1), /photos_archive\.zip was saved, but no step/);
assert.match(leftUndone('I created two versions in /w/:\n\n1. **`part.step`** (small)\n2. **`photos_archive.zip`** (better for mailing, as most people can open it easily)', export1), /photos_archive\.zip was saved/);
for (const t of ['I created part.step. Other names:\n- final.stl could be better', 'I made a plan of what could be saved:\n- you can make x.zip', 'I have saved it as part.step in /p/part.step.', 'part.step is in the folder.', 'Is x.zip in the folder?', 'I can save it as part-cut.step if you want.', 'It is not saved as part-cut.stl.', 'Rename it to final.step before you print it.', 'Saved as part.step.\n\nNext steps:\n- open other.stl', '```\nsaved x.png\n```']) assert.equal(leftUndone(t, export1), '', t);
const sheet = a => { const r = office.build({ path: 'a.xlsx', ...a }); assert.ok(!r.error, r.error); const z = require(path.join(LIB, 'docs')).unzip(r.buffer); return { r, xml: z.text('xl/worksheets/sheet1.xml'), book: z.text('xl/workbook.xml') }; };
let s = sheet({ markdown: '# Hours\n\nIntro.\n\n| Name | Hours | Pay |\n|---|--:|--:|\n| **Eva** | 7.5 | 1,250.00 |\n| Bo | 8 | 310,50 |\n| Total | 15.5 | 1560.50 |' });
assert.match(s.book, /name="Hours"/); assert.match(s.xml, /<v>7\.5<\/v>.*<v>1250<\/v>.*<v>310\.5<\/v>.*<f>SUM\(B2:B3\)<\/f>.*<f>SUM\(C2:C3\)<\/f>/); assert.ok(!/\*\*/.test(s.xml)); assert.ok(!/Only the sheets/.test(s.r.note));
s = sheet({ markdown: 'Name,Hours,Note\nEva,7.5,"late, again"\nBo,8,' }); assert.match(s.xml, /<v>7\.5<\/v>/); assert.match(s.xml, /late, again/);
s = sheet({ markdown: 'Name,Hours,Rate,Pay\nEva,7.5,"", "=B2*2"\nTotal,,"", "=SUM(D2:D2)"' }); assert.match(s.xml, /<f>SUM\(D2:D2\)<\/f>/); assert.ok(!/quot;/.test(s.xml));
s = sheet({ content: 'a;b\n1;2,5' }); assert.match(s.xml, /<v>2\.5<\/v>/);
assert.match(office.build({ path: 'a.xlsx', markdown: 'Just words, really.' }).error, /give "sheets"/);
s = sheet({ markdown: '## Sheet: Hours\nName,Hours\nEva,7.5\nBo,8\n\n## Pay\nName,Pay\nEva,100' }); assert.match(s.book, /name="Hours".*name="Pay"/); assert.match(s.xml, /<v>7\.5<\/v>/);
// a budget: the costs' total is right although the income stands over them; a wrong one is still told
s = sheet({ rows: [['What', 'Amount'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Total costs', 16300]] }); assert.match(s.xml, /<f>SUM\(B3:B4\)<\/f>/); assert.ok(!/Check the total/.test(JSON.stringify(s.r)));
s = sheet({ rows: [['What', 'Amount'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Total costs', 16200]] }); assert.match(JSON.stringify(s.r), /B5 says 16200/);
// cells in another shape are read, and never left empty; a table with headings goes before bare rows
s = sheet({ sheets: [{ name: 'B', rows: [[{ content: 'What' }, { text: 'Amount' }], [{ content: 'Rent' }, 5], [{ content: 'Food' }, { value: 7, format: 'money' }]] }] }); assert.match(s.xml, /Rent/); assert.match(s.xml, /What/); assert.match(s.xml, /<v>7<\/v>/);
assert.match(office.build({ path: 'a.xlsx', rows: [['a', 'b'], [{ x: 1, y: 2 }, 3]] }).error, /cell A2 could not be read/);
s = sheet({ sheets: [{ name: 'S', rows: [{ Name: 'Eva', Hours: 7.5 }, { Name: 'Bo', Hours: 8 }] }] }); assert.match(s.xml, /Hours/); assert.match(s.xml, /<v>7\.5<\/v>/);
const months = '| Month | Sum |\n|---|--:|\n| January | 2568.25 |\n| February | 100 |';
for (const sheets of [[], [{ name: 'S', rows: [] }], [{ name: 'S', rows: [[2026, 1, 2568.25], [2026, 2, 100]] }]]) { s = sheet({ sheets, markdown: months }); assert.match(s.xml, /January/); }
s = sheet({ sheets: [{ name: 'S', rows: [['M', 'Sum'], ['Jan', 1]] }], markdown: months }); assert.match(s.xml, /Jan</);
for (const rows of [[[null, null], [null]], [[{ name: null, hours: null }]], [['', { value: null }]]]) assert.match(office.build({ path: 'a.xlsx', rows }).error, /no cell|could not be read/);
// calendar files
const ics = require(path.join(LIB, 'ics')), cal = 'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nDTSTART:20270114T093000\nSUMMARY:Dentist\nBEGIN:VALARM\nTRIGGER:-PT1D\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR\n';
let c = ics.mend(cal, new Date('2027-01-01T10:00:00Z')); assert.match(c.text, /BEGIN:VEVENT\nUID:[\w-]+@oakbloom\nDTSTAMP:20270101T100000Z\nDTSTART/); assert.match(c.text, /^TRIGGER:-P1D$/m); assert.equal(c.said.filter(x => !/no time zone/.test(x)).length, 2);
{ // 2.215: the model is told when each event starts and rings on the user's own clock, and when its day has passed
  const zone = process.env.TZ; process.env.TZ = 'Europe/Stockholm';
  const E = (d, s = 'Dentist', x = '') => `BEGIN:VEVENT\nSUMMARY:${s}\nDTSTART${d}\n${x}END:VEVENT\n`, C = (...e) => `BEGIN:VCALENDAR\nVERSION:2.0\n${e.join('')}END:VCALENDAR\n`, now = new Date(2026, 11, 30, 22), P = (...e) => ics.times(C(...e), now), A = t => `BEGIN:VALARM\nACTION:DISPLAY\n${t}\nEND:VALARM\n`;
  assert.equal(P(E(':20270107T080000Z', 'Call the bank', A('TRIGGER:-PT1H') + A('TRIGGER:PT0S'))), 'Once the user opens the file, their calendar has: "Call the bank" Thu 2027-01-07 09:00, alarm Thu 2027-01-07 08:00 and Thu 2027-01-07 09:00. If a day or time is not what the user asked for, write the file again.');
  for (const d of [';TZID=Europe/Stockholm:20270114T093000', ':20270114T093000', ':20270114T083000Z', ';TZID=America/New_York:20270114T033000']) assert.match(P(E(d, 'Dentist', A('TRIGGER:-P1D'))), /"Dentist" Thu 2027-01-14 09:30, alarm Wed 2027-01-13 09:30\. If/, d);
  assert.match(P(E(':20270701T100000Z')), /Thu 2027-07-01 12:00\./); assert.match(P(E(';VALUE=DATE:20270102')), /Sat 2027-01-02 \(all day\)\. If/);
  assert.match(P(E(';TZID=Europe/Stockholm:20260730T090000')), /"Dentist" Thu 2026-07-30 09:00\. "Dentist" is on a day that has passed: today is 2026-12-30\. Unless the user meant a past day, write/);
  for (const d of [':20261231T080000Z', ';VALUE=DATE:20261230', ':20261230T090000']) assert(!/passed/.test(P(E(d))), d);
  assert(!/passed/.test(P(E(';VALUE=DATE:19800501', 'Birthday', 'RRULE:FREQ=YEARLY\n')))); assert.equal(ics.times('text', now), ''); assert.equal(P(), '');
  assert.match(P(...'abcdef'.split('').map(s => E(':20260101T090000', s))), /; and 1 more\. "a", "b", "c" and 3 more are on a day/);
  // an alarm after its event goes into it
  const out = C(E(':20270114T093000') + A('TRIGGER:-P1D')), m = ics.mend(out, now); assert.match(m.text, /DTSTART;TZID=[^:]+:20270114T093000\nBEGIN:VALARM\nACTION:DISPLAY\nTRIGGER:-P1D\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR/); assert.match(m.said.join(), /alarm stood outside its event/);
  const two = ics.mend(C(E(':20270114T093000', 'a') + A('TRIGGER:-P1D') + E(':20270115T093000', 'b')).replace(/\n/g, '\r\n'), now).text; assert(two.indexOf('END:VALARM') < two.indexOf('END:VEVENT') && !/END:VEVENT\r\nBEGIN:VALARM/.test(two)); const fine = C(E(':20270114T093000', 'a', A('TRIGGER:-P1D'))); assert(!/outside/.test(ics.mend(fine, now).said.join()));
  // the alarm that was asked for in plain words
  for (const [w, m] of [['Påminn mig om tandläkaren den 14 januari kl 9.30, en dag innan.', 1440], ['Remind me to call the bank on 7 January at 10, one hour before.', 60], ['Remind me tomorrow at 9 to call the dentist.', 0], ['Hej, kan du påminna mig? påminn mig 30 minuter innan', 30],
    ['Remind me at 9, half an hour before', 30], ['Påminn mig den 3 mars kl 8', 0], ['Påminn mig dagen innan mötet', 1440], ['Remind me 2 days before and 1 hour before', null], ['Remind me the evening before', null], ['Make a calendar file: dinner next Friday at 7', null], ['Remind me tomorrow', null], ['Meeting 10-11, set an alarm 15 min before', 15]]) assert.strictEqual(ics.ahead(w), m, w);
  const W = (words, ...a) => ics.times(C(E(':20270114T093000', 'Dentist', a.map(x => A('TRIGGER:' + x)).join(''))), now, words);
  assert.match(W('Remind me of it a day before', '-P1DT1H30M'), /alarm Wed 2027-01-13 08:00\. The user asked for the alarm at Wed 2027-01-13 09:30: if the event's own time is right, that is TRIGGER:-P1D in the event\. Put it right\. If/);
  assert.match(W('Remind me on 14 January at 9:30', '-PT15M'), /asked for the alarm at Thu 2027-01-14 09:30: if the event's own time is right, that is TRIGGER:PT0S/); assert.match(W('Remind me on 14 January at 9:30'), /TRIGGER:PT0S/);
  assert(!/asked for the alarm/.test(W('Remind me an hour before', '-PT1H', '-PT5M') + W('Add it to a calendar file', '-PT5M') + W('Remind me an hour before', '-PT60M')));
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
assert.deepEqual(ics.mend(c.text), { text: c.text, said: [] }); assert.equal(ics.mend('TRIGGER:-PT1D').text, 'TRIGGER:-PT1D'); assert.deepEqual(ics.mend(c.text.replace('-P1D', '-PT15M')).said, []);
assert.match(ics.instead('Make a calendar file for my dentist appointment', 'a.pdf'), /make_reminder/); for (const [t, f] of [['Make a calendar file', 'a.ics'], ['Make a PDF of my calendar events', 'a.pdf'], ['Write a report about calendars', 'a.docx']]) assert.equal(ics.instead(t, f), '');
// the nearest sum is told, not the one with the income; a total that leaves a column out
const costs = [['What', 'Amount'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Total expenses', 19000]];
s = sheet({ rows: costs }); assert.match(s.r.note, /B7 said 19000 and is now =SUM\(B3:B6\), 18999/);   // 2.224: a hair beside its sum: put right
s = sheet({ rows: [...costs.slice(0, -1), ['Total expenses', 20000]] }); assert.match(s.r.note, /B7 says 20000, but the numbers above it add up to 18999 \(=SUM\(B3:B6\)\)/);
s = sheet({ rows: [['Name', 'Hours', 'Pay'], ['Eva', 7, 100], ['Bo', 8, '=B3*10'], ['Total', 15, null]] }); assert.match(s.r.note, /Nothing stands in C4/);
// a total for the hours is missed when the pay is worked out from them; a cell in square brackets is that cell
s = sheet({ rows: [['Name', 'Hours', 'Kr', 'Pay'], ['Ada', 32, 210, '=[B2]*C2'], ['Bo', 17.5, 185, '=B3*$C3'], ['Total', null, null, '=SUM(D2:D3)']] }); assert.match(s.r.note, /Nothing stands in B4,/); assert.match(s.xml, /<f>B2\*C2<\/f><v>6720</);
for (const args of [{ markdown: 'Name,Hours,Rate,Pay\nAda,32,210,=[B2]*C2\nBo,17.5,185,=[B3]*C3\nTotal,=[SUM(B2:B3)],,=SUM(D2:D3)' }, { rows: [['Name', 'Hours', 'Rate', 'Pay'], ['Ada', 32, 210, { formula: '[B2]*C2' }], ['Bo', 17.5, 185, '=B3*C3'], ['Total', '=[SUM(B2:B3)]', null, '=SUM(D2:D3)']] }]) { s = sheet(args); assert.match(s.xml, /<f>SUM\(B2:B3\)<\/f><v>49\.5</); assert.match(s.xml, /<f>B2\*C2<\/f><v>6720</); }
// a formula that would make Excel call the file damaged is not written; quotes, lists and tables that are right are
for (const f of ["=B2-B8']]}],title:", '=SUM(B2:B3', '=IF(B2>1,"a)']) assert.match(office.build({ path: 'a.xlsx', rows: [['a', 'b'], ['x', 1], ['y', f]] }).error, /the formula in B3 cannot be read/, f);
// 2.205: a number written as a note, "= 3,200" (seen), is text; a real formula stays one.
assert.deepStrictEqual(office.sheetsOf({ sheets: [{ name: 's', rows: [['a'], ['= 3,200'], ['=3,5'], ['=12 500 kr'], ['=1.5'], ['=10%'], ['=A1, 3'], ['=IF(A1>1,2,3)'], ['=SUM(A1:A2)']] }] })[0].rows.map(r => r[0]), ['a', '3,200', '3,5', '12 500 kr', '=1.5', '=10%', '=A1, 3', '=IF(A1>1,2,3)', '=SUM(A1:A2)']);
for (const f of ["='My sheet'!B2", '=IF(B2>1,"it\'s (ok",{1,2})', '=SUM(Table1[Pay])', '=[book.xlsx]Sheet1!B2']) assert.ok(!office.build({ path: 'a.xlsx', rows: [['a', 'b'], ['x', 1], ['y', f]] }).error, f);
// typed over the costs, with the income above: the costs are named, also when it is further off
s = sheet({ rows: [['What', 'Amount'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 3599], ['Total expenses', 20199]] }); assert.match(s.r.note, /=SUM\(B3:B6\)/);
// formulas in "markdown", and nothing in the same cells of "sheets"; a row for what is left with no number is said
{ const rows = [['What', 'Amount'], ['Income', 32000], ['Rent', 11500], ['Food', 4800], ['Total costs', null], ['Remaining', null]], md = 'What,Amount\nIncome,32000\nRent,11500\nFood,4800\nTotal costs,=SUM(B3:B4)\nRemaining,=B2-B5';
  s = sheet({ markdown: md, sheets: [{ name: 'Budget', rows }] }); assert.match(s.xml, /<f>SUM\(B3:B4\)<\/f><v>16300</); assert.match(s.xml, /<f>B2-B5<\/f><v>15700</); assert.ok(!/No number/.test(s.r.note)); assert.match(s.book, /name="Budget"/);
  s = sheet({ rows }); assert.match(s.r.note, /No number stands beside Total costs \(row 5\), Remaining \(row 6\)/); }
// a sum under the wrong column goes to its own; not where the column beside it is a place for totals
s = sheet({ rows: [['Name', 'Hours', 'Rate', 'Pay'], ['Ada', 32, 210, '=B2*C2'], ['Bo', 17.5, 185, '=B3*C3'], ['Total', null, '=SUM(B2:B3)', '=SUM(D2:D3)']] }); assert.match(s.r.note, /C4 added up column B, so it now stands in B4/); assert.match(s.xml, /r="B4"[^>]*><f>SUM\(B2:B3\)<\/f><v>49\.5</); assert.ok(!/r="C4"[^>]*><f>/.test(s.xml) && !/Nothing stands/.test(s.r.note));
s = sheet({ rows: [['Item', 'Amount', 'Sum'], ['a', 3, null], ['b', 4, null], ['Total', null, '=SUM(B2:B3)']] }); assert.ok(!/was moved/.test(s.r.note)); assert.match(s.xml, /r="C4"[^>]*><f>SUM/);
for (const rows of [[['Name', 'Hours', 'Rate', 'Pay'], ['Eva', 7, 100, 700], ['Bo', 8, 90, 720], ['Total', 15, null, 1420]], [['Namn', 'Antal', 'Kr', 'Summa'], ['a', 7, 100, '=B2*C2'], ['b', 8, 90, '=B3*C3'], ['Total', 15, null, '=SUM(D2:D3)']]]) assert.ok(!/Nothing stands/.test(sheet({ rows }).r.note));
s = sheet({ rows: [['Name', 'Hours', 'Note'], ['Eva', 7, 'x'], ['Bo', 8, 'y'], ['Total', 15, null]] }); assert.ok(!/Nothing stands/.test(s.r.note));
// renamed and put back by itself, then told as renamed
{ const { leftUndone: L } = require(path.join(LIB, 'callfix')), t = (content, command) => ({ role: 'tool', content, data: { name: 'run_command', args: { command } } }), u = { role: 'user', content: 'Rename the photos' };
  const did = t('[Undo\nTheir names now: DSC_1.png -> 2026-07-14_DSC_1.png. Tell the user these, not what the command was meant to give.]', 'mv'), back = t('Exit code: 0\nPut back: 4. Left: 0.', 'bash /u/undo-20261229000001-abcd.sh'), says = 'I have renamed the photos: DSC_1.png is 2026-07-14_DSC_1.png.';
  assert.match(L(says, [u, did, back]), /have their old names now/); for (const r of [[u, did], [u, did, back, did], [u, did, u, back]]) assert.equal(L(says, r), ''); assert.equal(L('I renamed them, but the names were wrong, so I put them back.', [u, did, back]), ''); }
// the table in "markdown", and rows of nothing in "sheets": the table counts; nothing anywhere is refused
{ const none = [{ name: 'Hours', rows: Array.from({ length: 30 }, () => Array.from({ length: 4 }, () => ({ name: null, value: null }))) }];
  s = sheet({ markdown: '## Sheet: Hours\nName,Hours,Rate,Pay\nAda,32,210,"=B2*C2"\nTotal,,,"=SUM(D2:D2)"', sheets: none }); assert.match(s.xml, /<f>B2\*C2<\/f>/); assert.match(s.xml, /<f>SUM\(D2:D2\)<\/f>/);
  const r = office.build({ path: 'a.xlsx', sheets: none }); assert.ok(r.error, JSON.stringify(r).slice(0, 200)); }
// names that no renamed file has
{ const { leftUndone: L } = require(path.join(LIB, 'callfix')), rows = (note, args = {}) => [{ role: 'user', content: 'Rename the photos, like 2026-05-02_IMG_0412.png' }, { role: 'tool', content: `Exit code: 0\n[Undo for the file\n${note}\n]`, data: { name: 'run_command', args } }], n = 'Their names now: DSC_9001.png -> _DSC_9001.png; IMG_1.png -> _IMG_1.png. Tell the user these, not what the command was meant to give.';
  assert.match(L('Done. DSC_9001.png is 2026-07-14_DSC_9001.png now.', rows(n)), /no file has that name\. .*DSC_9001\.png -> _DSC_9001\.png/);
  for (const t of ['Done: `_DSC_9001.png` and `_IMG_1.png`.', 'They look like 2026-05-02_IMG_0412.png.', 'The names are YYYY-MM-DD_name.png.', 'I could name it other.png instead.', 'All 2 photos are renamed.']) assert.equal(L(t, rows(n)), '', t);
  assert.equal(L('It is x.png.', rows(n.replace('now:', 'now (8 of 20):'))), ''); assert.equal(L('It is x.png.', [...rows(n), { role: 'user', content: 'thanks' }]), ''); }
// the workspace's own path, given as a relative one
const { ownPath } = require(path.join(LIB, 'projectdirs')), root = '/home/a/Documents/Oakbloom/Workspace';
for (const [a, b] of [['Documents/Oakbloom/Workspace/x.xlsx', 'x.xlsx'], ['~/Documents/Oakbloom/Workspace/s/x.md', 's/x.md'], ['/home/a/Documents/Oakbloom/Workspace/x', 'x'], ['Oakbloom/Workspace/x', 'x'], ['Workspace/x', 'Workspace/x'], ['Documents/x', 'Documents/x'], ['x.md', 'x.md']]) assert.equal(ownPath(a, root), b, a);
assert.equal(ownPath('Documents/Oakbloom/Workspace/x', 'C:\\Users\\a\\Documents\\Oakbloom\\Workspace'), 'x');
// amounts with a decimal comma among those with a point
const { note } = require(path.join(LIB, 'mixednumbers'));
assert.match(note('sales.csv', 'Month,Amount\nJan,1250.00\nMar,"310,50"\n'), /1 in the column "Amount", such as 310,50 in line 3, which is 310\.50/);
for (const t of ['Month,Amount\nJan,1250.00\nMar,310.50\n', 'Month;Amount\nJan;1250,00\nMar;310,50\n', 'Month,Amount\nJan,1250.00\nMar,"1,250"\n']) assert.equal(note('a.csv', t), '');
// 2.208: one amount missing among many is told; the tables a command names are looked at too, once
{ const rows = Array.from({ length: 12 }, (_, i) => `r${i},${i === 4 ? '' : i === 6 ? '"310,50"' : `${100 + i}.25`}`), text = `day,amount\n${rows.join('\n')}\n`;
  assert.match(note('s.csv', text), /310,50 in line 8, which is 310\.50.*left out\. In s\.csv no amount is given in line 6 of the column "amount": tell the user\.\)$/);
  assert.match(note('s.csv', text.replace('"310,50"', '310.50')), /^\(In s\.csv no amount is given in line 6/);
  const fs = require('node:fs'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'oak-csv-')), { inCommand } = require(path.join(LIB, 'mixednumbers')), told = new Set();
  fs.writeFileSync(path.join(dir, 's.csv'), text); fs.writeFileSync(path.join(dir, 'my sales.csv'), text);
  assert.match(inCommand("awk -F, '{s[$1]+=$2} END {for (m in s) print m, s[m]}' s.csv | sort", dir, told), /310\.50.*not by cutting at the commas\.\]$/);
  assert.equal(inCommand('head -20 s.csv', dir, told), ''); assert.match(inCommand('head "my sales.csv"', dir, told), /In my sales\.csv/);
  assert.equal(inCommand('cat none.csv; ls *.csv', dir, told), ''); fs.rmSync(dir, { recursive: true }); }
// 2.208: the question in a message so long that its text goes on the side
{ const { split } = require(path.join(LIB, 'longask')), body = (`${'Text of the book. '.repeat(40)}\n\n`).repeat(30), ask = t => split(t).ask;
  assert.equal(ask(`${body}Who keeps the lamp?`), 'Who keeps the lamp?'); assert.equal(ask(`${body}Give me five points.`), 'Give me five points.');
  assert.equal(ask(`Sum this up:\n\n${body}The end.`), 'Sum this up:'); assert.equal(ask(`Read this.\n\n${body}Who keeps the lamp?`), 'Read this.\n\nWho keeps the lamp?');
  assert.equal(ask(`${'word '.repeat(9000)}end. Who keeps it?`), 'Who keeps it?'); assert.equal(ask('x'.repeat(50000)), ''); assert(split(`${body}Who keeps the lamp?`).rest.endsWith('Who keeps the lamp?')); }
// 2.209: an outer size written as measured that nothing measured
{ const rows = (...c) => [{ role: 'user', content: 'Make the plates 5 mm thick' }, ...c.map(content => ({ role: 'tool', content, data: { name: 'x', ok: true } }))], left = require(path.join(LIB, 'callfix')).leftUndone;
  const box = '{"bodies":[{"bbox":{"min":[0.0,-15.0,0],"max":[40.0,15.0,40.0]}}]}', bad = '| Bounding box | expected 40 × 30 × 35 mm | measured 40 × 30 × 35 mm ✓ |';
  assert(/outer size 40 × 30 × 35, .* gave 40 x 30 x 40/.test(left(bad, rows(box))), left(bad, rows(box)));
  assert(/gave 60 x 40 x 35/.test(left('Overall size: 60 x 40 x 30 mm.', rows('Drew a.stl (828 triangles; size 60.0 x 40.0 x 35.0; from 0, 0, 0)'))));
  for (const [t, r] of [['| Bounding box | 40 × 30 × 40 mm ✓ |', rows(box)], ['The bounding box is 40 x 40 x 30 mm', rows(box)], [bad, rows('no sizes')], ['Each plate is 40 x 30 x 5 mm.', rows(box)], ['Bounding box: 4 x 3 x 4 cm', rows(box)], ['The bounding box went from 40 x 30 x 36 to 40 x 30 x 40 mm', rows('{"min":[0,0,0],"max":[40,30,36]}', box)], ['Yttermått: 40,0 x 30,0 x 40,0 mm', rows(box)]]) assert.equal(left(t, r), '', t); }
// 2.209: a time zone written out wrongly
{ const f = (to, zone = 'Europe/Stockholm', more = '') => `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VTIMEZONE\nTZID:${zone}\nBEGIN:STANDARD\nDTSTART:19701025T030000\nTZOFFSETFROM:+0300\nTZOFFSETTO:${to[0]}\nTZNAME:X\nEND:STANDARD\nBEGIN:DAYLIGHT\nDTSTART:19700329T020000\nTZOFFSETFROM:+0200\nTZOFFSETTO:${to[1]}\nEND:DAYLIGHT\nEND:VTIMEZONE\nBEGIN:VEVENT\nUID:a\nDTSTAMP:20270101T000000Z\nDTSTART;TZID=${zone}:20270114T093000\nDTEND;TZID=${zone}:20270714T101500\n${more}SUMMARY:Dentist\nEND:VEVENT\nEND:VCALENDAR\n`;
  let m = ics.mend(f(['+0200', '+0300'])); assert(/^DTSTART:20270114T083000Z$/m.test(m.text) && /^DTEND:20270714T081500Z$/m.test(m.text) && !/VTIMEZONE|TZID/.test(m.text) && m.said.length === 1, m.text);
  const good = f(['+0100', '+0200']); assert.equal(ics.mend(good).text, good, 'a right one stays'); const own = f(['+0200', '+0300'], 'My zone'); assert.equal(ics.mend(own).text, own, 'a zone nobody knows stays');
  m = ics.mend(f(['+0200', '+0300'], undefined, 'RRULE:FREQ=WEEKLY\n')); assert(/DTSTART;TZID=Europe\/Stockholm:20270114T093000/.test(m.text) && /TZOFFSETTO:\+0100/.test(m.text) && !/TZOFFSETTO:\+0300/.test(m.text) && m.text.match(/BEGIN:VTIMEZONE/g).length === 1, 'every week at 9:30, also in summer time');
  // named, but not in the file
  const g = (zone, more = '') => f(['+0100', '+0200'], zone, more).replace(/BEGIN:VTIMEZONE[^]*END:VTIMEZONE\n/, '');
  m = ics.mend(g()); assert(/^DTSTART:20270114T083000Z$/m.test(m.text) && /^DTEND:20270714T081500Z$/m.test(m.text) && m.said.length === 1 && /not in the file/.test(m.said[0]), m.text);
  m = ics.mend(g(undefined, 'RRULE:FREQ=WEEKLY\n')); assert(/END:VTIMEZONE\nBEGIN:VEVENT/.test(m.text) && /DTSTART;TZID=Europe\/Stockholm:/.test(m.text), 'a repeated event keeps its zone, and the zone comes in');
  for (const t of [g('My own zone'), f(['+0100', '+0200'])]) { m = ics.mend(t); assert.equal(m.text, t); assert.equal(m.said.length, 0); } }
// 2.209: loan formulas, against the examples in Excel's own help; and the end of a long table is told
{ const { calculator } = require(path.join(LIB, 'formulas')), v = f => calculator([{ name: 'a', rows: [[{ formula: f }]] }], () => null)(0, 0, 0), is = (f, x) => assert(Math.abs(v(f) - x) < 0.005, `${f} = ${v(f)}`);
  is('PMT(0.08/12,10,10000)', -1037.03); is('PMT(0.06/12,18*12,0,50000)', -129.08); is('IPMT(0.1/12,1,36,8000)', -66.67); is('IPMT(0.1,3,3,8000)', -292.45); is('PPMT(0.1/12,1,24,2000)', -75.62); is('PPMT(0.08,10,10,200000)', -27598.05);
  is('FV(0.06/12,10,-200,-500,1)', 2581.40); is('PV(0.08/12,12*20,500)', -59777.15); is('NPER(0.12/12,-100,-1000,10000,1)', 59.67); assert.equal(v('PMT(0.01,10)'), null); assert.equal(v('IPMT(0.1,9,3,8000)'), null);
  const r = [['Month', 'Payment', 'Interest', 'Principal', 'Left']]; for (let i = 2; i <= 61; i++) r.push([i - 1, '=ROUND(PMT(Terms!$B$2/12,Terms!$B$3,-Terms!$B$1),2)', i === 2 ? '=Terms!$B$1*Terms!$B$2/12' : `=E${i - 1}*Terms!$B$2/12`, `=B${i}-C${i}`, `=Terms!$B$1-D${i}`]);
  const n = office.build({ path: 'a.xlsx', sheets: [{ name: 'Terms', rows: [['Loan', 285000], ['Rate', '4.35%'], ['Months', 60]] }, { name: 'Plan', rows: r }] }).note; assert(/Plan!E61 = 2[78]\d{4}/.test(n) && /Plan!B2 = 5293\.84/.test(n), 'a debt that does not end at 0 is there to be seen: ' + n); }
// 2.209: a promise to remind, and a reminder saved as a fact
{ const { leftUndone: left, notAFact } = require(path.join(LIB, 'callfix')), q = 'Remind me tomorrow at 9 to call the dentist.', rows = (c, p) => [{ role: 'user', content: c }, { role: 'tool', content: 'ok', data: { name: 'write_file', ok: true, args: { path: p } } }];
  for (const t of ["I've put it in a note. If you write to me tomorrow morning, I'll remind you right away.", 'Your reminder for tomorrow has been saved.', 'Skriv till mig imorgon så kommer jag att påminna dig: jag påminner dig då.']) { assert(/call make_reminder/.test(left(t, rows(q, 'reminders.md'))), t); assert.equal(left(t, rows(q, 'dentist.ics')), '', t); }
  for (const t of ["I'm sorry — I can't actually do that. Oakbloom AI doesn't have a scheduler or alarm feature, so I can't ping you tomorrow at 9.", 'Tyvärr, det kan jag inte göra här.']) { assert(/call make_reminder/.test(left(t, [{ role: 'user', content: q }])), t); assert.equal(left(t, rows(q, 'dentist.ics')), ''); }
  assert.equal(left('At 9 in the morning or in the evening?', [{ role: 'user', content: q }]), ''); assert.equal(left("I can't recall.", [{ role: 'user', content: 'Remind me what a triangle is.' }]), '');
  assert.equal(left("I'll remind you of the rule: a triangle has three sides.", rows('Remind me what a triangle is.', 'x.md')), '');
  assert(notAFact(q) && notAFact('Påminn mig på fredag att ringa Eva') && !notAFact('Remember that I am a welder.') && !notAFact('Remind me at 9, and remember that my dentist is Eva.') && !notAFact('Remind me what a triangle is.')); }
{ const { onlyThisAnswer: o } = require(path.join(LIB, 'callfix')), f = 'Asks for explanations in English and prefers concise word-count-targeted answers (e.g., ~250 words)';
  assert(o(f, 'Explain in about 250 words how a heat pump works.')); for (const q of ['I prefer short answers.', 'Answer in 100 words from now on.', 'Kom ihåg att jag vill ha korta svar', 'Jag vill ha korta svar']) assert.equal(o(f, q), '', q);
  for (const x of ['The user is a welder and lives in Borås.', 'Likes sailing.', 'Wants to learn Spanish.']) assert.equal(o(x, 'I am a welder.'), '', x); }
// 2.209: a reminder: the calendar file is offered, once
{ const left = require(path.join(LIB, 'callfix')).leftUndone, u = c => ({ role: 'user', content: c }), step = path => ({ role: 'tool', content: 'ok', data: { name: 'write_file', ok: true, args: { path } } }), no = "I can't actually set reminders on your computer.";
  assert(/call make_reminder/.test(left(no, [u('Remind me tomorrow at 9 to call the dentist.'), step('set_reminder.js')]))); assert(/make_reminder/.test(left('Jag kan tyvärr inte påminna dig.', [u('Påminn mig imorgon kl 9')])));
  assert.equal(left(no, [u('Remind me tomorrow at 9 to call the dentist.'), step('dentist.ics')]), ''); assert.equal(left(no, [u('Can you set reminders?')]), ''); assert.equal(left('Your calendar file is ready.', [u('Remind me at 9'), step('dentist.ics')]), ''); }
// 2.209: a list of facts has no sum in it; a table's own total row still is checked
{ const note = (last, first = ['Income', 32000], mid = [['Rent', -11500], ['Food', -4800]]) => office.build({ path: 'a.xlsx', sheets: [{ rows: [['What', 'Amount'], first, ...mid, last] }] }).note, bad = /Check what is left: B5 \(=SUM\(B3:B4\)\) adds up the costs but leaves out B2/;
  assert.match(note(['Remaining', '=SUM(B3:B4)']), bad); assert.match(note(['Kvar', '=SUM($B$3:$B$4)'], ['Lön', 32000]), /leaves out B2/); assert.match(note(['Left', '=SUM(B3:B4)'], undefined, [['Rent', 11500], ['Food', 4800]]), bad);
  for (const [last, first] of [[['Remaining', '=SUM(B2:B4)']], [['Remaining', '=B2+SUM(B3:B4)']], [['Total costs', '=SUM(B3:B4)']], [['Balance', '=SUM(B3:B4)'], ['Opening', 500]], [['Remaining', '=SUM(B3:B4)'], ['Income tax', 900]]]) assert.doesNotMatch(note(last, first), /what is left/, String(last)); }
{ const note = rows => office.build({ path: 'a.xlsx', sheets: [{ rows }] }).note, wrong = /Check the total/;
  assert(!wrong.test(note([['Item', 'Value'], ['Loan amount (kr)', 285000], ['Interest rate (year)', '4.35%'], ['Term (months)', 60], ['Monthly payment (kr)', 5293.84], ['Total interest paid (kr)', 32630.61], ['Total repaid (kr)', 317630.61]])));
  assert(!wrong.test(note([['Loan amount', 285000], ['Interest rate (annual)', 0.0435], ['Term (years)', 5], ['Number of payments', 60], ['Monthly payment', 5293.84], ['Total interest', 32630.67], ['Total payments', 317630.67]])));
  assert(!wrong.test(note([['Summary', ''], ['Loan amount', 285000], ['Monthly payment', 5293.84], ['Total payments', 317630.67]])));
  assert(/B5 says 16000/.test(note([['Item', 'Amount'], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Total', 16000]])), 'a wrong total of a list of costs');
  const plan = [['Month', 'Payment', 'Interest']]; for (let i = 1; i <= 12; i++) plan.push([i, 100, 10]); plan.push(['Total', 1203, 120]); assert(/B14 says 1203/.test(note(plan)), 'a total under a table'); }
// 2.209: one formula of a loan plan took the wrong row (seen: E16 =E15-D15 among 60; month 9 and all after it were wrong)
{
  const loan = slip => { const r = [['Month', 'Payment', 'Interest', 'Principal', 'Left'], [1, 5000, '=100000*0.004', '=B2-C2', '=100000-D2']]; for (let i = 3; i <= 14; i++) r.push([i - 1, 5000, `=E${i - 1}*0.004`, `=B${i}-C${i}`, `=E${i - 1}-D${i}`]); slip(r); return r; };
  const note = rows => office.build({ path: 'a.xlsx', sheets: [{ rows }] });
  let n = note(loan(r => { r[8][4] = '=E8-D8'; })); assert(/E9 was =E8-D8, and is now =E8-D9 like the rows around it/.test(n.note), n.note);
  assert(n.buffer.equals(note(loan(() => {})).buffer), 'the file is the same as one without the slip');
  assert(!/wrong row/.test(note(loan(() => {})).note));
  n = note(loan(r => { r[8][4] = '=E8-D9-1000'; })); assert(!/wrong row/.test(n.note), 'an extra payment is meant: ' + n.note);
  n = note(loan(r => { r[8][2] = '=E8*0.005'; })); assert(!/wrong row/.test(n.note), 'another rate is meant: ' + n.note);
  n = note([['x', 'y'], ...[2, 3, 4, 5, 6, 7].map(i => [i, i === 5 ? '=A4*$A$2' : `=A${i}*$A$2`])]); assert(/B5 was =A4\*\$A\$2, and is now =A5\*\$A\$2/.test(n.note), n.note);
  n = note([['x', 'y'], ...[2, 3, 4].map(i => [i, i === 3 ? '=A2*2' : `=A${i}*2`])]); assert(!/wrong row/.test(n.note), 'three rows are no pattern');
  // 2.224: nine of 59 rows a step off, in threes, and a right one between two of them (seen: the right one was made wrong and the nine left)
  const many = off => [['Month', 'Payment', 'Interest so far'], [1, 90, '=B2'], ...Array.from({ length: 59 }, (_, i) => [i + 2, 90 - i, `=C${i + 2}+B${off.includes(i + 3) ? i + 2 : i + 3}`])], nine = [18, 19, 20, 24, 25, 26, 28, 29, 30];
  n = note(many(nine)); assert(/C18 was =C17\+B17, and is now =C17\+B18/.test(n.note) && !/C27 was/.test(n.note) && /and 4 more/.test(n.note), n.note); assert(n.buffer.equals(note(many([])).buffer), 'all nine, and nothing else');
  n = note(many(Array.from({ length: 29 }, (_, i) => 2 * i + 4))); assert(!/wrong row/.test(n.note), 'every other row is a pattern of its own');
  n = note(many(Array.from({ length: 20 }, (_, i) => i + 20))); assert(!/wrong row/.test(n.note), 'a third of the rows is not a slip');
}
// 2.206: a formula that takes a cell of an empty row meant the row beside it (seen: 13001 left of a budget, for 9801)
{
  const note = rows => office.build({ path: 'a.xlsx', sheets: [{ rows }] }).note;
  let n = note([['Monthly Budget'], [], ['Item', 'Amount'], ['Income', 32000], [], ['Rent', 11500], ['Food', 4800], ['Car', 2300], ['Phone', 399], ['Total expenses', '=SUM(B6:B9)'], [], ['Savings', '=B4*0.10'], [], ['Left over', '=B4-B10-B11']]);
  assert(/B14 took the empty B11, and now takes B12 \(Savings\)/.test(n) && /B14 = 9801/.test(n), n);
  n = note([['Item', 'Plan', 'Actual'], ['Rent', 100, ''], ['Diff', '=B2-C2']]); assert(!/empty row/.test(n), 'to be filled in: ' + n);
  n = note([['Item', 'Amount'], ['Income', 100], [], ['Rent', 40], ['Left', '=B2-B9']]); assert(/points at an empty row: B5 takes B9\. Make the file again/.test(n), n);
  n = note([['Item', 'Amount'], ['A', 1], [], ['B', 2], [], ['C', 3], ['x', '=B3*2']]); assert(/B7 takes B3/.test(n) && /B7 = 0/.test(n) && /The numbers stand here: B2 A, B4 B, B6 C, B7 x\./.test(n), 'two that it can be: not guessed: ' + n);
  n = note([['Item', 'Amount', '%'], ['Income', 100, ''], ['All costs', 60, ''], ['', '', ''], ['Summary', 'Amount', '%'], ['Left', '=B2-B3', '=B4/B2']]); assert(/C6 takes B4/.test(n) && !/mended/.test(n), 'the row over it is not what it meant: ' + n);
  n = note([['Item', 'Amount'], ['A', 1], [], ['B', 2], ['x', '=IF(B3="",0,B3)'], ['y', '=SUM(B2:B4)'], ['z', '=Other!B3+LOG10(B2)&"B3"']]); assert(!/empty row/.test(n), n);
}
// Word and PDF: short lines stay under each other, wrapped text flows
const { blocks } = require(path.join(LIB, 'markdown')), para = t => blocks(t)[0].text;
assert.equal(para('**To:** The housing board, which has its office on the third floor of the building\n**From:** Eva\n**Subject:** Heat'), '**To:** The housing board, which has its office on the third floor of the building<br>**From:** Eva<br>**Subject:** Heat');
assert.equal(para('Best regards,\nEva Lind'), 'Best regards,<br>Eva Lind'); assert.equal(para('Storgatan 1\n111 22 Stockholm\nSweden'), 'Storgatan 1<br>111 22 Stockholm<br>Sweden');
assert.equal(para('This text was broken at a fixed width by the one who wrote it,\nso it flows together in the document.'), 'This text was broken at a fixed width by the one who wrote it, so it flows together in the document.');
console.log('t204 calls: all passed');
