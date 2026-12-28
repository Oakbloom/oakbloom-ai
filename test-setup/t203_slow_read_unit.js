// 2.203: a slow engine that reads is not taken for a stuck one (lib/llama.js), and a stuck one still is.   node test-setup/t203_slow_read_unit.js
'use strict';
const assert = require('node:assert'), http = require('node:http'), cp = require('node:child_process');
if (!process.env.OAK_STALL_MS) {
  const { readingLimit } = require('../app/core/lib/llama.js');
  assert.strictEqual(readingLimit(0), 300000, 'not known yet'); assert.strictEqual(readingLimit(400), 90000, 'a graphics card: as before'); assert.strictEqual(readingLimit(17), 2000 * 2048 / 17, 'twice what a batch takes'); assert.strictEqual(readingLimit(1), 600000);
  const r = cp.spawnSync(process.execPath, [__filename], { env: { ...process.env, OAK_STALL_MS: '300' }, encoding: 'utf8', timeout: 30000 }); process.stdout.write(r.stdout + r.stderr); process.exit(r.status === 0 ? 0 : 1);
}
const send = (res, o) => res.write(`data: ${JSON.stringify(o)}\n\n`), wait = ms => new Promise(r => setTimeout(r, ms));
const srv = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; const say = JSON.parse(b).messages[0].content; res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  send(res, { choices: [{ delta: {} }], prompt_progress: { total: 100, processed: 0 } }); if (say === 'stuck') return;
  await wait(150); send(res, { choices: [{ delta: { content: 'Hi' } }] }); await wait(150); send(res, { choices: [{ delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 100, prompt_per_second: 17, predicted_n: 1, predicted_per_second: 5 } }); res.end('data: [DONE]\n\n'); });
srv.listen(0, '127.0.0.1', async () => {
  const c = require('../app/core/lib/llama.js').makeClient(`http://127.0.0.1:${srv.address().port}`), ask = content => c.streamChat({ model: 'm', messages: [{ role: 'user', content }], onEvent: () => {} });
  assert.strictEqual((await ask('hello')).content, 'Hi'); const e = await ask('stuck').then(() => null, x => x); assert(e && e.stalled, String(e)); assert.match(e.message, /went silent for 0 seconds/);
  console.log('T203 SLOW READING PASSED'); process.exit(0);
});
