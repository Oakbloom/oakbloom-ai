// The graphics driver resets the card in the middle of an answer: does the Core bring the answer anyway? (2.32.7)
// node card_reset_test.js [path to app/core]   - fake engine on 9944, Core on 3094, everything in a temp folder
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawn } = require('child_process');
const CORE = process.argv[2] || path.join(__dirname, '..', 'app', 'core'), T = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-reset-')), M = 'test/Big-GGUF:Q4';
fs.mkdirSync(path.join(T, 'data')); fs.mkdirSync(path.join(T, 'logs'));
const INI = path.join(T, 'data', 'models.ini'), LOG = path.join(T, 'logs', 'engine.log'), SMALL = `[${M}]\nbatch-size = 512\nubatch-size = 512\nctx-size = 32768\nparallel = 1\n`;
let plan = [], asked = 0, status = 'loaded';
const sse = (res, rows) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const r of rows) res.write(`data: ${JSON.stringify(r)}\n\n`); };
const text = t => ({ choices: [{ delta: { content: t } }] });
const eng = http.createServer((q, res) => {
  let b = ''; q.on('data', d => b += d); q.on('end', () => {
    const json = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (q.url.startsWith('/models') || q.url.startsWith('/v1/models')) return json(200, { data: [{ id: M, status: { value: status } }] });
    if (!q.url.startsWith('/v1/chat/completions')) return json(200, { status: 'ok' });
    const body = JSON.parse(b);
    if (/You name chats/.test(body.messages[0].content)) return sse(res, [text('A title')]), res.end();
    asked++;
    const step = plan.shift() || 'ok';
    if (step === 'ok') { sse(res, [text('The whole answer.'), { choices: [{ delta: {}, finish_reason: 'stop' }] }]); return res.end('data: [DONE]\n\n'); }
    if (step === 'lost-event') { sse(res, [text('Half an ans'), { error: { message: 'decode() failed: vk::Device::getFenceStatus: ErrorDeviceLost' } }]); return res.end(); }
    if (step === 'cut') { sse(res, [text('Half an ans')]); return setTimeout(() => res.destroy(), 50); }
    return json(500, { error: { message: 'proxy error: Failed to read connection' } });
  });
});
const H = { 'Content-Type': 'application/json', 'x-oak-key': 'k'.repeat(64) }, B = 'http://127.0.0.1:3094';
async function run(name, { ini, log, steps }, check) {
  fs.writeFileSync(INI, ini); fs.writeFileSync(LOG, `srv load_model: loading model '${M}'\nsrv operator(): http client error: Failed to read connection\n` + (log ? 'ggml_vulkan: device lost on Vulkan0\ndecode() failed: ErrorDeviceLost\n' : ''));
  plan = steps; asked = 0;
  const c = await (await fetch(B + '/api/chats', { method: 'POST', headers: H, body: '{"title":"t"}' })).json();
  const out = await (await fetch(`${B}/api/chats/${c.id}/messages`, { method: 'POST', headers: H, body: JSON.stringify({ model: M, content: 'hi', webSearch: false, workspace: false }) })).text();
  const ev = out.split('\n\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
  let shown = ''; for (const e of ev) { if (e.type === 'text') shown += e.text; if (e.type === 'discard') shown = ''; }
  const err = (ev.find(e => e.type === 'error') || {}).message, st = ev.filter(e => e.type === 'status').map(e => e.text).join(' | ');
  console.log(`${name}: asked ${asked}, shown "${shown}", status "${st}", error "${err || ''}"`);
  check({ shown, err, st, asked, ini: fs.readFileSync(INI, 'utf8') });
}
eng.listen(9944, '127.0.0.1', () => {
  const core = spawn(process.execPath, [path.join(CORE, 'core.js')], { env: { ...process.env, OAK_TOKEN: 'k'.repeat(64), OAK_PORT: '3094', OAK_ROOT: T, OAK_DATA: path.join(T, 'data'), OAK_ENGINE_URL: 'http://127.0.0.1:9944', OAK_IDLE_MS: '999999' }, stdio: ['ignore', 'ignore', 'inherit'] });
  (async () => {
    for (let i = 0; i < 40; i++) { if (await fetch(B).then(() => true, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
    const good = r => { assert.equal(r.shown, 'The whole answer.'); assert(!r.err); assert.equal(r.asked, 2); };
    await run('first reset, big steps', { ini: `[${M}]\nflash-attn = on\n`, log: true, steps: ['lost-event'] }, r => { good(r); assert(/smaller steps/.test(r.st)); assert(/ubatch-size = 512/.test(r.ini)); });
    await run('reset with small steps', { ini: SMALL, log: true, steps: ['lost-event'] }, r => { good(r); assert(/Starting the model again/.test(r.st)); assert.equal(r.ini, SMALL); });
    await run('only a lost connection, the log says why', { ini: SMALL, log: true, steps: ['proxy'] }, good);
    await run('the answer is cut off', { ini: SMALL, log: true, steps: ['cut'] }, good);
    await run('reset twice', { ini: SMALL, log: true, steps: ['lost-event', 'proxy'] }, r => { assert(/stopped twice/.test(r.err)); assert.equal(r.asked, 2); });
    await run('a lost connection for another reason', { ini: SMALL, log: false, steps: ['proxy'] }, r => { assert(r.err && !/graphics card/.test(r.err)); assert.equal(r.asked, 1); });
    console.log('CARD RESET TESTS PASSED');
  })().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { core.kill(); eng.close(); eng.closeAllConnections(); setTimeout(() => fs.rmSync(T, { recursive: true, force: true }), 500); });
});
