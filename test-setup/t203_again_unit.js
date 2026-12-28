// 2.203: "you already did exactly this step" only when nothing changed since: a part saved again after it was mended is saved, a file read
// again after an edit is read; the same look or the same loop is still noticed.   node test-setup/t203_again_unit.js
'use strict';
const assert = require('node:assert'), agent = require('../app/core/lib/agent.js');
async function chat(script) {
  const stored = [{ id: 1, role: 'user', content: 'Make it', data: {} }], ran = []; let id = 1;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const def = name => ({ type: 'function', function: { name, description: 'x', parameters: { type: 'object', properties: {} } } }), cad = ['cad__batch', 'cad__export', 'cad__inspect'], own = ['write_file', 'read_file'];
  const llama = { streamChat: async () => { const n = script.length ? script.shift() : 'Done.'; return { content: typeof n === 'string' ? n : '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + id, name: n[0], arguments: JSON.stringify(n[1] || {}) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const run = async name => { ran.push(name); return { ok: true, text: `${name}: ok`, summary: 'ok' }; };
  const none = () => '', connectors = { notes: none, has: n => cad.includes(n), looksOnly: n => n === 'cad__inspect', needsApproval: () => false, connectorOf: n => ({ id: 'cad', name: 'Cad', tool: n.split('__')[1] }), definitions: () => cad.map(def), execute: run };
  const tools = { definitions: () => [...own, ...cad].map(def), label: n => n, execute: run };
  await agent.run({ llama, store, tools, connectors, chatId: 'c', model: 'm-30B', signal: new AbortController().signal, emit: () => {}, dataUrl: () => '' });
  return { ran, said: stored.filter(r => r.role === 'tool').map(r => (/^Not run again/.test(r.content) ? 'refused' : /already did exactly this step/.test(r.content) ? 'noted' : 'ran')) };
}
const batch = n => ['cad__batch', { n }], out = ['cad__export', { path: 'box.step' }], look = ['cad__inspect'], write = t => ['write_file', { path: 'a.txt', content: t }], read = ['read_file', { path: 'a.txt' }];
(async () => {
  let r = await chat([batch(1), out, batch(2), out, batch(3), out]); assert.deepStrictEqual(r.said, Array(6).fill('ran'), 'saved again after each change'); assert.strictEqual(r.ran.length, 6);
  r = await chat([batch(1), out, out, out]); assert.deepStrictEqual(r.said, ['ran', 'ran', 'noted', 'refused']);
  r = await chat([batch(1), look, look, look]); assert.deepStrictEqual(r.said, ['ran', 'ran', 'noted', 'refused']);
  r = await chat([out, look, out]); assert.deepStrictEqual(r.said, ['ran', 'ran', 'noted'], 'a look changes nothing');
  r = await chat([batch(1), batch(2), batch(1), batch(2), batch(1), batch(2)]); assert.deepStrictEqual(r.said, ['ran', 'ran', 'ran', 'noted', 'noted', 'refused'], 'a loop of two changes');
  r = await chat([read, write('b'), read, read]); assert.deepStrictEqual(r.said, ['ran', 'ran', 'ran', 'noted']);
  console.log('T203 AGAIN PASSED');
})().catch(e => { console.error(e); process.exit(1); });
