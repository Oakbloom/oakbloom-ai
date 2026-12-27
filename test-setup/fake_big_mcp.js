// A made-up program with very many tools, for testing Oakbloom with programs written for big models (2.101).
// FAKE_BIG_TOOLS = how many (default 120). Its last tool is its own guidance, a long text, as such programs have.
'use strict';
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const N = Number(process.env.FAKE_BIG_TOOLS) || 120;
const verbs = ['fit', 'create', 'delete', 'measure', 'export', 'align', 'trim', 'extrude', 'mirror', 'offset', 'select', 'list'];
const nouns = ['plane', 'cylinder', 'sphere', 'cone', 'sketch', 'surface', 'mesh', 'curve', 'solid', 'section'];
const tools = [];
for (const v of verbs) for (const n of nouns) if (tools.length < N - 1) tools.push({ name: `${v}_${n}`,
  description: `${v[0].toUpperCase() + v.slice(1)} a ${n} in the open project. ` + `Details about how ${v} works on a ${n}, with its special cases. `.repeat(4),
  inputSchema: { type: 'object', properties: {
    name: { type: 'string', description: `Name of the ${n}. ` + 'More about names. '.repeat(3) },
    tolerance: { type: 'number', description: 'Largest distance allowed, in mm. '.repeat(3) },
    mode: { type: 'string', enum: ['auto', 'manual'], description: 'How it is done. '.repeat(3) },
    points: { type: 'array', items: { type: 'number' }, description: 'Coordinates. '.repeat(3) } }, required: ['name'] },
  annotations: /^(measure|list|select)/.test(v) ? { readOnlyHint: true } : undefined });
tools.push({ name: 'get_reconstruction_guidance', description: 'Read how to rebuild a part with this program, by topic. Call this before you start.',
  inputSchema: { type: 'object', properties: { topic: { type: 'string' } } }, annotations: { readOnlyHint: true } });
const calls = [];
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fakebig', version: '1.0' }, instructions: 'Call get_reconstruction_guidance first.' } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools } });
  if (m.method === 'tools/call') {
    const { name, arguments: a } = m.params;
    if (name === 'get_reconstruction_guidance') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `GUIDANCE ${(a && a.topic) || 'overview'}\n` + Array.from({ length: 120 }, (_, i) => `Rule ${i}: fit the big faces first, then the small ones; check the deviation after each step.`).join('\n') + '\nEND OF GUIDANCE' }] } });
    if (!tools.some(t => t.name === name)) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'no such tool' } });
    calls.push(name);
    return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `${name} done with ${JSON.stringify(a || {})}. Calls so far: ${calls.length}` }] } });
  }
  if (m.id != null) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
