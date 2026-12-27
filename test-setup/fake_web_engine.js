// A tiny made-up engine in Node (no Python needed, so it runs on the test PCs): it follows the steps written in the
// message, "web test [[tool, args], ...]", as fake_llama.py does. A number "@Name" is looked up in what the tools gave.
//   node fake_web_engine.js <port> <model id>
'use strict';
const http = require('node:http');
const [port, model] = [Number(process.argv[2]), process.argv[3]];
http.createServer(async (q, r) => {
  let raw = ''; for await (const c of q) raw += c;
  const json = (o, code = 200) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (q.method === 'GET') {
    if (q.url === '/health') return json({ status: 'ok' });
    if (q.url.startsWith('/models/sse')) { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); return; }
    if (/^(\/v1)?\/models/.test(q.url)) return json({ data: [{ id: model, status: { value: 'loaded' } }] });
    if (q.url.startsWith('/props')) return json({ default_generation_settings: { n_ctx: 32768 }, chat_template: '', chat_template_caps: {} });
    return json({}, 404);
  }
  if (!q.url.endsWith('/chat/completions')) return json({});
  const b = JSON.parse(raw), text = m => String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''));
  if (!b.stream) return json({ choices: [{ message: { role: 'assistant', content: 'Test' } }] });
  r.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (delta, finish = null) => r.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  const at = b.messages.findLastIndex(m => m.role === 'user' && /web test \[/.test(text(m)));
  const done = b.messages.slice(at).filter(m => m.role === 'tool').map(text);
  let step = null;
  if (at >= 0 && b.tools) { const t = text(b.messages[at]), from = t.indexOf('web test [') + 9, end = t.lastIndexOf(']]') + 2; step = JSON.parse(t.slice(from, end))[done.length]; }
  if (step) {
    const args = { ...step[1] };
    if (typeof args.n === 'string') { const want = args.n.slice(1).toLowerCase(); let n = 9999; for (const t of [...b.messages.filter(m => m.role === 'tool').map(text)].reverse()) { const h = [...t.matchAll(/\[(\d+) ([^\]]*)\]/g)].find(x => x[2].toLowerCase().includes(want)); if (h) { n = Number(h[1]); break; } } args.n = n; }
    send({ tool_calls: [{ index: 0, id: 'w' + Date.now(), type: 'function', function: { name: step[0], arguments: JSON.stringify(args) } }] }); send({}, 'tool_calls');
  } else { send({ content: at >= 0 ? `WEB-DONE ${done.length}` : 'Hello.' }); send({}, 'stop'); }
  r.end('data: [DONE]\n\n');
}).listen(port, '127.0.0.1');
