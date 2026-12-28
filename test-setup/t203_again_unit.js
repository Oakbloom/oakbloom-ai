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
  // a file that a script of this chat made is this chat's own: made again under the same name; one from elsewhere keeps its name
  const doc = async files => {
    const stored = [{ id: 1, role: 'user', content: 'Add the pay', data: {} }], paths = [], script = [['run_python', { code: 'x' }], ['create_document', { path: 'pay.xlsx', markdown: 'x' }]]; let id = 1;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
    const llama = { streamChat: async () => { const n = script.shift(); return { content: n ? '' : 'Done.', thinking: '', toolCalls: n ? [{ id: 'c' + id, name: n[0], arguments: JSON.stringify(n[1]) }] : [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
    const tools = { definitions: () => ['run_python', 'create_document'].map(name => ({ type: 'function', function: { name, description: 'x', parameters: { type: 'object', properties: {} } } })), label: n => n, fileExists: async p => p === 'pay.xlsx',
      execute: async (name, a) => { if (name === 'create_document') paths.push(a.path); return { ok: true, text: 'ok', summary: 'ok', files: name === 'run_python' ? files : undefined }; } };
    await agent.run({ llama, store, tools, chatId: 'c', model: 'm-30B', signal: new AbortController().signal, emit: () => {}, dataUrl: () => '' });
    return [paths, /from another chat/.test(stored.map(r => r.content).join())];
  };
  assert.deepStrictEqual(await doc(['pay.xlsx']), [['pay.xlsx'], false]); assert.deepStrictEqual(await doc([]), [['pay-2.xlsx'], true]);
  console.log('T203 AGAIN PASSED');
})().catch(e => { console.error(e); process.exit(1); });
