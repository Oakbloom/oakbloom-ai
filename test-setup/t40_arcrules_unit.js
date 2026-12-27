// 2.40 unit test: the one-time removal of the old Arc engine rules from models.ini.
const fs = require('fs'), path = require('path'), assert = require('assert');
const CORE = process.argv[2] || path.join(__dirname, '../app/core');
const D = '/tmp/t40arc/data'; fs.rmSync(D, { recursive: true, force: true }); fs.mkdirSync(D, { recursive: true });
process.env.OAK_DATA = D;
const setup = require(path.join(CORE, 'lib/setup.js'));
const GiB = 1024 ** 3;
const hw = { ram: 32 * GiB, gpu: { vendor: 'intel', vram: 12 * GiB } };
const file = path.join(D, 'models.ini');
fs.writeFileSync(file, [
  '[*]', 'flash-attn = off', 'temp = 0.6', '',
  '[unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS]', 'n-gpu-layers = 99', 'n-cpu-moe = 30', 'batch-size = 512', 'ubatch-size = 512', 'parallel = 1', 'ctx-size = 32768', 'flash-attn = on', '',
  '[ggml-org/gemma-4-12B-it-GGUF:Q4_0]', 'batch-size = 512', 'ubatch-size = 512', 'parallel = 1', 'flash-attn = on', 'ctx-size = 32768', '',
  '[x/own:Q4]', 'batch-size = 1024', 'n-cpu-moe = 12', '',
].join('\n'));
const bytes = id => id.includes('Qwen4') ? 18e9 : 7e9;
const out = setup.dropOldArcRules(hw, bytes, file);
const txt = fs.readFileSync(file, 'utf8');
assert.ok(fs.existsSync(file + '.bak'), 'keeps a backup');
assert.ok(!/^\[\*\][^[]*flash-attn/m.test(txt), 'global flash-attn off gone');
assert.ok(/temp = 0.6/.test(txt), 'own global value stays');
assert.ok(!/gemma-4-12B/.test(txt), 'emptied Gemma section removed');
const q = txt.split('[unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS]')[1].split('\n[')[0];
assert.ok(/ctx-size = 32768/.test(q) && /flash-attn = on/.test(q), 'big model keeps ctx-size and its own flash-attn');
assert.ok(!/n-cpu-moe|batch-size|parallel|n-gpu-layers/.test(q), 'old Arc pair and batch rules gone');
assert.ok(/batch-size = 1024/.test(txt) && /n-cpu-moe = 12/.test(txt), 'other own values stay');
// a second run changes nothing
const before = fs.readFileSync(file, 'utf8'); setup.dropOldArcRules(hw, bytes, file); assert.equal(fs.readFileSync(file, 'utf8'), before);
console.log('arc rules unit passed', JSON.stringify(out));
