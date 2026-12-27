// 2.111: messages of every size on the Core's open lines reach a real WebKitGTK view at once, not first when the next one comes.
//   xvfb-run -a node test-setup/t111_stream.js
'use strict';
const http = require('node:http'), path = require('node:path'), { spawn } = require('node:child_process');
const { openStream } = require('../app/core/lib/stream');
const sizes = [100, 4000, 8100, 8170, 8180, 8192, 8200, 8229, 9000, 9111, 12000, 14382, 16384, 16400, 20000, 24600, 33000, 40000, 65536, 70000, 200000];
const msg = n => `data: ${JSON.stringify('x'.repeat(n))}\n\n`;
const page = `<script>(async () => {
  const bad = []; let n = 0;
  const one = async (url, want) => {
    const c = new AbortController(), t = performance.now(), r = (await fetch(url, { signal: c.signal })).body.getReader(), d = new TextDecoder();
    let buf = '', got = 0, last = 0; const end = setTimeout(() => c.abort(), 1500);
    try { while (got < want) { const { value, done } = await r.read(); if (done) break; buf += d.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\\n\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); if (l.startsWith('data: ')) { JSON.parse(l.slice(6)); got++; last = performance.now() - t; } } } } catch {}
    clearTimeout(end); c.abort(); n++; if (got < want || last > 700) bad.push(url + ' ' + got + '/' + want + ' ' + Math.round(last) + ' ms');
  };
  const S = ${JSON.stringify(sizes)};
  for (let k = 0; k < S.length; k += 3) await Promise.all(S.slice(k, k + 3).map(s => one('/one?n=' + s, 1)));
  await Promise.all([one('/many?n=3000', 12), one('/many?n=150', 200), one('/two?n=14000', 2)]);
  document.title = 'DONE ' + n + ' lines; late: ' + JSON.stringify(bad);
})()</script>`;
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), n = Number(u.searchParams.get('n'));
  if (u.pathname === '/') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(page); }
  openStream(r); r.write(': open\n\n');
  if (u.pathname === '/one') setTimeout(() => r.write(msg(n)), 60);
  if (u.pathname === '/many') setTimeout(() => { for (let i = 0; i < (n === 150 ? 200 : 12); i++) r.write(msg(n)); }, 60);      // a chat opened again: all its events at once
  if (u.pathname === '/two') { setTimeout(() => r.write(msg(n)), 60); setTimeout(() => r.write(msg(n)), 85); }
});
srv.listen(0, '127.0.0.1', () => {
  const p = spawn('gjs', ['-m', path.join(__dirname, 't111_stream_host.js'), `http://127.0.0.1:${srv.address().port}/`], { env: { ...process.env, no_proxy: '127.0.0.1', NO_PROXY: '127.0.0.1' } });
  let out = ''; p.stdout.on('data', d => { out += d; }); const end = setTimeout(() => p.kill(), 50000);
  p.on('close', () => { clearTimeout(end); const ok = /DONE 24 lines; late: \[\]/.test(out); console.log(ok ? 'ok   messages of every size come at once\nall passed' : `FAIL ${out || 'no answer'}`); process.exit(ok ? 0 : 1); });
});
