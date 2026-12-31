// 2.217: a computer that 2.216.0 set up while it took the Intel chip (37 GB) for the card, and while the engine did not say which options it knows (its
// CUDA files were not in Oakbloom's PATH yet): no settings for Qwen 4, so 4,096 tokens of chat. After the first start of this version its
// models.ini must be what a new setup writes. The real Core, a made-up computer and engine.   node test-setup/t247_after_wrong_card_unit.js   (Linux)
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't247-')); process.env.OAK_DATA = path.join(tmp, 'x');
const setup = require('../app/core/lib/setup'), engine = require('../app/core/lib/engine'), cards = require('../app/core/lib/cards'), G = 1024 ** 3, Q = setup.MODEL.id, wait = ms => new Promise(r => setTimeout(r, ms));
const chip = 'Intel(R) Graphics', nv = 'NVIDIA GeForce RTX 5090 Laptop GPU', gpus = cards.fromWindows({ gpus: [{ name: chip, vram: 37 * G }, { name: nv, vram: 24463 * 1048576 }] });
const hw = { ram: 63.4 * G, cpu: 'Test', gpus, gpu: gpus[0], freeDisk: 800 * G }, was = name => JSON.stringify({ hw: { ram: hw.ram, gpu: { name, vendor: 'intel', vram: 37 * G } } });
// A file as large as the real one (empty, takes no room), with a header that names the guessing layers.
function model(home) {
  const [repo, quant] = Q.split(':'), dir = path.join(home, '.cache/huggingface/hub', `models--${repo.replace('/', '--')}`, 'snapshots/abc'), str = s => { const n = Buffer.alloc(8); n.writeBigUInt64LE(BigInt(s.length)); return Buffer.concat([n, Buffer.from(s)]); };
  const u = (v, n = 4) => { const b = Buffer.alloc(n); if (n === 8) b.writeBigUInt64LE(BigInt(v)); else b.writeUInt32LE(v); return b; };
  fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, `Model-${quant}.gguf`);
  fs.writeFileSync(f, Buffer.concat([Buffer.from('GGUF'), u(3), u(0, 8), u(1, 8), str('qwen4moe.nextn_predict_layers'), u(4), u(1)])); fs.truncateSync(f, setup.MODEL.approxBytes);
}
const fake = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ data: [{ id: Q, status: { value: 'unloaded' } }] })); });
let port = 22000 + process.pid % 8000;
async function firstStart(name, { ini = '[*]\r\noffline = 1\r\n', hardware, settings = {} }) {
  const d = path.join(tmp, name), data = path.join(d, 'data'); fs.mkdirSync(data, { recursive: true }); model(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ welcomed: true, model: Q, ...settings })); fs.writeFileSync(path.join(data, 'models.ini'), ini); fs.writeFileSync(path.join(d, 'hw.json'), JSON.stringify(hw));
  if (hardware) fs.writeFileSync(path.join(data, 'hardware.json'), hardware);
  const env = { ...process.env, HOME: d, XDG_DATA_HOME: path.join(d, 'share'), OAK_ROOT: d, OAK_DATA: data, OAK_PORT: String(++port), OAK_TOKEN: 'k'.repeat(64), OAK_TEST_HARDWARE: path.join(d, 'hw.json'), OAK_ENGINE_URL: `http://127.0.0.1:${fake.address().port}`,
    OAK_ENGINE_OPTIONS: 'fitCtx,ngramMod,draftMtp,cacheRam,savedPoints', OAK_NO_AUTO_FULL: '1' };
  delete env.HF_HUB_CACHE; delete env.HF_HOME;
  const log = path.join(d, 'log'), out = fs.openSync(log, 'w'), core = spawn(process.execPath, [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', out, out] });
  const read = () => setup.iniSections(fs.readFileSync(path.join(data, 'models.ini'), 'utf8'));
  try {
    for (let i = 0; i < 100 && !(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).cardSet || []).includes(Q); i++) await wait(100);
    await wait(300); const s = await (await fetch(`http://127.0.0.1:${port}/api/setup`, { headers: { 'x-oak-key': 'k'.repeat(64) } })).json();
    let hwNow = {}; try { hwNow = JSON.parse(fs.readFileSync(path.join(data, 'hardware.json'), 'utf8')); } catch { /* shown below */ }
    return { ini: read(), card: s.hardware.gpu, saved: hwNow, log: fs.readFileSync(log, 'utf8') };
  } finally { core.kill('SIGKILL'); await wait(100); }
}
(async () => {
  if (process.platform !== 'linux') return console.log('T247 needs Linux');
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  // What a new setup on this card gives.
  const sup = { fitCtx: true, ngramMod: true, draftMtp: true, cacheRam: true, savedPoints: true }, str = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)]));
  const fresh = str(setup.presetFor(hw, Q, setup.MODEL.approxBytes, sup, true)), all = str(setup.globalPresetFor(hw, sup));
  assert.deepEqual(fresh, { 'ctx-size': '65536', 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3' });
  const later = `[*]\r\nfit-ctx = 32768\r\nspec-type = ngram-mod\r\noffline = 1\r\n\r\n[${Q}]\r\nspec-type = draft-mtp\r\nspec-draft-n-max = 3\r\n`, done = { mtpSet: [Q], tuneSet: [Q], moeRuleDropped: true, arcRulesDropped: true };
  const cases = { 'as the setup left it': { hardware: was(chip) }, 'after a restart of the computer': { hardware: was(chip), ini: later, settings: done }, 'without hardware.json': { ini: later, settings: done },
    'the chip has another name now': { hardware: was('Intel(R) UHD Graphics'), ini: later, settings: done } };
  for (const [name, c] of Object.entries(cases)) {
    const r = await firstStart(name.replace(/\W+/g, '-'), c), { offline, ...global } = r.ini['*'];
    assert.equal(r.card.name, nv, name); assert.deepEqual(r.ini[Q], fresh, `${name}\n${r.log}`); assert.deepEqual(global, all, name);   // no key for layers in either: the engine shares them out itself
    assert.equal(r.saved.hw.gpu.name, nv, `${name}\n${r.log}`); assert.equal(r.saved.notice, undefined, name); console.log(`ok: ${name}`);
  }
  // A context the user typed stays.
  const own = await firstStart('own', { hardware: was(chip), ini: later.replace('spec-type = draft', 'ctx-size = 100000\r\nspec-type = draft'), settings: done }); assert.equal(own.ini[Q]['ctx-size'], '100000'); console.log('ok: a context of the user\'s own');

  // An engine that gives no answer is asked again, not taken for one that knows nothing.
  const exe = path.join(tmp, 'llama'); fs.writeFileSync(exe, '#!/bin/sh\n[ -e "$0.ready" ] && echo "--ctx-size --fit-ctx draft-mtp build 12970"\n', { mode: 0o755 });
  engine.state.exe = exe; const st = fs.statSync(exe); engine.state.verified = { key: `${st.size}:${st.mtimeMs}`, ok: true };
  assert.equal((await engine.supports()).fitCtx, false); fs.writeFileSync(exe + '.ready', ''); assert.equal((await engine.supports()).fitCtx, true);
  // The self-test in plain words.
  const said = setup.plainError(400, '{"error":{"code":400,"message":"request (8111 tokens) exceeds the available context size (4096 tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":8111,"n_ctx":4096}}');
  assert.match(said, /4,096 tokens, about 3,070 words\. Restart the computer/); assert(!/[{}]/.test(said)); assert.equal(setup.plainError(500, '{"error":{"message":"out of memory"}}'), 'The engine answered: out of memory'); assert.equal(setup.plainError(502, 'x'), 'HTTP 502: x');
  fake.closeAllConnections(); fake.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log('T247 AFTER THE WRONG CARD PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
