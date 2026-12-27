// 2.47: every request to the engine must begin with the whole previous request, so the engine only reads what is new.  node t47_stable_unit.js
// A request that changes something early (the instructions, the tool list, an old message) makes the engine read everything after it again.
'use strict';
const assert = require('assert');
const agent = require('../app/core/lib/agent.js');
const def = (name, description) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: { n: { type: 'number' } } } } });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function chat({ id, turns, steps, resultChars, picturesEvery = 0 }) {
  const stored = []; let rid = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++rid, role, content, data: data || {}, at: new Date(Date.UTC(2026, 11, 15, 12, 0, rid)).toISOString() }); return rid; }, getChat: () => null };
  const tools = { definitions: () => [def('web_search', 'Search the web.'), def('cad__measure', '[CAD] Measure.'), def('view_part', 'Look at the part.')], label: n => n,
    execute: async (n, a) => ({ ok: true, summary: 'ok', text: `result ${a.n}: bore ${(5 + a.n / 10).toFixed(2)} mm\n` + `detail of step ${a.n}\n`.repeat(Math.ceil(resultChars / 18)) + `END ${a.n}`,
      ...(n === 'view_part' ? { image: PNG } : {}) }) };
  const connectors = { has: n => n.includes('__'), needsApproval: () => false, notes: () => [{ name: 'CAD' }], fullDefs: () => [def('cad__measure', '[CAD] Measure. Long text.')], label: n => n, connectorOf: n => (n.includes('__') ? { name: 'CAD', tool: n } : null) };
  const reqs = []; let step = 0, left = 0;
  const llama = { streamChat: async ({ messages, tools: t, onEvent }) => {
    if (String(messages[0].content).startsWith('You write working notes')) { const text = '## Goal\nMeasure the part\n## Values found\n' + (String(messages[1].content).match(/bore [\d.]+ mm/g) || []).map(x => '- ' + x).join('\n') + '\n## Next steps\n1. go on'; onEvent && onEvent({ type: 'text', text }); return { content: text, toolCalls: [], finishReason: 'stop', stats: {} }; }
    reqs.push(JSON.stringify({ tools: t, messages }));
    const calls = left-- > 0 ? [{ id: 'c' + (++step), name: picturesEvery && step % picturesEvery === 0 ? 'view_part' : 'cad__measure', arguments: JSON.stringify({ n: step }) }] : [];
    return { content: calls.length ? `Step ${step}: next measurement.` : `Done after ${step} steps.`, thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
  } };
  for (let t = 0; t < turns; t++) {
    store.addMessage(id, 'user', `Turn ${t + 1}: measure the part.`, {});
    left = steps;
    await agent.run({ llama, store, tools, connectors, chatId: id, model: 'm-' + id, signal: new AbortController().signal, emit: () => {}, dataUrl: () => 'data:image/png;base64,' + PNG.toString('base64'), saveImage: () => 'img' + rid });
  }
  // Where does each request stop matching the one before it?
  const breaks = [];
  for (let i = 1; i < reqs.length; i++) {
    const a = JSON.parse(reqs[i - 1]), b = JSON.parse(reqs[i]);
    if (JSON.stringify(a.tools) !== JSON.stringify(b.tools)) { breaks.push({ i, what: 'tool list' }); continue; }
    const k = a.messages.findIndex((m, j) => JSON.stringify(m) !== JSON.stringify(b.messages[j]));
    if (k >= 0) breaks.push({ i, what: k === 0 ? 'instructions' : `message ${k} of ${a.messages.length} (${a.messages[k].role})`, k, of: a.messages.length });
  }
  return { reqs, breaks, stored };
}

if (!process.env.DEBUG_STABLE) (async () => {
  const quiet = console.log; console.log = () => {};
  // 1. A chat that fits: nothing early may ever change, over two questions and 24 steps, with pictures.
  const a = await chat({ id: 'fits', turns: 2, steps: 12, resultChars: 900, picturesEvery: 4 });
  // 2. A long job that does not fit: old answers are shortened in a few batches, not a little in every request.
  const b = await chat({ id: 'long', turns: 1, steps: 60, resultChars: 5000 });
  console.log = quiet;
  console.log(`fits: ${a.reqs.length} requests, ${a.breaks.length} early changes ${JSON.stringify(a.breaks.map(x => x.what))}`);
  // Two newest pictures are kept: when a third arrives the oldest becomes a note (one change per new picture, never for text).
  assert.strictEqual(a.breaks.filter(x => /instructions|tool list/.test(x.what)).length, 0, 'instructions and tool list never change');
  assert(a.breaks.length <= 4, 'only the picture swap may change an early message: ' + JSON.stringify(a.breaks));
  console.log(`long: ${b.reqs.length} requests, ${b.breaks.length} early changes (${b.breaks.filter(x => x.k != null && x.of - x.k > 8).length} far back), largest request ${Math.max(...b.reqs.map(r => r.length))} chars`);
  // (the very last request may drop the tools: the model here keeps calling them after being asked to answer)
  assert.strictEqual(b.breaks.filter(x => /instructions|tool list/.test(x.what) && x.i < b.reqs.length - 1).length, 0, 'instructions and tool list never change');
  // A change near the end costs little (the engine reads a few messages again); a change far back costs a lot.
  const deep = b.breaks.filter(x => x.k != null && x.of - x.k > 8);
  assert(deep.length <= Math.ceil(b.reqs.length / 5), `old answers are shortened in batches: ${deep.length} far-back changes in ${b.reqs.length} requests`);
  // The three newest tool answers are always whole (up to the arrival cap).
  for (const r of b.reqs) {
    const tools = JSON.parse(r).messages.filter(m => m.role === 'tool').slice(-3);
    for (const t of tools) assert(/END \d+/.test(typeof t.content === 'string' ? t.content : JSON.stringify(t.content)), 'a newest answer lost its end');
  }
  console.log('T47 STABLE START TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
if (process.env.DEBUG_STABLE) module.exports = { chat };
