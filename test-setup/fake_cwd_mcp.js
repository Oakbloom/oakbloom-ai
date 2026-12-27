// A tiny MCP server over stdio that needs its own folder (2.101.1): like programs that read their files from
// the folder they are started in. It finds kb/notes.md only when started there, and says so in its name.
'use strict';
const fs = require('node:fs');
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const found = fs.existsSync('kb/notes.md');
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: found ? 'notes found' : 'notes missing', version: '1.0' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'get_server_instructions', description: 'Read the notes', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }] } });
  if (m.method === 'tools/call' && process.argv.includes('silent')) return;   // 2.102.1: like a program waiting for its window
  if (m.method === 'tools/call') return send({ jsonrpc: '2.0', id: m.id, result: found ? { content: [{ type: 'text', text: fs.readFileSync('kb/notes.md', 'utf8') }] } : { isError: true, content: [{ type: 'text', text: 'Unable to open notes file.' }] } });
  if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
