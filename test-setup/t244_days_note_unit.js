// 2.216: whole days counted with `date +%s` from this moment come out one short; the model is told, once it did so.
'use strict';
const assert = require('assert'), agent = require('../app/core/lib/agent');
async function go(command) {
  const rows = [{ id: 1, role: 'user', content: 'How many days until 1 June?', data: {} }]; let id = 1, step = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
  const tools = { definitions: () => [{ type: 'function', function: { name: 'run_command', description: 'x', parameters: { type: 'object', properties: { command: { type: 'string' } } } } }], label: x => x, execute: async () => ({ ok: true, text: '151', summary: 'done', sources: [] }) };
  const llama = { streamChat: async () => (step++ ? { content: 'So many days.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {} } : { content: '', thinking: '', toolCalls: [{ id: 'c1', name: 'run_command', arguments: JSON.stringify({ command }) }], finishReason: 'tool_calls', stats: {} }) };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null, approve: async () => 'once' });
  return rows.find(r => r.role === 'tool').content;
}
(async () => {
  for (const c of ['echo $(( ($(date -d 2027-06-01 +%s) - $(date -d today +%s)) / 86400 ))', 'a=$(date -d 2027-06-01 +%s); b=$(date +%s)\necho $(( (a-b)/(60*60*24) ))']) assert.match(await go(c), /one too low/, c);
  for (const c of ['echo $(( ($(date -ud 2027-06-01 +%s) - $(date -ud "$(date +%F)" +%s)) / 86400 ))', 'date +%s', 'date', 'ls /home']) assert(!/one too low/.test(await go(c)), c);
  console.log('t244_days_note_unit passed');
})().catch(e => { console.error(e); process.exit(1); });
