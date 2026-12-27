// The context size written for a model bigger than the graphics card (2.31; 64k since 2.85).  node test-setup/t31_unit.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
process.env.OAK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'oak31-'));
const s = require(path.join(__dirname, '../app/core/lib/setup.js'));
const GiB = 1024 ** 3;
const arc = { ram: 32 * GiB, gpu: { vendor: 'intel', vram: 12 * GiB } }, nv6 = { ram: 32 * GiB, gpu: { vendor: 'nvidia', vram: 6 * GiB } };
assert.deepStrictEqual(s.presetFor(arc, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS', 32.04e9), { 'ctx-size': s.BIG_CTX });
assert.deepStrictEqual(s.presetFor(arc, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS'), {}, 'unknown size: nothing');
assert.deepStrictEqual(s.presetFor(arc, 'someone/Small-GGUF:Q4', 4e9), {}, 'fits the card: engine default');
assert.deepStrictEqual(s.presetFor(nv6, 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', 7.22e9), { 'ctx-size': s.BIG_CTX }, 'any name, size only');
assert.deepStrictEqual(s.presetFor(arc, 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', 7.22e9), {}, '2.40: no Gemma 12B rule when it fits the card');
console.log('unit 2.31 passed');
