// 2.203: the first question after a start, sent before the engine has said which models it has: the model that is there answers it,
// also on a computer whose own size would be another one.
// And what a program of the chat is told beside its own notes.
//   node test-setup/t203_first_unit.js
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const setup = require('../app/core/lib/setup'), Q = setup.MODEL.id, G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't203-first-')), data = path.join(dir, 'data'), key = 'k'.repeat(64), port = 21000 + process.pid % 9000;
fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true }));
const gpu = { name: 'Small card', vendor: 'intel', vram: 4 * G };
fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: 64 * G, gpu, gpus: [gpu], freeDisk: 900 * G }));
assert.notStrictEqual(setup.autoFor({ ram: 64 * G, gpu, gpus: [gpu] }).id, Q, 'a computer that would get another model by itself');
const asked = [];
const engine = http.createServer((q, r) => {
  let b = ''; q.on('data', d => { b += d; }).on('end', async () => {
    if (/chat\/completions/.test(q.url)) { asked.push(JSON.parse(b).model); r.writeHead(200, { 'Content-Type': 'text/event-stream' }); return r.end('data: {"choices":[{"delta":{"content":"Hello."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); }
    if (/models/.test(q.url)) await wait(1500);                       // slower than the question
    r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ data: [{ id: Q, status: { value: 'loaded' } }] }));
  });
});
(async () => {
  // days between two dates over the start of summer time
  if (process.platform === 'linux') {
    process.env.TZ = 'Europe/Stockholm'; const pc = require('../app/core/lib/computer').make({ dataDir: path.join(dir, 'pc') }).forChat('c', {});
    const d = new Date(), left = Math.round((Date.UTC(d.getFullYear() + 1, 5, 1) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);   // from today, at any time of the day
    for (const [c, want] of [[`echo $(( ($(date -d ${d.getFullYear() + 1}-06-01 +%s) - $(date +%s)) / 86400 ))`, left], ['echo $(( ($(date -d 2027-06-01 +%s) - $(date -d 2026-12-28 +%s)) / 86400 ))', 155], ['a=$(date -d "2027-06-01" +%s); b=$(date -d "2026-12-28" "+%s"); echo $(( (a - b) / 86400 ))', 155]]) {
      const a = { command: c }, q = await pc.question('run_command', a); if (q) pc.allow('run_command', a, q); const r = await pc.execute('run_command', a); assert(r.output.trim() === String(want), `${c}: ${r.text}`); }
    delete process.env.TZ;
  }
  // what one chat's program is told beside its own notes (a CAD program the user named that is not here)
  const m = require('../app/core/lib/mcp').make({ getConnectors: () => [{ id: 'f', name: 'Fake', command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, ask: 'never', notes: 'Steps.' }], log: () => {} });
  let c = await m.forChat('c', () => {}, { also: x => (x.id === 'f' ? ' Other.' : '') }); assert.strictEqual(c.notes()[0].guide, 'Steps. Other.');
  c = await m.forChat('d', () => {}, {}); assert.strictEqual(c.notes()[0].guide, 'Steps.'); if (m.stopAll) await m.stopAll();
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  const core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env: { ...process.env, HOME: dir, USERPROFILE: dir, OAK_ROOT: dir, OAK_DATA: data, OAK_PORT: String(port), OAK_TOKEN: key, OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_ENGINE_URL: `http://127.0.0.1:${engine.address().port}`, OAK_NO_AUTO_FULL: '1' }, stdio: 'ignore' });
  const call = (p, body) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-oak-key': key }, body: JSON.stringify(body) });
  try {
    let chat; for (let i = 0; i < 100 && !chat; i++) { try { chat = await (await call('/api/chats', {})).json(); } catch { await wait(50); } }
    const text = await (await call(`/api/chats/${chat.id}/messages`, { content: 'Hello' })).text();
    assert(!/is not installed/.test(text) && /Hello\./.test(text), text.slice(0, 600)); assert.strictEqual(asked[0], Q);
    console.log('T203 FIRST QUESTION PASSED');
  } finally { core.kill('SIGKILL'); engine.closeAllConnections(); engine.close(); await wait(200); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
