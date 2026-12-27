// 2.99.1: a scan job on a computer where CadQuery is not added. The model's first sketch or CAD step is not run;
// Oakbloom shows the "Add CadQuery" card (once per chat) and tells the model why.
//   node test-setup/t100_cadquery_offer_unit.js
const assert = require('assert');
const path = require('path');
const agent = require(path.join(__dirname, '..', 'app', 'core', 'lib', 'agent.js'));

async function job(script, { program = 'SolidCraft', open = ['cadquery'], files = [{ name: 'scan-plate.stl' }], stored = [] } = {}) {
  const events = [], ran = [], reqs = []; let id = stored.length;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'Make CAD from this scan.', data: { files } });
  const def = (name, props = {}) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: props } } });
  const cadDef = def('cad__call_command', { id: { type: 'string' }, params: { type: 'object' } });
  const defs = [def('part_sketches', { path: { type: 'string' } }), cadDef];
  if (open) defs.push(def('suggest_tool', { ...(open.length ? { id: { type: 'string', enum: open } } : {}), reason: { type: 'string' } }));
  const connectors = { has: n => n.startsWith('cad__'), needsApproval: () => false, notes: () => [{ name: program, partsDir: '/tmp', scan: true }], label: n => n,
    connectorOf: n => ({ id: 'cad1', name: program, tool: n }), fullDefs: () => [cadDef], version: 1, approve: async () => 'once', execute: async (n, a) => { ran.push(n); return { ok: true, text: '{"success": true}', summary: 'done' }; } };
  const tools = { definitions: () => defs, label: n => n, execute: async (name, args) => {
    ran.push(name);
    if (name === 'suggest_tool') return { ok: true, summary: 'card shown', suggest: { id: args.id, name: 'CadQuery', reason: args.reason }, text: 'A card is shown.' };
    return { ok: true, text: 'done', summary: 'done' };
  } };
  const llama = { streamChat: async ({ messages, tools: t }) => {
    reqs.push({ messages, tools: t });
    const next = script.shift() || 'Done.';
    const calls = typeof next === 'string' ? [] : next.map((c, i) => ({ id: `c${reqs.length}-${i}`, name: c[0], arguments: JSON.stringify(c[1]) }));
    return { content: typeof next === 'string' ? next : '', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 };
  } };
  await agent.run({ llama, store, tools, connectors, chatId: 'c', model: 'test-model', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null });
  return { stored, events, ran, reqs };
}
const card = r => r.stored.filter(m => m.role === 'tool' && m.data.suggest && m.data.suggest.id === 'cadquery');

(async () => {
  // the model reaches for the other CAD program: not run, the card is shown, the model is told
  let r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Please add CadQuery.']);
  assert.strictEqual(card(r).length, 1, 'one card');
  assert(!r.ran.includes('cad__call_command'), 'the step in the other program was not run: ' + r.ran.join(' '));
  assert(/CadQuery is not added on this computer yet/.test(card(r)[0].content) && /press Add/.test(card(r)[0].content), card(r)[0].content);
  assert(r.events.some(e => e.type === 'step' && e.suggest && e.suggest.id === 'cadquery'), 'the chat shows the card');
  // asked again in the same chat without adding it: works as before, no second card
  const again = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { stored: r.stored });
  assert.strictEqual(card(again).length, 1, 'no second card');
  assert(again.ran.includes('cad__call_command'), 'the user went on without CadQuery: their program is used');
  // the scan's sketches asked for first: the same
  r = await job([[['part_sketches', { path: 'scan-plate.stl' }]], 'Please add CadQuery.']);
  assert(card(r).length === 1 && !r.ran.includes('part_sketches'), r.ran.join(' '));
  // CadQuery is there: nothing changes
  r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { program: 'CadQuery' });
  assert(card(r).length === 0 && r.ran.includes('cad__call_command'));
  // CadQuery cannot be offered (already added but switched off, or no tool cards): nothing changes
  r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { open: [] });
  assert(card(r).length === 0 && r.ran.includes('cad__call_command'));
  r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { open: null });
  assert(card(r).length === 0 && r.ran.includes('cad__call_command'));
  // no scan in the chat (a part drawn from words): nothing changes
  r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { files: [] });
  assert(card(r).length === 0 && r.ran.includes('cad__call_command'));
  r = await job([[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { files: [{ name: 'drawing.step' }] });
  assert(card(r).length === 0, 'a STEP file is not a scan');
  console.log('T100 CADQUERY OFFER TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
