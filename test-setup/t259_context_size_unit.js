// 2.225: "Context size" in Setup → Model: where it is offered, what it writes, that the chat history really uses the room, that the engine lets go of
// the model so that it is loaded with the new size, and that a large context that cannot be loaded goes back to the standard one.
//   node test-setup/t259_context_size_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const wait = ms => new Promise(r => setTimeout(r, ms)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 't259-')), data = path.join(dir, 'data'), ini = path.join(data, 'models.ini');
fs.mkdirSync(data); process.env.OAK_DATA = data;
const setup = require('../app/core/lib/setup'), ctx = require('../app/core/lib/ctx'), { toModelMessages, CONTEXT_CHARS } = require('../app/core/lib/agent');
const G = 1024 ** 3, pc = (ram, card) => ({ ram: ram * G, gpu: { vendor: 'nvidia', vram: card * G } }), Q = setup.MODEL.id, U = setup.MODEL.uncensored.id, N = setup.GLIMMER.id;
const size = id => (setup.iniSections(fs.readFileSync(ini, 'utf8'))[id] || {})['ctx-size'];
let n = 0; const ok = t => { n++; console.log('ok:', t); };
(async () => {
  // Where it is offered
  for (const [h, id, want] of [[pc(62.6, 11.9), Q, true], [pc(63.4, 23.9), Q, true], [pc(63.4, 23.9), N, true], [pc(31.4, 8), setup.SMALL.id, false], [pc(31.4, 23.9), Q, false], [pc(63, 47), Q, false],
    [pc(63.4, 23.9), setup.GEMMA.id, false], [pc(62.6, 11.9), N, false], [null, Q, false], [{ error: 'x' }, Q, false]]) assert.strictEqual(!!setup.contextChoice(h, id, 0), want, JSON.stringify([h, id]));
  ok('offered only where there is room');
  fs.writeFileSync(ini, `[${setup.SMALL.id}]\r\nctx-size = 98304\r\n`); assert.deepStrictEqual(setup.contextChoice(pc(31, 8), setup.SMALL.id, 0), { size: 98304, standard: 65536, large: 131072 }); fs.rmSync(ini); ok('a size typed by hand is shown, also on a small computer');
  // The history
  const big = new Set([Q]); ctx.configure(data, id => big.has(id), id => id === N);
  for (const id of [Q, U]) ctx.learnOverflow(id, 300000, 100000, 131072);
  assert.strictEqual(ctx.historyChars(U, 15000, CONTEXT_CHARS), 78643, 'as before without the choice (a fifth of the context, which the engine gave by itself)');
  const room = ctx.historyChars(Q, 15000, CONTEXT_CHARS); assert(room === Math.floor(131072 * 0.85 * 3) - 15000, `${room}`);
  assert(/Context size/.test(ctx.hint(N)) && ctx.hint(Q) === ''); ok(`the chat may take ${room} characters instead of ${CONTEXT_CHARS}`);
  const rows = [{ id: 1, role: 'user', content: 'go', data: {} }]; for (let i = 0; i < 20; i++) rows.push({ id: 2 + i * 2, role: 'assistant', content: '', data: { toolCalls: [{ id: `c${i}`, name: 'x__y', arguments: '{}' }] } }, { id: 3 + i * 2, role: 'tool', content: `${i} `.repeat(10000).slice(0, 20000), data: { name: 'x__y', toolCallId: `c${i}` } });
  const kept = o => toModelMessages(rows, null, o).filter(m => m.role === 'tool' && m.content.length >= 11000).length, whole = o => toModelMessages(rows, null, o).filter(m => m.role === 'tool' && m.content.length === 20000).length;
  assert(kept({ budget: CONTEXT_CHARS }) < 8 && whole({ budget: Infinity }) === 0, 'standard'); assert.strictEqual(whole({ budget: 450000, wide: true }), 20); assert(kept({ budget: room, wide: true }) >= 6 && kept({ budget: room, wide: true }) > kept({ budget: CONTEXT_CHARS })); ok('long results stay whole for longer');

  // The choice in the real Core, with a stand-in for the engine
  const calls = []; let state = 'loaded', fail = 0;
  const engine = http.createServer((q, r) => { let d = ''; q.on('data', x => { d += x; }); q.on('end', () => {
    const send = (o, c = 200) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); }; if (!/^\/(v1\/)?models$/.test(q.url)) calls.push(`${q.method} ${q.url} ${d}`);
    if (q.url === '/models/unload') { state = 'unloaded'; return send({ success: true }); }
    if (q.url.startsWith('/props')) return send({ error: { message: 'model is not loaded' } }, 400);
    if (/chat\/completions/.test(q.url)) {
      if (fail && size(Q) === '131072') { fail++; return send({ error: { code: 500, message: 'model name=x failed to load' } }, 500); }
      r.writeHead(200, { 'Content-Type': 'text/event-stream' }); return r.end('data: {"choices":[{"delta":{"content":"Hello there."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    }
    send({ data: [{ id: Q, status: { value: state } }, { id: U, status: { value: 'unloaded' } }] });
  }); });
  await new Promise(r => engine.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'x', freeDisk: 9e11, ...pc(62.6, 11.9) }));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true })); fs.writeFileSync(ini, `[${Q}]\r\nctx-size = 65536\r\nspec-type = draft-mtp\r\n\r\n[${U}]\r\nctx-size = 65536\r\n`);
  const port = 30000 + process.pid % 9000, base = `http://127.0.0.1:${port}`, key = 'k'.repeat(64);
  const start = async () => { const c = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { stdio: 'ignore', env: { ...process.env, HOME: dir, OAK_ROOT: dir, OAK_PORT: String(port), OAK_TOKEN: key, OAK_TEST_HARDWARE: path.join(dir, 'hw.json'), OAK_ENGINE_URL: `http://127.0.0.1:${engine.address().port}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1' } });
    for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await wait(100); } } return c; };
  const api = (p, body) => fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'X-Oak-Key': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  let core = await start();
  try {
    const m = async () => (await (await api('/api/setup')).json()).model; assert.deepStrictEqual((await m()).context, { size: 65536, standard: 65536, large: 131072 }); ok('Setup gets the choice');
    for (const b of [{ id: Q, size: 262144 }, { id: 'x/y:z', size: 131072 }, { id: Q }, { id: setup.GEMMA.id, size: 131072 }]) assert.strictEqual((await api('/api/setup/context', b)).status, 400); assert.strictEqual(size(Q), '65536'); ok('nothing else is taken');
    calls.length = 0; assert.strictEqual((await api('/api/setup/context', { id: Q, size: 131072 })).status, 200);
    assert.deepStrictEqual([size(Q), size(U), setup.iniSections(fs.readFileSync(ini, 'utf8'))[Q]['spec-type']], ['131072', '131072', 'draft-mtp']); assert.strictEqual((await m()).context.size, 131072); ok('written for every version that is here, the rest of its settings stay');
    assert(calls.some(c => c.startsWith('POST /models/unload') && c.includes(Q)) && !calls.some(c => c.startsWith('POST /models/unload') && c.includes(U)), calls.join('\n')); ok('the loaded model is put away, so that the next question loads it anew');
    core.kill('SIGKILL'); await wait(300); core = await start(); await m(); await wait(1500); assert.deepStrictEqual([size(Q), size(U)], ['131072', '131072']); ok('still there after Oakbloom starts again');
    fail = 1; const chat = await (await api('/api/chats', {})).json(), r = await api(`/api/chats/${chat.id}/messages`, { text: 'hi', content: 'hi', message: 'hi' }), said = await r.text();
    assert(fail > 1, `the engine was asked: ${r.status} ${said.slice(0, 300)}`); assert.strictEqual(size(Q), '65536'); assert(/back to the standard size/.test(said) && /Hello there/.test(said), said.slice(0, 600)); ok('no room after all: back to the standard size, and the question is answered');
    assert.strictEqual((await api('/api/setup/context', { id: Q, size: 65536 })).status, 200); assert.deepStrictEqual([size(Q), size(U)], ['65536', '65536']); ok('and back');
    console.log(`t259_context_size_unit: ${n} passed`);
  } finally { core.kill('SIGKILL'); engine.closeAllConnections(); engine.close(); await wait(200); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
})().catch(e => { console.error(e); process.exit(1); });
