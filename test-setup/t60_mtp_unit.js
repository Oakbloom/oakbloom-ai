// 2.60: a model file with its own guessing layers (MTP) gets spec-type = draft-mtp. node test-setup/t60_mtp_unit.js [app/core]
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawn } = require('child_process');
const core = path.resolve(process.argv[2] || path.join(__dirname, '../app/core'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-mtp-'));
process.env.OAK_DATA = path.join(tmp, 'unit');
fs.mkdirSync(process.env.OAK_DATA);
const gguf = require(path.join(core, 'lib/gguf.js')), setup = require(path.join(core, 'lib/setup.js')), up = require(path.join(core, 'lib/upgrade.js'));

// A small but real GGUF header: settings (string, number, array of strings, array of numbers) and tensor names.
function make(file, { kv = {}, tensors = [] } = {}) {
  const parts = [];
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); parts.push(b); };
  const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); parts.push(b); };
  const str = s => { const b = Buffer.from(s, 'utf8'); u64(b.length); parts.push(b); };
  const all = { 'general.architecture': 'qwen4moe', 'tokenizer.ggml.tokens': ['a', 'bb', 'ccc'], 'tokenizer.ggml.scores': [0.5, 1.5], 'qwen4moe.block_count': 40, ...kv };
  parts.push(Buffer.from('GGUF')); u32(3); u64(tensors.length + 1); u64(Object.keys(all).length);
  for (const [k, v] of Object.entries(all)) {
    str(k);
    if (typeof v === 'string') { u32(8); str(v); }
    else if (Array.isArray(v) && typeof v[0] === 'string') { u32(9); u32(8); u64(v.length); v.forEach(str); }
    else if (Array.isArray(v)) { u32(9); u32(6); u64(v.length); for (const x of v) { const b = Buffer.alloc(4); b.writeFloatLE(x); parts.push(b); } }
    else { u32(4); u32(v); }
  }
  for (const t of ['token_embd.weight', ...tensors]) { str(t); u32(2); u64(4096); u64(1000); u32(12); u64(0); }
  parts.push(Buffer.alloc(64));   // stands in for the weights
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat(parts));
}

// 1. Reading the header.
const f = n => path.join(tmp, 'files', n);
make(f('key.gguf'), { kv: { 'qwen4moe.nextn_predict_layers': 1 } });
make(f('tensor.gguf'), { tensors: ['blk.40.nextn.eh_proj.weight'] });
make(f('zero.gguf'), { kv: { 'qwen4moe.nextn_predict_layers': 0 } });
make(f('plain.gguf'), { tensors: ['blk.0.attn_q.weight'] });
fs.writeFileSync(f('junk.gguf'), 'not a model');
fs.writeFileSync(f('cut.gguf'), fs.readFileSync(f('key.gguf')).subarray(0, 60));
const h = gguf.header(f('key.gguf'));
assert.equal(h.meta['general.architecture'], 'qwen4moe'); assert.deepEqual(h.meta['tokenizer.ggml.tokens'], { array: 3 }); assert.equal(h.meta['qwen4moe.block_count'], 40);
assert.deepEqual(['key', 'tensor', 'zero', 'plain', 'junk', 'cut'].map(n => gguf.hasMtp(f(`${n}.gguf`))), [true, true, false, false, false, false]);
assert.equal(gguf.hasMtp(f('missing.gguf')), false);

// 2. The settings: only with the file's layers AND an engine that knows draft-mtp; on the card or partly off it.
const G = 1024 ** 3, arc = { ram: 64 * G, gpu: { name: 'Intel Arc B580', vendor: 'intel', vram: 12 * G } }, Q5 = 'unsloth/Qwen4-35B-A3B-GGUF:Q5_K_M';
const sup = { fitCtx: true, ngramMod: true, draftMtp: true };
assert.deepEqual(setup.presetFor(arc, Q5, 43.3e9, sup, true), { 'ctx-size': 65536, 'spec-type': 'draft-mtp', 'spec-draft-n-max': 3 });
assert.deepEqual(setup.presetFor(arc, Q5, 43.3e9, sup, false), { 'ctx-size': 65536, 'spec-type': 'none' });
assert.deepEqual(setup.presetFor(arc, Q5, 43.3e9, { ...sup, draftMtp: false }, true), { 'ctx-size': 65536, 'spec-type': 'none' });
assert.deepEqual(setup.presetFor(arc, 'x/small-GGUF:Q4_0', 5e9, sup, true), { 'spec-type': 'draft-mtp', 'spec-draft-n-max': 3 });
assert.deepEqual(setup.presetFor(arc, 'x/small-GGUF:Q4_0', 5e9, sup), {});

// 3. Other hardware later: the MTP keys stay (they do not depend on the card).
const u = up.make({ setup, dataDir: process.env.OAK_DATA });
setup.ensurePreset(Q5, setup.presetFor(arc, Q5, 43.3e9, sup, true));
const o = { ids: [Q5], bytesOf: () => 43.3e9, model: Q5, sup, mtpOf: () => true };
u.check({ hw: arc, ...o });
u.check({ hw: { ...arc, gpu: { name: 'Big', vendor: 'nvidia', vram: 48 * G } }, ...o });
assert.deepEqual(setup.iniSections(setup.readIni())[Q5], { 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3' });

// 4. The Core at start-up: models already downloaded get it once; "none" from Oakbloom's own rule is replaced,
// another value stays; a model without the layers is left alone; an engine without draft-mtp changes nothing.
const runCore = (home, data, options) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, [path.join(core, 'core.js')], { cwd: core, env: { ...process.env, HOME: home, USERPROFILE: home, OAK_DATA: data,
    OAK_PORT: String(3600 + Math.floor(Math.random() * 300)), OAK_TOKEN: 'b'.repeat(64), OAK_ENGINE_URL: 'http://127.0.0.1:9', OAK_ENGINE_OPTIONS: options } });
  let out = '';
  const done = () => { clearTimeout(t); p.kill(); resolve(out); };
  const t = setTimeout(done, 15000);
  p.stdout.on('data', d => { out += d; if (/\[engine\] not started|engine at .* does not answer/.test(out)) setTimeout(done, 300); });
  p.stderr.on('data', d => { out += d; });
  p.on('error', reject);
});
const hub = home => path.join(home, '.cache', 'huggingface', 'hub');
const plant = (home, repo, name, opts) => make(path.join(hub(home), `models--${repo.replace('/', '--')}`, 'snapshots', 'abc', name), opts);
(async () => {
  const home = path.join(tmp, 'home'), data = path.join(tmp, 'data');
  fs.mkdirSync(data, { recursive: true });
  const ini = path.join(data, 'models.ini');
  const G4 = 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', OWN = 'someone/Mtp-Model-GGUF:Q4_K_M', OLD = setup.MODEL.id;
  plant(home, 'unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q5_K_M/Qwen4-35B-A3B-UD-Q5_K_M-00001-of-00002.gguf', { kv: { 'qwen4moe.nextn_predict_layers': 1 } });
  plant(home, 'unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q5_K_M/Qwen4-35B-A3B-UD-Q5_K_M-00002-of-00002.gguf', {});
  plant(home, 'unsloth/Qwen4-35B-A3B-GGUF', 'mmproj-F16.gguf', {});
  plant(home, 'ggml-org/gemma-4-12B-it-GGUF', 'gemma-4-12B-it-Q4_0.gguf', {});
  plant(home, 'someone/Mtp-Model-GGUF', 'Mtp-Model-Q4_K_M.gguf', { tensors: ['blk.30.nextn.enorm.weight'] });
  plant(home, 'unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf', { kv: { 'qwen4moe.nextn_predict_layers': 1 } });
  fs.writeFileSync(ini, `[*]\r\nfit-ctx = 32768\r\n\r\n[${OLD}]\r\nspec-type = draft-mtp\r\nspec-draft-n-max = 2\r\n\r\n[${Q5}]\r\nctx-size = 32768\r\nspec-type = none\r\n\r\n[${OWN}]\r\nspec-type = ngram-mod\r\n`);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ model: G4 }));

  let log = await runCore(home, data, 'fitCtx,ngramMod');   // an engine that does not know draft-mtp
  assert.equal(setup.iniSections(fs.readFileSync(ini, 'utf8'))[Q5]['spec-type'], 'none', 'no draft-mtp without engine support');
  assert.match(log, /Qwen4-35B-A3B-GGUF:Q4_K_M: spec-draft-n-max = 3, ctx-size = 65536/);   // 2.85, once, whatever the engine knows

  log = await runCore(home, data, 'fitCtx,ngramMod,draftMtp');
  let s = setup.iniSections(fs.readFileSync(ini, 'utf8'));
  assert.deepEqual(s[Q5], { 'ctx-size': '65536', 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3' }, log);   // 2.85: 32k -> 65k (bigger than the card)
  assert.deepEqual(s[OLD], { 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3', 'ctx-size': '65536' }, '2.85: Oakbloom\'s own 2 -> 3, missing ctx-size added for the one model');
  assert.deepEqual(s[OWN], { 'spec-type': 'ngram-mod' }, 'the user\'s own value stays (and no ctx-size: not one of Oakbloom\'s models)');
  assert.equal(s[G4], undefined, 'no layers, no section');
  assert.match(log, /Qwen4-35B-A3B-GGUF:Q5_K_M: the model file has its own guessing layers/);
  const set = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).mtpSet.sort();
  assert.deepEqual(set, [OWN, Q5, OLD].sort());
  assert.ok(!/spec-draft-n-max = 3, ctx-size/.test(log), 'the 2.85 move happens once');

  // The engine refused it once and healing wrote "none": that stays at the next start.
  const txt = fs.readFileSync(ini, 'utf8').replace(/spec-type = draft-mtp/, 'spec-type = none');
  fs.writeFileSync(ini, txt);
  await runCore(home, data, 'fitCtx,ngramMod,draftMtp');
  assert.equal(fs.readFileSync(ini, 'utf8'), txt, 'once per model');
  console.log('t60_mtp_unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
