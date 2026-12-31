// 2.28 unit test: global settings, the old Qwen4 rule migration, engine option detection.
const fs = require('fs'), path = require('path'), assert = require('assert');
const CORE = path.join(__dirname, '../app/core');
const D = fs.mkdtempSync(path.join(require('os').tmpdir(), 'oak28-'));
process.env.OAK_DATA = D;
const setup = require(path.join(CORE, 'lib/setup.js'));
const GiB = 1024 ** 3;
const arc = { ram: 32 * GiB, gpu: { vendor: 'intel', vram: 12 * GiB } }, nv = { ram: 32 * GiB, gpu: { vendor: 'nvidia', vram: 6 * GiB } };
// options the engine does not list are never written
assert.deepStrictEqual(setup.globalPresetFor(arc), {});
{ const both = { cacheRam: true, savedPoints: true }, half = { 'ctx-checkpoints': 16, 'cache-ram': 4096 };      // 2.216: less kept in memory under 48 GB
  for (const [gb, want] of [[15.6, half], [31.7, half], [40, half], [63.9, {}], [128, {}]]) assert.deepStrictEqual(setup.globalPresetFor({ ram: gb * GiB }, both), want, `${gb} GB`);
  assert.deepStrictEqual(setup.globalPresetFor(arc, { cacheRam: true }), {}, 'an engine that knows only one of them'); assert.deepStrictEqual(setup.globalPresetFor({}, both), {}, 'memory not known'); }
assert.deepStrictEqual(setup.globalPresetFor(nv, { fitCtx: false, ngramMod: false }), {});
assert.deepStrictEqual(setup.globalPresetFor(arc, { fitCtx: true, ngramMod: true }), { 'fit-ctx': 32768, 'spec-type': 'ngram-mod' });
// no model-name rule for Qwen4 any more; Gemma's tested fixes stay
assert.deepStrictEqual(setup.presetFor(arc, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS'), {});
assert.deepStrictEqual(setup.presetFor(arc, 'ggml-org/gemma-4-12B-it-GGUF:Q4_0'), {}); // 2.40: Arc rules dropped after the new-driver tests
// A typical user file: user's own [*], a Qwen4 section with the old pair plus his own keys, another model with its own n-cpu-moe
const before = [
  '; Oakbloom engine settings (llama.cpp models preset file)',
  '[*]', 'flash-attn = off', 'spec-type = none', '',
  '; added by Oakbloom setup', '[unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS]', 'n-gpu-layers = 99', 'n-cpu-moe = 36', 'ctx-size = 32768', 'flash-attn = off', 'ui-mcp-proxy = true', '',
  '[someone/Other-MoE-GGUF:Q4_K_M]', 'n-gpu-layers = 99', 'n-cpu-moe = 20', '',
].join('\r\n');
fs.writeFileSync(setup.INI, before);
assert.strictEqual(setup.ensureGlobal(setup.globalPresetFor(arc, { fitCtx: true, ngramMod: true })), true);
let secs = setup.iniSections(setup.readIni());
assert.strictEqual(secs['*']['spec-type'], 'none', 'the user\'s own "none" stays');
assert.strictEqual(secs['*']['fit-ctx'], '32768');
assert.strictEqual(setup.ensureGlobal(setup.globalPresetFor(arc, { fitCtx: true, ngramMod: true })), false, 'second time: nothing to write');
assert.deepStrictEqual(setup.dropOldMoeRule(), ['unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS']);
secs = setup.iniSections(setup.readIni());
const q = secs['unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS'];
assert.deepStrictEqual(q, { 'ctx-size': '32768', 'flash-attn': 'off', 'ui-mcp-proxy': 'true' });
assert.deepStrictEqual(secs['someone/Other-MoE-GGUF:Q4_K_M'], { 'n-gpu-layers': '99', 'n-cpu-moe': '20' }, 'other values are the user\'s own');
assert.ok(fs.readFileSync(setup.INI + '.bak', 'utf8').includes('n-cpu-moe = 36'), 'backup kept');
assert.deepStrictEqual(setup.dropOldMoeRule(), [], 'nothing left to drop');
assert.ok(setup.readIni().includes('; added by Oakbloom setup\r\n[unsloth/Qwen4'), 'comments and order kept');
// fresh PC: empty file gets a [*] with the new keys
fs.writeFileSync(setup.INI, '; Oakbloom engine settings (llama.cpp models preset file)\r\n');
setup.ensureGlobal(setup.globalPresetFor(nv, { fitCtx: true, ngramMod: true }));
assert.deepStrictEqual(setup.iniSections(setup.readIni())['*'], { 'fit-ctx': '32768', 'spec-type': 'ngram-mod' });
// the per-model off switch (used when a model refuses to load with it)
assert.strictEqual(setup.setPresetKey('a/B-GGUF:Q4', 'spec-type', 'none'), true);
assert.strictEqual(setup.iniSections(setup.readIni())['a/B-GGUF:Q4']['spec-type'], 'none');
console.log(setup.readIni());
// engine option detection in test mode
(async () => {
  process.env.OAK_ENGINE_URL = 'http://127.0.0.1:1';
  process.env.OAK_ENGINE_OPTIONS = 'fitCtx';
  const engine = require(path.join(CORE, 'lib/engine.js'));
  assert.deepStrictEqual(await engine.supports(), { fitCtx: true, ngramMod: false, draftMtp: false, fitTarget: false, hostOps: false, cacheRam: false, savedPoints: false });
  console.log('unit tests passed');
})().catch(e => { console.error(e); process.exit(1); });
