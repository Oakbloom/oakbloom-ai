// 2.48: connected programs run, and show their tools to the model, only while a chat uses them.  node t48_ondemand_unit.js
// Uses the fake CAD program (fake_mcp.js) twice, under two names.
'use strict';
process.env.OAK_CONNECTOR_IDLE_MS = '400';
const assert = require('assert'), path = require('path');
const mcp = require('../app/core/lib/mcp.js');
const agent = require('../app/core/lib/agent.js');
const fake = name => ({ id: name.toLowerCase(), name, command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, ask: 'never', notes: `Steps for ${name}.` });
const list = [fake('Alpha'), fake('Beta')];
const logs = [];
const m = mcp.make({ getConnectors: () => list, log: t => logs.push(t), dropArgsOf: c => (c.name === 'Alpha' ? ['params'] : []) });
const running = () => Object.fromEntries(m.status().map(s => [s.id, s.running]));
const names = c => c.DEFS.map(d => d.function.name);
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  // 1. A chat that uses Alpha only: Beta is not started and costs one tool with its name.
  const c1 = await m.forChat('c1', null, { uses: c => c.name === 'Alpha', what: c => 'test program' });
  assert.deepStrictEqual(running(), { alpha: true, beta: false });
  assert(names(c1).includes('alpha__execute') && !names(c1).some(n => n.startsWith('beta__')), names(c1).join());
  const use = c1.DEFS.find(d => d.function.name === 'use_program');
  assert.deepStrictEqual(use.function.parameters.properties.name.enum, ['Beta']);
  assert.deepStrictEqual(c1.notes().map(n => [n.name, !!n.dormant]), [['Alpha', false], ['Beta', true]]);
  const sys = agent.systemPrompt(c1.DEFS, new Date(), null, null, false, 'm', null, false, null, '', c1.notes());
  assert(/switch on with use_program[^\n]*Beta \(test program\)/.test(sys), 'Beta is named in one line');
  assert(sys.includes('Steps for Alpha.') && !sys.includes('Steps for Beta.'), 'only the program in use brings its steps');
  // 2. The model switches Beta on: it starts, its tools join, the tool list has a new version.
  const v = c1.version;
  let r = await c1.execute('use_program', { name: 'beta' });
  assert(r.ok && /beta__execute/.test(r.text), r.text);
  assert(c1.version !== v && names(c1).includes('beta__execute') && !names(c1).includes('use_program'), names(c1).join());
  assert.deepStrictEqual(running(), { alpha: true, beta: true });
  assert(!(await c1.execute('use_program', { name: 'Gamma' })).ok);
  r = await c1.execute('beta__inspect_design', {});
  assert(r.ok && !/started again/.test(r.text), r.text);
  // 3. While that answer runs, an answer in another chat does not stop its programs.
  const c2 = await m.forChat('c2', null, { uses: () => false });
  assert.deepStrictEqual(running(), { alpha: true, beta: true }, 'busy programs keep running');
  assert.deepStrictEqual(names(c2), ['use_program']);
  c2.done(); c1.done();
  // 4. Once nothing uses them, an answer in a chat without them stops them.
  const c3 = await m.forChat('c2', null, { uses: () => false });
  assert.deepStrictEqual(running(), { alpha: false, beta: false }, 'stopped when another chat starts work');
  c3.done();
  // 5. Back in the first chat: Alpha by the chat's kind, Beta because the chat used it (also after Oakbloom restarts);
  //    the model is told once that the program was started again.
  const c4 = await m.forChat('c1', null, { uses: c => c.name === 'Alpha', used: ['beta__inspect_design'] });
  assert.deepStrictEqual(running(), { alpha: true, beta: true });
  r = await c4.execute('beta__inspect_design', {});
  assert(/Beta was stopped while it was not in use and has been started again/.test(r.text), r.text);
  r = await c4.execute('beta__inspect_design', {});
  assert(!/started again/.test(r.text), 'told once');
  // 6. Not in use for a while (0.4 s in this test, 10 minutes in the app): stopped. In use: kept.
  await sleep(1000);
  assert.deepStrictEqual(running(), { alpha: true, beta: true }, 'kept while the answer runs');
  c4.done(); await sleep(1100);
  assert.deepStrictEqual(running(), { alpha: false, beta: false }, 'stopped after idling');
  assert(logs.some(l => /stopped \(not in use\)/.test(l)));

  // 7. The answer loop picks the new tools up in the same answer.
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'build a part', data: {} });
  const c5 = await m.forChat('c9', null, { uses: () => false });
  const tools = { definitions: () => c5.DEFS, label: n => n, execute: (n, a, s) => c5.execute(n, a, s) };
  const script = [[{ id: 'a', name: 'use_program', arguments: '{"name":"Alpha"}' }], [{ id: 'b', name: 'alpha__inspect_design', arguments: '{}' }], []];
  const reqs = [];
  const llama = { streamChat: async ({ messages, tools: t }) => { reqs.push({ sys: messages[0].content, names: t.map(x => x.function.name) }); const calls = script.shift() || [];
    return { content: calls.length ? '' : 'done', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const q = console.log; console.log = () => {};
  await agent.run({ llama, store, tools, connectors: c5, chatId: 'c9', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  console.log = q;
  assert(reqs[0].names.includes('use_program') && !reqs[0].names.some(n => n.startsWith('alpha__')), reqs[0].names.join());
  assert(reqs[1].names.includes('alpha__inspect_design'), 'tools joined in the next step: ' + reqs[1].names.join());
  assert(reqs[1].sys.includes('Steps for Alpha.') && !reqs[0].sys.includes('Steps for Alpha.'));
  assert.deepStrictEqual(reqs[1].names, reqs[2].names, 'and then stay the same');
  assert(stored.filter(s => s.role === 'tool').every(s => s.data.ok !== false));
  c5.done();
  // 8. One chat's design is not another chat's: a second chat that uses the program gets it started fresh, and the first
  //    chat is told so when it comes back.
  const a1 = await m.forChat('ca', null, {});
  assert(/Bodies: 1/.test((await a1.execute('beta__execute', { command: 'solid.box' })).text));
  a1.done();
  const b1 = await m.forChat('cb', null, {});
  r = await b1.execute('beta__inspect_design', {});
  assert(/Design has 0 bodies/.test(r.text) && !/started again/.test(r.text), 'the other chat starts empty: ' + r.text);
  b1.done();
  const a2 = await m.forChat('ca', null, {});
  r = await a2.execute('beta__inspect_design', {});
  assert(/Design has 0 bodies/.test(r.text) && /started again/.test(r.text), 'the first chat is told its design is gone: ' + r.text);
  // 9. An argument the program refuses when it runs without its window is not offered and not sent.
  assert(!('params' in a2.DEFS.find(d => d.function.name === 'alpha__execute').function.parameters.properties));
  r = await a2.execute('alpha__execute', { command: 'solid.box', params: { size: 3 } });
  assert(/with \{\}/.test(r.text), r.text);
  a2.done();
  // 10. A program that was stopped and is started for a chat is not started a second time at that chat's first call.
  (await m.forChat('cz', null, { uses: () => false })).done();   // a chat without programs: both stop
  const n0 = logs.filter(l => /started fresh/.test(l)).length;
  const d1 = await m.forChat('cd', null, { uses: () => false });
  assert((await d1.execute('use_program', { name: 'Beta' })).ok);
  r = await d1.execute('beta__inspect_design', {});
  assert(/Design has 0 bodies/.test(r.text));
  assert.strictEqual(logs.filter(l => /started fresh/.test(l)).length, n0, 'no second start');
  d1.done(); m.stopAll();
  console.log('T48 ON-DEMAND TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error(e); m.stopAll(); process.exit(1); });
