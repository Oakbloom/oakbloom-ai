// A tiny MCP server over stdio for testing Oakbloom's connectors (2.37). Pretends to be a CAD program.
'use strict';
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
// 1x1 green PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const bodies = [];
process.stderr.write('fake cad ready\n');
console.log('this line is not JSON and must be ignored');
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fakecad', version: '0.1' }, instructions: 'Use execute with commands from list_commands.' } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'list_commands', description: 'List the CAD commands', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'execute', description: 'Run one CAD command', inputSchema: { $schema: 'x', type: 'object', properties: { command: { type: 'string' }, params: { type: 'object' } }, required: ['command'] } },
    { name: 'inspect_design', description: 'What is in the design', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'screenshot', description: 'Picture of the design', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  ] } });
  if (m.method === 'tools/call') {
    const { name, arguments: a } = m.params;
    if (name === 'execute') {
      if (a.command === 'fail') return send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'unknown command fail' }] } });
      if (a.command === 'slow') return setTimeout(() => send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Code executed successfully' }] } }), a.params.ms);   // 2.208
      bodies.push(a.command);
      return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `Created ${a.command} with ${JSON.stringify(a.params || {})}. Bodies: ${bodies.length}` }] } });
    }
    // 2.46: a long report (about 30,000 characters) whose key line is at the end, for the start + end + read_result test.
    if (name === 'inspect_design' && a && a.long) return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: Array.from({ length: 1000 }, (_, i) => `face ${i}: plane, area ${(i * 1.7).toFixed(1)} mm2`).join('\n') + '\nSUMMARY: two bores of 5.33 mm at x = -15 and x = 15' }] } });
    if (name === 'inspect_design') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `Design has ${bodies.length} bodies: ${bodies.join(', ')}` }] } });
    if (name === 'list_commands') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'solid.box, solid.extrude, sketch.rect' }] } });
    if (name === 'screenshot') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'image', data: PNG, mimeType: 'image/png' }] } });
    return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'no such tool' } });
  }
  if (m.id != null) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
