// A made-up program for context.js (MCP over stdio): twelve parts with long descriptions. The number asked for later is in the middle of each, where a
// result that was shortened to make room has lost it.
'use strict';
const send = m => process.stdout.write(JSON.stringify(m) + '\n'), PARTS = 12;
const bore = n => (5 + ((n * 37) % 61) / 4).toFixed(2);
function part(n) {
  let s = n * 7919; const r = k => { s = (s * 1103515245 + 12345) % 2147483648; return s % k; }, lines = [];
  for (let i = 0; i < 270; i++) lines.push(i === 90 ? `main bore: diameter ${bore(n)} mm, through` : `face ${i + 1}: ${['plane', 'cylinder', 'cone', 'fillet'][r(4)]}, area ${r(90000) / 100} mm2, at x ${r(20000) / 100} y ${r(20000) / 100}`);
  return `Part ${n} of ${PARTS}\n${lines.join('\n')}\nend of part ${n}`;
}
module.exports = { bore, part, PARTS };
if (require.main === module) require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line), ok = result => send({ jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'workshop', version: '1' } });
  if (m.method === 'tools/list') return ok({ tools: [{ name: 'part_details', description: `Everything about one part of the design (1 to ${PARTS})`, inputSchema: { type: 'object', properties: { number: { type: 'integer', description: 'The number of the part' } }, required: ['number'] }, annotations: { readOnlyHint: true } }] });
  if (m.method === 'tools/call') { const n = Number(m.params.arguments.number); return n >= 1 && n <= PARTS ? ok({ content: [{ type: 'text', text: part(n) }] }) : ok({ isError: true, content: [{ type: 'text', text: 'no such part' }] }); }
  if (m.id != null) ok({});
});
