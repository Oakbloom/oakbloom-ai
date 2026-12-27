// 2.46 ideas from the Pi agent: forgiving tool names, closest names, long results as start + end with read_result.  node t46_pi_unit.js
'use strict';
const assert = require('assert');
const agent = require('../app/core/lib/agent.js');
const { resolveName, closestTools, readResult, toModelMessages } = agent;

const def = (name, description) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: {} } } });
const defs = [def('web_search', 'Search the web. Returns titles.'), def('read_web_page', 'Open a web page and return its main text.'),
  def('scanruler__batch', '[ScanRuler] Run several ScanRuler commands in one go.'), def('scanruler__status', '[ScanRuler] Show what is open.'),
  def('solidcraft__find_commands', '[SolidCraft] Find commands by words.'), def('solidcraft__batch', '[SolidCraft] Run several commands.'), def('read_result', 'Read more of an earlier tool result.')];
const names = defs.map(d => d.function.name);

// 1. Names
assert.strictEqual(resolveName('web_search', names), 'web_search');
assert.strictEqual(resolveName('Web_Search', names), 'web_search');
assert.strictEqual(resolveName('web-search', names), 'web_search');
assert.strictEqual(resolveName('functions.web_search', names), 'web_search');
assert.strictEqual(resolveName('scanruler_batch', names), 'scanruler__batch');
assert.strictEqual(resolveName('ScanRuler.Status', names), 'scanruler__status');
assert.strictEqual(resolveName('find_commands', names), 'solidcraft__find_commands');
assert.strictEqual(resolveName('batch', names), null, 'two programs have batch: not guessed');
assert.strictEqual(resolveName('mesh_find_planes', names), null);
const close = closestTools('scanruler_find_planes', defs);
assert.strictEqual(close.length, 3); assert(close[0].startsWith('- scanruler__'), close[0]);
assert(!close.join('\n').includes('[ScanRuler]'), 'program tag left out of the description');
console.log('names:', close.join(' | '));

// 2. Long results: start and end, with the step to read the rest
const long = Array.from({ length: 900 }, (_, i) => `line ${i}: value ${i * 3}`).join('\n') + '\nTOTAL: bore 5.33 mm at x=15';
const rows = [
  { id: 1, role: 'user', content: 'measure it', data: {} },
  { id: 2, role: 'assistant', content: '', data: { toolCalls: [{ id: 'c1', name: 'scanruler__batch', arguments: '{}' }] } },
  { id: 3, role: 'tool', content: long, data: { toolCallId: 'c1', name: 'scanruler__batch', ok: true } },
];
const msgs = toModelMessages(rows, null, { budget: 1e9 });
const tool = msgs.find(m => m.role === 'tool');
assert(tool.content.length < 12500, 'shortened: ' + tool.content.length);
assert(tool.content.includes('TOTAL: bore 5.33'), 'the end is kept');
assert(tool.content.includes('read_result (step 3)'), 'says how to read the rest');
assert(!JSON.stringify(tool).includes('"row"'), 'row id is not sent to the engine');
// tight budget: older results are cut but still point to their step
const rows2 = [...rows, { id: 4, role: 'assistant', content: 'ok', data: {} }, { id: 5, role: 'user', content: 'next', data: {} }];
const small = toModelMessages(rows2, null, { budget: 3000 });
const t2 = small.find(m => m.role === 'tool');
if (t2) assert(t2.content.includes('read_result (step 3)'), t2.content.slice(-200));

// 3. read_result
let r = readResult(rows, { step: 3, find: 'TOTAL bore' });
assert(r.ok && r.text.includes('5.33'), r.text);
r = readResult(rows, { step: 3, from: 6000 });
assert(r.ok && r.text.startsWith('Characters 6000–12000 of'), r.text.slice(0, 80));
r = readResult(rows, { step: 99 }); assert(!r.ok);
r = readResult(rows, { step: 3, find: 'zebra' }); assert(r.ok && /None of/.test(r.text));

// 4. The loop: a misspelt name runs the right tool, an unknown name runs nothing, read_result reads the stored result.
(async () => {
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'measure the scan', data: {} });
  const ran = [];
  const tools = { definitions: () => defs.filter(d => d.function.name !== 'read_result'), label: n => n,
    execute: async (name, args) => { ran.push(name); return { ok: true, text: name === 'scanruler__batch' ? long : 'results', summary: 'done' }; } };
  const script = [
    [{ id: 'a', name: 'Web_Search', arguments: '{"query":"x"}' }],
    [{ id: 'b', name: 'mesh_find_planes', arguments: '{}' }],
    [{ id: 'c', name: 'scanruler_batch', arguments: '{}' }],
    [{ id: 'd', name: 'read_result', arguments: '{"step":0,"find":"TOTAL"}' }],
    [],
  ];
  const seenReqs = [];
  const llama = { streamChat: async ({ messages, tools: t }) => {
    seenReqs.push({ messages, tools: t });
    const calls = script.shift() || [];
    if (calls[0] && calls[0].name === 'read_result') { const step = stored.find(s => s.role === 'tool' && s.data.name === 'scanruler__batch').id; calls[0].arguments = JSON.stringify({ step, find: 'TOTAL' }); }
    return { content: calls.length ? '' : 'The bore is 5.33 mm.', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 };
  } };
  const connectors = { has: n => n.includes('__'), needsApproval: () => false, notes: () => [{ name: 'ScanRuler' }], label: n => n, connectorOf: n => ({ name: 'ScanRuler', tool: n }) };
  const events = [];
  await agent.run({ llama, store, tools, connectors, chatId: 'x', model: 'test-model', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null });
  assert.deepStrictEqual(ran, ['web_search', 'scanruler__batch'], 'ran: ' + ran);
  const toolRows = stored.filter(s => s.role === 'tool');
  assert.strictEqual(toolRows[0].data.name, 'web_search');
  assert(/no tool called mesh_find_planes/.test(toolRows[1].content) && /closest tools/.test(toolRows[1].content), toolRows[1].content);
  assert.strictEqual(toolRows[2].content.length, long.length, 'full result kept in the chat');
  assert(/5\.33/.test(toolRows[3].content), toolRows[3].content);
  assert(seenReqs[0].tools.some(t => t.function.name === 'read_result'), 'read_result declared');
  const lastReq = seenReqs[seenReqs.length - 1].messages;
  const sentLong = lastReq.find(m => m.role === 'tool' && m.tool_call_id === 'c');
  assert(sentLong.content.length < 12500 && sentLong.content.includes('TOTAL'), 'model gets start and end');
  assert(stored.find(s => s.role === 'assistant' && s.data.toolCalls && s.data.toolCalls[0].id === 'a').data.toolCalls[0].name === 'web_search', 'stored with the right name');
  console.log('T46 PI TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });

// 2.47: connector tools are sent in a short form in every request; tool_help gives a tool's full arguments as text.
(async () => {
  const { toolHelp } = agent;
  const mcp = require('../app/core/lib/mcp.js');
  const big = [def('scanruler__batch', '[ScanRuler] Run several commands. ' + 'Long text about every special case. '.repeat(40)), def('scanruler__status', '[ScanRuler] Show what is open.')];
  big[0].function.parameters = { type: 'object', properties: { commands: { type: 'array', description: 'The steps. ' + 'More words. '.repeat(60), items: { type: 'object', properties: { cmd: { type: 'string', description: 'command name' } } } } }, required: ['commands'] };
  const short = mcp.shortDefs(big, 700);
  assert(JSON.stringify(short).length <= 700, 'short form fits: ' + JSON.stringify(short).length);
  assert(short[0].function.description.startsWith('[ScanRuler] Run several commands.'), short[0].function.description);
  assert.deepStrictEqual(short[0].function.parameters.required, ['commands']);
  assert.strictEqual(short[0].function.parameters.properties.commands.type, 'array');
  const h = toolHelp({ names: ['ScanRuler'] }, big, big.map(d => d.function.name));
  assert(h.ok && h.loaded.length === 2 && /commands \(list of object, required\)/.test(h.text) && /cmd \(string\)/.test(h.text), h.text);
  assert(!toolHelp({ names: ['nope'] }, big, ['scanruler__batch']).ok);
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'scan', data: {} });
  let fail = true;
  const tools = { definitions: () => [def('web_search', 'Search the web.'), ...short], label: n => n,
    execute: async n => (n === 'scanruler__batch' && fail ? (fail = false, { ok: false, text: 'commands: expected a list', summary: 'failed' }) : { ok: true, text: n + ' done', summary: 'ok' }) };
  const connectors = { has: n => n.includes('__'), needsApproval: () => false, notes: () => [{ name: 'ScanRuler' }], fullDefs: () => big, label: n => n, connectorOf: n => (n.includes('__') ? { name: 'ScanRuler', tool: n } : null) };
  const script = [[{ id: 'a', name: 'scanruler__batch', arguments: '{"commands":[{"cmd":"x"}]}' }], [{ id: 'b', name: 'tool_help', arguments: '{"names":["scanruler__batch"]}' }], [{ id: 'c', name: 'scanruler__batch', arguments: '{"commands":[]}' }], []];
  const reqs = [];
  const llama = { streamChat: async ({ messages, tools: t }) => { reqs.push({ sys: messages[0].content, tools: JSON.stringify(t), names: t.map(x => x.function.name), messages }); const calls = script.shift() || [];
    return { content: calls.length ? '' : 'done', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  await agent.run({ llama, store, tools, connectors, chatId: 'y', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  assert.deepStrictEqual(reqs[0].names, ['web_search', 'scanruler__batch', 'scanruler__status', 'tool_help', 'read_result', 'oakbloom_help'], 'first request: ' + reqs[0].names);
  assert(reqs.every(r => r.tools === reqs[0].tools && r.sys === reqs[0].sys), 'instructions and tool list are the same in every request');
  const toolRows = stored.filter(r => r.role === 'tool');
  assert(/expected a list/.test(toolRows[0].content) && /commands \(list of object, required\)/.test(toolRows[0].content), 'a failed call gets the full arguments once: ' + toolRows[0].content);
  assert(/commands \(list of object, required\)/.test(toolRows[1].content), 'tool_help answers with the full text');
  console.log('SHORT TOOL TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
