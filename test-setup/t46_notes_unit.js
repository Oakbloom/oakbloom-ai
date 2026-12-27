// 2.46 notes during a long job (36 steps with long reasoning) (idea from the Pi agent): when one answer's own steps no longer fit, the earlier steps are
// written down as notes (with every value) and sent instead, keeping the newest two steps.  node t46_notes_unit.js
'use strict';
const assert = require('assert');
const agent = require('../app/core/lib/agent.js');
(async () => {
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'Measure the bracket scan and build it as STEP.', data: {} });
  const def = n => ({ type: 'function', function: { name: n, description: 'x', parameters: { type: 'object', properties: { spot: { type: 'number' } } } } });
  const tools = { definitions: () => [def('cad__measure')], label: n => n,
    execute: async (n, a) => ({ ok: true, text: `measured spot ${a.spot}: bore ${(5 + a.spot / 10).toFixed(2)} mm\n` + 'detail line\n'.repeat(1000), summary: 'ok' }) };
  const connectors = { has: n => n.includes('__'), needsApproval: () => false, notes: () => [{ name: 'CAD' }], label: n => n, connectorOf: () => ({ name: 'CAD', tool: 'measure' }) };
  const reqs = []; let notesCalls = 0, step = 0;
  const llama = { streamChat: async ({ messages, onEvent }) => {
    const sys = String(messages[0].content);
    if (sys.startsWith('You write working notes')) {
      notesCalls++;
      const t = '## Goal\nBracket to STEP\n## Values found\n' + (String(messages[1].content).match(/bore [\d.]+ mm/g) || []).map(x => '- ' + x).join('\n') + '\n## Next steps\n1. build';
      onEvent({ type: 'text', text: t }); return { content: t, toolCalls: [], finishReason: 'stop', stats: {} };
    }
    reqs.push(messages);
    step++;
    const calls = step <= 36 ? [{ id: 'c' + step, name: 'cad__measure', arguments: JSON.stringify({ spot: step }) }] : [];
    return { content: calls.length ? `step ${step}: ` + 'my reasoning about this measurement. '.repeat(55) : 'Built it.', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
  } };
  const events = [];
  await agent.run({ llama, store, tools, connectors, chatId: 'n', model: 'm', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null });
  assert(notesCalls >= 1, 'notes were written');
  const last = reqs[reqs.length - 1];
  const notesMsg = last.find(m => m.role === 'assistant' && /My notes of the steps so far/.test(m.content || ''));
  assert(notesMsg, 'notes are in the request');
  assert(/bore 5\.10 mm/.test(notesMsg.content), 'an early value survives in the notes: ' + notesMsg.content.slice(0, 300));
  const toolMsgs = last.filter(m => m.role === 'tool');
  assert(toolMsgs.length < 36 && toolMsgs.length >= 2, 'older steps replaced: ' + toolMsgs.length);
  // every tool result still answers a tool call in the request (the engine refuses orphans)
  const ids = new Set(last.filter(m => m.tool_calls).flatMap(m => m.tool_calls.map(c => c.id)));
  assert(toolMsgs.every(m => ids.has(m.tool_call_id)), 'no orphan tool results');
  assert(events.some(e => e.type === 'status' && /Writing down/.test(e.text)), 'status shown');
  assert.strictEqual(stored.filter(r => r.role === 'tool').length, 36, 'the chat itself keeps every step');
  console.log(`NOTES TESTS PASSED (${notesCalls} notes, last request ${toolMsgs.length} tool results)`);
})().catch(e => { console.error(e); process.exit(1); });
