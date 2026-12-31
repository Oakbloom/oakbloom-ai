// 2.215: a calendar file that an edit or a program wrote gets the same care as one from write_file (lib/ics.js): a misplaced alarm is moved in, and the
// model is told the times on the user's own clock. Not written to on the computer itself (tools.writeBytes gives null there), only told.
'use strict';
process.env.TZ = 'Europe/Stockholm';
const assert = require('assert'), agent = require('../app/core/lib/agent');
const out = `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:1\nDTSTAMP:20261230T100000Z\nSUMMARY:Call the bank\nDTSTART:20990107T080000Z\nEND:VEVENT\nBEGIN:VALARM\nACTION:DISPLAY\nTRIGGER:-PT30M\nEND:VALARM\nEND:VCALENDAR\n`;
async function go(name, args, { files, may = true } = {}) {
  const disk = { 'bank.ics': out }, rows = [{ id: 1, role: 'user', content: 'Remind me to call the bank on 7 January at 9, one hour before.', data: {} }]; let id = 1, step = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
  const def = { type: 'function', function: { name, description: 'x', parameters: { type: 'object', properties: { path: { type: 'string' }, code: { type: 'string' } } } } };
  const tools = { definitions: () => [def], label: x => x, execute: async () => ({ ok: true, text: 'Done.', summary: 'done', sources: [], files }), readBytes: async p => { if (!disk[p]) throw new Error('none'); return Buffer.from(disk[p]); }, writeBytes: async (p, b) => { if (!may) return null; disk[p] = String(b); return p; } };
  const llama = { streamChat: async () => (step++ ? { content: 'Ready.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {} } : { content: '', thinking: '', toolCalls: [{ id: 'c1', name, arguments: JSON.stringify(args) }], finishReason: 'tool_calls', stats: {} }) };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  return { said: rows.find(r => r.role === 'tool').content, file: disk['bank.ics'] };
}
const NOTE = /\[Oakbloom note, bank\.ics: .*"Call the bank" Wed 2099-01-07 09:00, alarm Wed 2099-01-07 08:30\. The user asked for the alarm at Wed 2099-01-07 08:00: if the event's own time is right, that is TRIGGER:-PT1H/;
(async () => {
  for (const [name, args, more] of [['edit_file', { path: 'bank.ics', old_text: 'a', new_text: 'b' }], ['run_python', { code: 'x' }, { files: ['bank.ics', 'a.png'] }]]) {
    let r = await go(name, args, more); assert.match(r.said, NOTE); assert.match(r.said, /put right in bank\.ics: the alarm stood outside its event/); assert.match(r.file, /END:VALARM\nEND:VEVENT\nEND:VCALENDAR/);
    r = await go(name, args, { ...more, may: false }); assert.equal(r.file, out); assert(!/put right in/.test(r.said), r.said);
  }
  const r = await go('run_python', { code: 'x' }, { files: ['gone.ics', 'a.txt'] }); assert(!/calendar/.test(r.said), r.said);
  console.log('t235_calendar_files_unit: 5 passed');
})().catch(e => { console.error(e); process.exit(1); });
