// 2.49: workspace on demand. node t49_workspace_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const L = f => require('../app/core/lib/' + f);
const ws = L('lightws.js'), agent = L('agent.js'), toolsLib = L('tools.js');
const T = c => Math.round(c / 3.5);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak49w-')); ws.state.folder = dir;
  const size = t => { const d = [...t.definitions(), agent.READ_RESULT, agent.APP_HELP]; return T(JSON.stringify(d).length + agent.systemPrompt(d, new Date(2026, 11, 15, 12), null, [], false, 'x/Qwen4-35B-A3B-GGUF:IQ4_XS').length); };
  const on = toolsLib.makeTools({ web: true, memory: L('memory.js'), workspace: ws });
  const t = toolsLib.makeTools({ web: true, memory: L('memory.js'), workspace: ws, wsAsleep: true });
  const names = () => t.definitions().map(d => d.function.name);
  assert(names().includes('use_workspace') && !names().includes('run_python') && !names().includes('write_file'), 'asleep: one tool instead of the workspace');
  assert(names().includes('create_document'), 'Word, Excel and PowerPoint files stay available');
  assert.strictEqual(t.hasWorkspace, false);
  const asleep = size(t), awake = size(on);
  console.log(`fixed text: workspace on ${awake} tokens, on demand ${asleep} tokens`);
  assert(asleep < awake - 900, 'on demand saves at least 900 tokens');
  const sys = agent.systemPrompt(t.definitions(), new Date(), null, [], false, 'x');
  assert(!/private workspace folder/.test(sys), 'no workspace rules while it is asleep');
  const v = t.version;
  const r = await t.execute('use_workspace', {});
  assert(r.ok && /write_file/.test(r.text) && t.version === v + 1 && t.hasWorkspace === true);
  assert(names().includes('run_python') && names().includes('write_file') && !names().includes('use_workspace'), 'awake: the workspace tools, and the switch is gone');
  assert.deepStrictEqual(names().sort(), on.definitions().map(d => d.function.name).sort(), 'the same tools as a chat with the workspace on');
  assert.strictEqual((await t.execute('use_workspace', {})).ok, true, 'a second call does no harm');
  assert.strictEqual(t.version, v + 1);
  // a workspace tool called by name while asleep runs and switches it on
  const t2 = toolsLib.makeTools({ workspace: ws, wsAsleep: true });
  const w = await t2.execute('write_file', { path: 'a.txt', content: 'hi' });
  assert(w.ok && t2.hasWorkspace && t2.version === 1 && fs.existsSync(path.join(dir, 'a.txt')));
  // a page asked for through create_document is written as a file, and the workspace comes on
  const t4 = toolsLib.makeTools({ workspace: ws, wsAsleep: true });
  const d = await t4.execute('create_document', { path: 'diagram.svg', markdown: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  assert(d.ok && /shown in the chat/.test(d.text) && t4.hasWorkspace && fs.existsSync(path.join(dir, 'diagram.svg')), d.text);
  // a 3D chat with a connected program does not get the switch
  assert(!toolsLib.makeTools({ workspace: ws, wsAsleep: true, lean: true }).definitions().some(d => d.function.name === 'use_workspace'));
  // the answer loop picks the workspace up in the same answer
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'make a small page', data: {} });
  const t3 = toolsLib.makeTools({ workspace: ws, wsAsleep: true });
  const script = [[{ id: 'a', name: 'use_workspace', arguments: '{}' }], [{ id: 'b', name: 'write_file', arguments: '{"path":"p.txt","content":"x"}' }], []];
  const reqs = [];
  const llama = { streamChat: async ({ messages, tools: tl }) => { reqs.push({ sys: messages[0].content, names: tl.map(x => x.function.name) }); const calls = script.shift() || [];
    return { content: calls.length ? '' : 'I wrote p.txt.', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const q = console.log; console.log = () => {};
  await agent.run({ llama, store, tools: t3, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  console.log = q;
  assert(reqs[0].names.includes('use_workspace') && !reqs[0].names.includes('write_file'), reqs[0].names.join());
  assert(reqs[1].names.includes('write_file') && !reqs[1].names.includes('use_workspace'), reqs[1].names.join());
  assert(/private workspace folder/.test(reqs[1].sys) && !/private workspace folder/.test(reqs[0].sys), 'the workspace rules come with it');
  assert.deepStrictEqual(reqs[1].names, reqs[2].names, 'and then stay the same');
  assert(stored.filter(x => x.role === 'tool').every(x => x.data.ok !== false) && fs.existsSync(path.join(dir, 'p.txt')));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('T49 WORKSPACE TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
