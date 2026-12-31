// 2.215: on Linux a pause after short messages gets empty comments of its own (WebKitGTK held back the question that waited for a yes).
'use strict';
const assert = require('node:assert'), http = require('node:http'), { openStream } = require('../app/core/lib/stream');
const wait = ms => new Promise(r => setTimeout(r, ms));
const run = async (linux, act) => {
  const srv = http.createServer((q, r) => { openStream(r, linux); act(r); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const got = [], t = Date.now(); let over = false;
  const req = http.get({ port: srv.address().port, host: '127.0.0.1' }, r => { r.on('data', d => got.push([Date.now() - t, String(d)])); r.on('end', () => { over = true; }); r.on('error', () => {}); });
  await wait(3000); const all = got.map(x => x[1]).join(''); req.destroy(); srv.close(); return { all, comments: got.filter(x => x[1].includes(': \n\n')).length, over };
};
(async () => {
  const ask = r => { for (const x of ['approved', 'step failed', 'step running', 'approve']) r.write(`data: ${x}\n\n`); };
  const [a, b, c, d] = await Promise.all([run(true, ask), run(false, ask),
    run(true, r => { let n = 0; const t = setInterval(() => { r.write('data: w\n\n'); if (++n === 100) { clearInterval(t); r.end(); } }, 20); }),   // an answer being written: no pause, no comments worth speaking of
    run(true, r => { ask(r); r.end('data: end\n\n'); })]);
  assert(a.comments >= 3 && a.comments <= 5, `soon, a little later, then every other second: ${a.comments}`); assert.strictEqual(a.all.replace(/: \n\n/g, ''), 'data: approved\n\ndata: step failed\n\ndata: step running\n\ndata: approve\n\n');
  assert.strictEqual(b.comments, 0, 'not on Windows'); assert(c.over && c.comments <= 8, `while text comes: ${c.comments}`); assert(d.over && d.comments === 0 && /data: end/.test(d.all));
  console.log('t239_stream_pause_unit: ok'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
