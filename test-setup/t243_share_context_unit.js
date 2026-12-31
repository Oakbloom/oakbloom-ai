// 2.216: /v1/models says how long the context is (context_length): what the running engine says, else its settings, else what it said last time;
// left out when nothing is known. An agent that got no number guessed 131,072 and its chat stopped at 81,344 tokens of 65,536.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const wait = ms => new Promise(r => setTimeout(r, ms)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't243-')), data = path.join(dir, 'data');
let n = 0;                                                    // what the engine says; 0: the model is not loaded
const engine = http.createServer((q, r) => {
  if (q.url.startsWith('/props')) { r.writeHead(n ? 200 : 400, { 'Content-Type': 'application/json' }); return r.end(n ? JSON.stringify({ default_generation_settings: { n_ctx: n } }) : '{"error":{"message":"model is not loaded"}}'); }
  r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ data: [{ id: 'm', status: { value: 'unloaded' } }] }));
});
(async () => {
  fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true, model: 'm', shareModel: true, shareKey: 'oak-test' }));
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  const port = 30000 + process.pid % 9000, base = `http://127.0.0.1:${port}`;
  const core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { stdio: 'ignore', env: { ...process.env, HOME: dir, OAK_ROOT: dir, OAK_DATA: data, OAK_PORT: String(port), OAK_TOKEN: 'k'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${engine.address().port}`, OAK_IDLE_MS: '99999999' } });
  const said = async () => (await (await fetch(`${base}/v1/models`, { headers: { Authorization: 'Bearer oak-test' } })).json()).data;
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await wait(100); } }
    const [m] = await said(); assert.deepStrictEqual(Object.keys(m), ['id', 'object', 'owned_by'], 'nothing is known: nothing is said');
    n = 65536; assert.strictEqual((await said())[0].context_length, 65536, 'the running engine');
    n = 0; assert.strictEqual((await said())[0].context_length, 65536, 'what it said last time');
    fs.appendFileSync(path.join(data, 'models.ini'), `\r\n[${m.id}]\r\nctx-size = 32768\r\n`); assert.strictEqual((await said())[0].context_length, 32768, 'the settings, before an earlier number');
    console.log('t243_share_context_unit: 4 passed');
  } finally { core.kill('SIGKILL'); engine.closeAllConnections(); engine.close(); await wait(200); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
})().catch(e => { console.error(e); process.exit(1); });
