// 2.44 test: an MCP server that works through a web page, like ScanRuler. It serves its page on 127.0.0.1:9946;
// the page connects only after the user clicks "Accept" once (kept in the page's storage, like ScanRuler's data note).
'use strict';
const http = require('node:http');
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
let connected = false, measured = 0;
const PAGE = `<!doctype html><html><body style="font:20px sans-serif;background:#f4f1ea;margin:0;padding:40px">
<h1>Page tool</h1><p id="s">Not connected</p><button id="ok" style="font-size:24px;padding:12px 30px">Accept</button>
<p>Typed: <input id="t" style="font-size:20px"></p><p>Measured: <b id="m">0</b></p>
<script>
const go = () => fetch('/hello' + location.hash.replace('#', '?'), { method: 'POST' }).then(() => { s.textContent = 'Connected'; ok.hidden = true; });
if (localStorage.accepted) go();
ok.onclick = () => { localStorage.accepted = 1; go(); };
setInterval(() => fetch('/count').then(r => r.text()).then(t => { m.textContent = t; }), 300);
</script></body></html>`;
http.createServer((req, res) => {
  if (req.url.startsWith('/hello') && /agent=9946:abcdefgh1234/.test(decodeURIComponent(req.url))) { connected = true; res.end('ok'); return; }
  if (req.url === '/count') { res.end(String(measured)); return; }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE);
}).listen(9946, '127.0.0.1');
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'pagetool', version: '0.1' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'pagetool_status', description: 'Is the page connected', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'pagetool_open', description: 'Open the page in the browser', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
    { name: 'measure', description: 'Measure the scan', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  ] } });
  if (m.method === 'tools/call') {
    const { name } = m.params;
    const text = t => send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: t }] } });
    if (name === 'pagetool_status') return text(JSON.stringify({ connected, backend: 'page', pair: 'Open http://127.0.0.1:9946/#agent=9946:abcdefgh1234 to pair.' }));
    if (name === 'pagetool_open') return text('opened the default browser (this must never happen in Oakbloom)');
    if (name === 'measure') { if (!connected) return send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'no page connected' }] } }); measured++; return text(`width 50.0 mm (measure ${measured})`); }
    return send({ jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'no such tool' } });
  }
  if (m.id != null) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
