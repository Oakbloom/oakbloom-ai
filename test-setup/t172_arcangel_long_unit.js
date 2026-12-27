// 2.171: ArcAngel for a long time: hundreds of questions, stops, too long texts, other models and unloads at random, with
// stand-ins for both engines that notice when both hold the graphics card.  node test-setup/t172_arcangel_long_unit.js [seconds] [seed]
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
if (process.platform !== 'linux') { console.log('skipped: Linux only'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-arcl-')), G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), port = Number(process.env.PORT0) || 19955;
Object.assign(process.env, { OAK_ARC_PORT: String(port), OAK_ONEAPI: path.join(tmp, 'oneapi'), OAK_ARC_IDLE_MS: '700', OAK_ARC_START_MS: '15000' }); fs.mkdirSync(process.env.OAK_ONEAPI); fs.writeFileSync(path.join(process.env.OAK_ONEAPI, 'setvars.sh'), '');
const lib = require('../app/core/lib/arcangel'), Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', SECS = Number(process.argv[2]) || 25; let seed = Number(process.argv[3]) || 1; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
(async () => {
  const root = path.join(tmp, 'root'), pidFile = path.join(root, 'arcangel.pid'), faults = [], count = {}; let busy = 0, loaded = '';
  const arcAlive = () => { let n = 0; for (const p of fs.readdirSync('/proc')) if (/^\d+$/.test(p)) try { if (fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(root + '/arcangel/')) n++; } catch { /* gone */ } return n; };
  const llama = http.createServer((q, r) => { let d = ''; q.on('data', x => { d += x; }); q.on('end', async () => {
    const send = o => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/models/unload')) { if (busy) faults.push('unloaded while llama.cpp writes'); loaded = ''; return send({}); }
    if (/chat/.test(q.url)) { busy++; loaded = JSON.parse(d).model; if (arcAlive()) faults.push('llama.cpp loads while ArcAngel is there'); r.setHeader('Content-Type', 'text/event-stream'); for (let i = 0; i < 5; i++) { r.write('data: {"choices":[{"delta":{"content":"L"}}]}\n\n'); await wait(10); if (arcAlive()) faults.push('ArcAngel starts while llama.cpp writes'); } r.end('data: [DONE]\n\n'); busy--; return; }
    send({ data: [Q, 'other/Model'].map(id => ({ id, status: { value: loaded === id ? 'loaded' : 'unloaded' } })) });
  }); }); await new Promise(ok => llama.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${llama.address().port}`, home = path.join(root, 'arcangel', lib.COMMIT.slice(0, 12)), model = path.join(tmp, 'm.gguf'), said = []; fs.writeFileSync(model, 'x');
  for (const d of ['build', 'server/.venv/bin']) fs.mkdirSync(path.join(home, d), { recursive: true }); fs.writeFileSync(path.join(home, 'build/libinkling.so'), ''); fs.writeFileSync(path.join(home, 'oakbloom.json'), '{"chip":"bmg_g21"}'); fs.copyFileSync(path.join(__dirname, 'fake_arcangel.py'), path.join(home, 'server/inkling_server.py')); fs.writeFileSync(path.join(home, 'server/.venv/bin/python'), '#!/bin/sh\nexec python3 "$@"\n', { mode: 0o755 });
  const arc = lib.make({ root, logDir: path.join(tmp, 'logs'), base, files: id => (id === Q ? { model } : null), on: () => true, hw: () => ({ ram: 62.6 * G, gpu: { vendor: 'intel', device: '0xe20b', vram: 11.93 * G } }), log: t => said.push(t) }); arc.install();
  process.on('unhandledRejection', e => faults.push(`unhandled: ${e && e.stack}`));
  const post = (b, signal) => fetch(`${base}/v1/chat/completions`, { method: 'POST', signal, body: JSON.stringify({ model: Q, stream: true, ...b }) }), user = c => [{ role: 'user', content: c }];
  const text = async r => [...(await r.text()).matchAll(/^data: (\{.*)$/gm)].map(m => ((JSON.parse(m[1]).choices[0] || {}).delta || {}).content || '').join('');
  const HELLO = 'Hello from ArcAngel.', eq = (a, b, what) => { if (a !== b) faults.push(`${what}: ${JSON.stringify(a).slice(0, 200)}`); };
  const does = {
    ask: async () => eq(await text(await post({ messages: user('hi') })), HELLO, 'an answer'),
    whole: async () => eq((await (await post({ messages: user('hi'), stream: false })).json()).choices[0].message.content, HELLO, 'a whole answer'),
    long: async () => eq((await (await post({ messages: user('arc:big') })).json()).error.type, 'exceed_context_size_error', 'too long'),
    stop: async () => { const c = new AbortController(); setTimeout(() => c.abort(), rnd() * 500); try { await text(await post({ messages: user('arc:long') }, c.signal)); faults.push('Stop was not heard'); } catch (e) { if (!c.signal.aborted) faults.push(`before Stop: ${e}`); } },
    other: async () => eq(await text(await post({ model: 'other/Model', messages: user('hi') })), 'LLLLL', 'another model'),
    schema: async () => eq(await text(await post({ messages: user('hi'), response_format: { type: 'json_schema' } })), 'LLLLL', 'a schema'),
    rest: async () => wait(1100),                         // longer than the idle time
    look: async () => { for (const p of ['/v1/models', `/slots?model=${encodeURIComponent(Q)}`, `/props?model=${encodeURIComponent(Q)}`]) await (await fetch(base + p)).text(); },
  };
  const names = ['ask', 'ask', 'ask', 'whole', 'long', 'stop', 'stop', 'other', 'schema', 'rest', 'look'], end = Date.now() + SECS * 1000, fds = () => fs.readdirSync('/proc/self/fd').length; let fd0 = 0, most = 0;
  const watch = setInterval(() => { most = Math.max(most, arcAlive()); }, 40);
  try {
    await does.ask(); fd0 = fds();
    const worker = async n => { while (Date.now() < end && !faults.length) { const w = names[Math.floor(rnd() * names.length)]; count[w] = (count[w] || 0) + 1; let t; await Promise.race([does[w](), new Promise(ok => { t = setTimeout(() => ok(faults.push(`${w} hangs`)), 20000); })]); clearTimeout(t); if (n) await wait(rnd() * 300); } };
    await Promise.all([0, 1, 2].map(worker)); console.log('done:', JSON.stringify(count), 'starts:', said.filter(t => /running on/.test(t)).length);
    await wait(1500); assert.deepEqual(faults, []); assert(!arc.status().failed, arc.status().failed); assert.equal(arcAlive(), 0, 'rests after the idle time'); assert(!fs.existsSync(pidFile)); assert(fds() <= fd0 + 12, `open files: ${fd0} -> ${fds()}`); assert(most <= 1 || process.env.LOOSE, `${most} ArcAngels at once`);
    await does.ask(); assert.deepEqual(faults, []); console.log('t172 passed');
  } catch (e) { console.error(e, said.slice(-15).join('\n')); process.exitCode = 1; }
  clearInterval(watch); await arc.stop(); llama.close(); llama.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 100);
})();
