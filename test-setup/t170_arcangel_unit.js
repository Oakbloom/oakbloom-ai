// 2.170: ArcAngel next to llama.cpp (lib/arcangel.js), with stand-ins for both.  node test-setup/t170_arcangel_unit.js   (Linux)
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), zlib = require('zlib');
if (process.platform !== 'linux') { console.log('skipped: Linux only'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-arc-')), G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms));
const broken = path.join(tmp, 'broken'), arcLog = path.join(tmp, 'arc.jsonl');
Object.assign(process.env, { OAK_ARC_PORT: '19935', OAK_ONEAPI: path.join(tmp, 'oneapi'), OAK_ARC_IDLE_MS: '1500', OAK_ARC_ALIVE_MS: '200', OAK_ARC_START_MS: '15000', FAKE_ARC_LOG: arcLog, FAKE_ARC_BROKEN: broken, OAK_TOKEN: 'secret' });
fs.mkdirSync(process.env.OAK_ONEAPI); fs.writeFileSync(path.join(process.env.OAK_ONEAPI, 'setvars.sh'), '');
const lib = require('../app/core/lib/arcangel'), Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', B580 = { ram: 62.6 * G, gpu: { vendor: 'intel', device: '0xe20b', vram: 11.93 * G } };

// Who gets it.
if (process.arch === 'x64') assert(lib.supported(B580));
for (const h of [null, {}, { ...B580, ram: 32 * G }, { ...B580, gpu: { ...B580.gpu, vendor: 'nvidia' } }, { ...B580, gpu: { ...B580.gpu, device: '0x56a0' } }, { ...B580, gpu: { ...B580.gpu, device: '0xe20c', vram: 10 * G } }]) assert(!lib.supported(h), JSON.stringify(h));
// What it cannot do goes to llama.cpp.
for (const b of [{ presence_penalty: 1 }, { repeat_penalty: 1.1 }, { response_format: { type: 'json_schema' } }, { stop: ['x'] }, { grammar: 'x' }, { messages: [{ role: 'user', content: [{ type: 'input_audio' }] }] }]) assert(lib.beyond(b), JSON.stringify(b));
for (const b of [{ presence_penalty: 0, stop: [], repeat_penalty: 1 }, { tool_choice: 'required' }]) assert(!lib.beyond(b), JSON.stringify(b));
assert(lib.beyond({ tool_choice: 'required' }, true));

(async () => {
  // llama.cpp's stand-in
  const seen = []; let loaded = true;
  const llama = http.createServer((q, r) => {
    let d = ''; q.on('data', x => { d += x; }); q.on('end', () => {
      seen.push(`${q.method} ${q.url}`); const send = o => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(o)); };
      if (q.url.startsWith('/models/unload')) { loaded = false; return send({ success: true }); }
      if (/models/.test(q.url)) return send({ data: [{ id: Q, status: { value: loaded ? 'loaded' : 'unloaded' } }, { id: 'x/half-downloaded', status: { value: 'incomplete' } }] });
      if (/chat/.test(q.url)) { loaded = true; if (JSON.parse(d).stream) { r.setHeader('Content-Type', 'text/event-stream'); r.end('data: {"choices":[{"delta":{"content":"llama"}}]}\n\ndata: [DONE]\n\n'); } else send({ choices: [{ message: { content: 'llama' } }] }); return; }
      send({});
    });
  }); await new Promise(ok => llama.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${llama.address().port}`, root = path.join(tmp, 'root'), model = path.join(tmp, 'm.gguf'); fs.writeFileSync(model, 'x');
  let on = false, room = 65536; const said = [];
  const arc = lib.make({ root, logDir: path.join(tmp, 'logs'), base, files: id => (id === Q ? { model, mmproj: model } : null), on: () => on, size: () => room, hw: () => B580, log: t => said.push(t) });
  const home = path.join(root, 'arcangel', lib.COMMIT.slice(0, 12)), realFetch = globalThis.fetch;
  for (const d of ['build', 'server/.venv/bin']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, 'build/libinkling.so'), ''); fs.writeFileSync(path.join(home, 'oakbloom.json'), '{"chip":"bmg_g21"}'); fs.copyFileSync(path.join(__dirname, 'fake_arcangel.py'), path.join(home, 'server/inkling_server.py'));
  fs.writeFileSync(path.join(home, 'server/.venv/bin/python'), '#!/bin/sh\nexec python3 "$@"\n', { mode: 0o755 });
  arc.install();
  const post = (content, more = {}, o = {}) => fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(o.headers || {}) }, signal: o.signal, body: JSON.stringify({ model: Q, stream: true, messages: [{ role: 'user', content }], ...more }) });
  const read = async r => { const t = await r.text(); return { t, words: [...t.matchAll(/^data: (\{.*)$/gm)].map(m => JSON.parse(m[1])) }; };
  const say = async (...a) => { const r = await read(await post(...a)); return r.words.map(w => ((w.choices[0] || {}).delta || {}).content || '').join(''); };
  const HELLO = 'Hello from ArcAngel.', started = () => fs.readFileSync(arcLog, 'utf8').split('\n').filter(l => l.includes('"start"')).length;
  const ok = t => console.log('ok:', t);
  try {
    assert.equal(await say('hi'), 'llama'); assert(!fs.existsSync(arcLog)); ok('switched off: llama.cpp, nothing else started');
    on = true; seen.length = 0;
    const t1 = Date.now(), r = await read(await post('hi')); assert(Date.now() - t1 < 8000, 'a half downloaded model is not waited for'); assert.equal(r.words.map(w => w.choices[0].delta.content || '').join(''), HELLO);
    assert(seen.includes('POST /models/unload'), 'the card was emptied first'); assert(!seen.some(s => /chat/.test(s)));
    const end = r.words.find(w => w.timings); assert.deepEqual([end.timings.prompt_n, end.timings.cache_n, end.timings.predicted_per_second, end.timings.draft_n], [40, 60, 75.5, 8]); assert.equal(end.model, Q); assert(/\[DONE\]/.test(r.t)); ok('an answer by ArcAngel, with llama.cpp\'s numbers');
    const lines = fs.readFileSync(arcLog, 'utf8').trim().split('\n').map(JSON.parse), b = lines[1].body, s = lines[0];
    assert.deepEqual([b.min_p, b.top_k, b.temperature, b.top_p, b.max_tokens, 'model' in b], [0.05, 20, 1, 0.95, 65536, false]); assert.deepEqual(s.env, { Q4_KV: '16', Q4_CPU_IQ: '1', Q4_MARGIN_MB: '832' }); assert.equal(s.start[s.start.indexOf('--mmproj') + 1], model); ok('min_p, 16-bit memory; Oakbloom\'s own key is not handed on');
    for (const [h, code] of [[{}, 401], [{ Authorization: 'Bearer x' }, 401]]) assert.equal((await realFetch('http://127.0.0.1:19935/stats', { headers: h })).status, code); assert.equal((await realFetch('http://127.0.0.1:19935/v1/chat/completions', { method: 'POST', body: '{}' })).status, 401); ok('locked for others');
    assert.equal((await (await fetch(`${base}/v1/models`)).json()).data[0].status.value, 'loaded'); const pr = await (await fetch(`${base}/props?model=${encodeURIComponent(Q)}&autoload=false`)).json(); assert(pr.default_generation_settings.n_ctx === 65536 && pr.modalities.vision); ok('model list and properties');
    const two = await Promise.all([say('a'), say('b')]); assert.deepEqual(two, [HELLO, HELLO]);
    assert.equal((await (await post('hi', { stream: false })).json()).choices[0].message.content, HELLO); assert.equal(started(), 1); ok('two at once, not streamed, one start');
    const t = await read(await post('arc:tool')); assert(t.words.filter(w => !w.choices.length).length >= 2, 'signs of life'); assert(t.words.some(w => w.choices[0] && w.choices[0].delta.tool_calls)); ok('a tool call after silence, with signs of life');
    for (const stream of [true, false]) { const o = await post('arc:big', { stream }), j = await o.json(); assert.equal(o.status, 400); assert.deepEqual([j.error.type, j.error.n_prompt_tokens, j.error.n_ctx], ['exceed_context_size_error', 70000, 65536]); } assert(!arc.status().failed); ok('too long: said as llama.cpp says it');
    const cut = await fetch(`${base}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: Q, messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] }) }); assert.equal(cut.status, 400);
    const ctl = new AbortController(), l = await post('arc:long', {}, { signal: ctl.signal }), rd = l.body.getReader(); await rd.read(); ctl.abort(); await assert.rejects(async () => { for (;;) if ((await rd.read()).done) break; }); await wait(400); assert(/"gone"/.test(fs.readFileSync(arcLog, 'utf8'))); assert.equal(await say('after stop'), HELLO); assert(!arc.status().failed && started() === 1); ok('Stop: heard, no failure, next question works');
    // llama.cpp's turn: another program with a schema, and back
    const slow = post('arc:long').then(async x => { const rr = x.body.getReader(); let n = 0; while (!(await rr.read()).done) n++; return n; });
    await wait(300); assert.equal(await say('x', { response_format: { type: 'json_schema' } }), 'llama'); assert(await slow > 150, 'the running answer was finished first'); assert(!arc.status().running); assert.equal(await say('again'), HELLO); assert.equal(started(), 2); ok('llama.cpp gets the card after the running answer, and gives it back');
    { // 2.225: another context size chosen in Setup: started anew with it at the next question, once
      const had = started(), startsWith = () => { const s = fs.readFileSync(arcLog, 'utf8').trim().split('\n').map(JSON.parse).filter(l => l.start).pop().start; return s[s.indexOf('--n-ctx') + 1]; };
      room = 131072; assert.equal(await say('large'), HELLO); assert.equal(await say('again'), HELLO); assert.equal(started(), had + 1); assert.equal(startsWith(), '131072');
      assert.equal((await (await fetch(`${base}/props?model=${encodeURIComponent(Q)}&autoload=false`)).json()).default_generation_settings.n_ctx, 131072); assert.equal(JSON.parse(fs.readFileSync(arcLog, 'utf8').trim().split('\n').pop()).body.max_tokens, 131072);
      room = 65536; assert.equal(await say('standard'), HELLO); assert.equal(startsWith(), '65536'); ok('another context size: started anew with it'); }
    assert.equal(await say('x', { tool_choice: 'required' }), HELLO); assert.equal(await say('x', { tool_choice: 'required' }, { headers: { 'X-Oak-Strict': '1' } }), 'llama');
    assert.equal(await say('again'), HELLO); await fetch(`${base}/models/unload`, { method: 'POST', body: JSON.stringify({ model: Q }) }); assert(!arc.status().running); ok('unload stops it (pictures need the card)');
    // 2.205: ended in the middle of an answer (another program comes, Oakbloom closes): ArcAngel lets go of the answer first, its job on the card is not cut off.
    { const gone = () => fs.readFileSync(arcLog, 'utf8').split('"gone"').length, had = gone(), l = await post('arc:long'), rd = l.body.getReader(), t = Date.now(); await rd.read(); const end = assert.rejects(async () => { for (;;) if ((await rd.read()).done) break; });
      await arc.stop('test'); assert.equal(gone(), had + 1, 'the answer ended before the process did'); assert(Date.now() - t < 2500); await end; ok('ended in the middle of an answer: the answer first, then the process'); }
    assert.equal(await say('again'), HELLO); await wait(2300); assert(!arc.status().running && !fs.existsSync(path.join(root, 'arcangel.pid')) && !arc.status().failed); ok('rests when nothing is asked');
    // Failures
    let told = 0; const off = arc.onFail(() => told++), t0 = Date.now();
    assert.equal(await say('arc:error'), 'llama'); assert(/DEVICE_LOST/.test(arc.status().failed) && told === 1 && arc.failedSince(t0)); assert.equal(await say('hi'), 'llama'); ok('an error before the first word: llama.cpp answers the same question, and the next');
    arc.retry(); assert.equal(await say('hi'), HELLO); assert.equal(await say('arc:die'), 'llama'); assert(/card was lost/.test(arc.status().failed), arc.status().failed); ok('dead before the first word');
    arc.retry(); const h = await post('arc:half'); await assert.rejects(h.text(), /connection terminated/i); assert(/half way/.test(arc.status().failed), arc.status().failed); ok('dead in the middle: the error that makes the agent ask again');
    arc.retry(); assert.equal(await say('hi'), HELLO); process.kill(Number(fs.readFileSync(path.join(root, 'arcangel.pid'), 'utf8')), 'SIGKILL'); await wait(300); assert.equal(arc.status().failed, 'ArcAngel stopped by itself (SIGKILL)'); ok('killed: no unrelated line as the reason');
    arc.retry(); fs.writeFileSync(broken, ''); assert.equal(await say('hi'), 'llama'); assert(/only 3.0 GiB of VRAM/.test(arc.status().failed), arc.status().failed); fs.rmSync(broken); off(); ok('it does not start: said why');
    arc.retry(); const c2 = new AbortController(), p2 = post('hi', {}, { signal: c2.signal }); await wait(100); c2.abort(); const at = Date.now(); await assert.rejects(p2); assert(Date.now() - at < 200, 'Stop while it starts is heard at once'); assert.equal(await say('hi'), HELLO); assert(!arc.status().failed); ok('Stop while it starts');
    // Installing: packages (cancelled, then given), a wrong download
    const pk = path.join(tmp, 'pkexec'); process.env.OAK_PKEXEC = pk; fs.writeFileSync(pk, '#!/bin/sh\nexit 126\n', { mode: 0o755 }); process.env.OAK_ARC_MISSING = 'intel-ocloc'; const st = [], send = e => st.push(e.text);
    const src = http.createServer((q, a) => a.end(zlib.gzipSync('not it'))); await new Promise(o => src.listen(0, '127.0.0.1', o)); process.env.OAK_ARC_SOURCE = `http://127.0.0.1:${src.address().port}/`;
    await assert.rejects(arc.put({ send }), /password window was closed|Fedora only/); process.env.OAK_ARC_MISSING = '';
    await arc.put({ send }); assert(arc.installed(), 'already there: nothing done');
    fs.writeFileSync(path.join(home, 'oakbloom.json'), '{"chip":"other"}'); await assert.rejects(arc.put({ send }), /not the version that was tested/); assert(fs.existsSync(home) && !fs.existsSync(home + '.new')); src.close(); ok('a wrong download is refused, the old one stays');
    await arc.remove(); assert(!fs.existsSync(path.join(root, 'arcangel')) && !arc.takes(Q)); assert.equal(await say('hi'), 'llama'); ok('removed: llama.cpp');
    console.log('t170 passed');
  } catch (e) { console.error(e, said.join('\n')); process.exitCode = 1; }
  await arc.stop(); llama.close(); llama.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 100);
})();
