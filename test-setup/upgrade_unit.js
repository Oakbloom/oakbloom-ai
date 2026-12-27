// Simulated hardware changes: which settings move, and what is said. node test-setup/upgrade_unit.js app/core
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-upgrade-'));
process.env.OAK_DATA = dir;
const core = path.resolve(process.argv[2] || 'app/core');
const setup = require(path.join(core, 'lib/setup.js')), up = require(path.join(core, 'lib/upgrade.js'));
const G = 1024 ** 3, Q = 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS', Q5 = 'unsloth/Qwen4-35B-A3B-GGUF:Q5_K_M', B = 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', L = 'ggml-org/gemma-4-E4B-it-GGUF:Q4_0';
const sizes = { [Q]: 32.9e9, [B]: 7.4e9, [L]: 5.5e9, [Q5]: 43.3e9 }, bytesOf = id => sizes[id] || 0;
const card = (name, vendor, gb) => ({ name, vendor, vram: gb * G });
const arc = card('Intel Arc B580', 'intel', 12), pc = (ram, gpu) => ({ ram: ram * G - 0.1 * G, gpu: gpu || null });
const sup = { fitCtx: true, ngramMod: true };
let n = 0;
function run(name, was, now, { ids = [Q, B, L], edit } = {}) {
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f));
  const u = up.make({ setup, dataDir: dir });
  setup.ensureGlobal(setup.globalPresetFor(was, sup));
  for (const id of ids) { const p = setup.presetFor(was, id, bytesOf(id), sup); if (Object.keys(p).length) setup.ensurePreset(id, p); }
  if (edit) edit();
  const o = { ids, bytesOf, sup };
  assert.equal(u.check({ hw: was, ...o }), false, name); assert.equal(u.notice(), null);
  const before = setup.readIni(); u.check({ hw: was, ...o }); assert.equal(setup.readIni(), before);
  const changed = u.check({ hw: now, ...o });
  n++; return { u, changed, n: u.notice(), ini: setup.iniSections(setup.readIni()), again: () => u.check({ hw: now, ...o }), o };
}
let r = run('64 GB in the same computer', pc(32, arc), pc(64, arc), { edit: () => { setup.setPresetKey(Q, 'n-cpu-moe', 30); setup.setPresetKey(Q, 'n-gpu-layers', 99); } });
assert.deepEqual(r.n.pinned, [Q]); assert.equal(r.ini[Q]['n-cpu-moe'], '30'); assert.equal(r.ini[Q]['ctx-size'], String(setup.BIG_CTX));
assert.deepEqual(r.u.unpin(), [Q]); let s = setup.iniSections(setup.readIni())[Q]; assert.ok(s['n-cpu-moe'] === undefined && s['n-gpu-layers'] === undefined && s['ctx-size'] === String(setup.BIG_CTX));
assert.equal(r.u.notice(), null); r.u.dismiss();   // unpinned: nothing left to tell
 assert.equal(r.again(), false); assert.equal(r.u.notice(), null);   // once

r = run('Arc 12 GB -> Nvidia 24 GB', pc(32, arc), pc(32, card('NVIDIA GeForce RTX 4090', 'nvidia', 24)));
assert.equal(r.n.nvidia, true); assert.equal(r.ini['*']['flash-attn'], undefined); assert.equal(r.ini['*']['fit-ctx'], '32768');
assert.equal(r.ini[B], undefined); assert.equal(r.ini[Q]['ctx-size'], String(setup.BIG_CTX)); assert.equal(r.ini[Q]['batch-size'], undefined);

r = run('a card that holds all of Qwen4', pc(32, arc), pc(32, card('Big', 'nvidia', 48)));
assert.equal(r.ini[Q], undefined);

r = run('own values stay', pc(32, arc), pc(32, card('Big', 'nvidia', 48)), { edit: () => { setup.setPresetKey(B, 'ctx-size', 65536); setup.setPresetKey('*', 'flash-attn', 'on'); setup.setPresetKey(Q, 'temp', 0.7); } });
assert.deepEqual(r.ini[B], { 'ctx-size': '65536' }); assert.equal(r.ini['*']['flash-attn'], 'on'); assert.deepEqual(r.ini[Q], { temp: '0.7' });

r = run('laptop without a card -> Arc', pc(16), pc(32, arc), { ids: [L] });
assert.equal(r.n, null); assert.equal(r.ini['*']['flash-attn'], undefined); assert.equal(r.ini[L], undefined);

r = run('8 -> 16 GB of memory, no card', pc(8), pc(16), { ids: [] }); assert.equal(r.n, null);
r = run('big jump: straight to the best', pc(16, card('a', 'nvidia', 10)), pc(64, card('b', 'nvidia', 24)), { ids: [B] }); assert.equal(r.n, null);   // nvidia -> nvidia: nothing new to say
r = run('32 -> 48 GB, 10 GB card: Q5', pc(32, card('a', 'nvidia', 10)), pc(48, card('a', 'nvidia', 10)), { ids: [Q] }); assert.equal(r.n, null);
r = run('32 -> 40 GB, 8 GB card: nothing better', pc(32, card('a', 'nvidia', 8)), pc(40, card('a', 'nvidia', 8))); assert.equal(r.n, null);
r = run('a little less memory seen', pc(32, arc), { ram: 31 * G, gpu: arc }); assert.equal(r.n, null); assert.equal(r.changed, false);

r = run('card gone at one start only', pc(32, arc), pc(32)); assert.equal(r.n, null); assert.equal(r.changed, false);
assert.equal(r.u.check({ hw: pc(32, arc), ...r.o }), false); assert.equal(r.u.notice(), null);
r = run('card gone for good', pc(32, arc), pc(32)); r.again(); assert.equal(r.u.notice(), null);
r = run('memory taken out', pc(32, arc), pc(16, arc)); assert.equal(r.n, null);

// 2.71: one model; it fits where there is a graphics card with about 8 GB and 32 GB of memory.
// 2.100: in two sizes: the larger (Q4_K_M) needs card + memory of about 48 GB together, the smaller (IQ4_XS) 8 GB + 32 GB.
const laptop8 = pc(32, card('NVIDIA GeForce RTX 4070 Laptop GPU', 'nvidia', 8)), laptop6 = pc(32, card('NVIDIA GeForce RTX 3060 Laptop GPU', 'nvidia', 6));
for (const h of [pc(64, arc), pc(32, card('x', 'nvidia', 16))]) assert.equal(setup.MODEL.fits(h), true);
for (const h of [pc(32, arc), laptop8, laptop6, pc(16, card('x', 'nvidia', 12)), pc(64)]) assert.equal(setup.MODEL.fits(h), false);
for (const h of [pc(32, arc), laptop8]) { assert.equal(setup.SMALL.fits(h), true); assert.equal(setup.pickFor(h), setup.SMALL); }
for (const h of [laptop6, pc(16, card('x', 'nvidia', 12)), pc(64)]) assert.equal(setup.SMALL.fits(h), false);
assert.equal(setup.pickFor(pc(64, arc)), setup.MODEL);
assert.equal(setup.fitOf(pc(64, arc), setup.MODEL.approxBytes), 'split');
fs.rmSync(dir, { recursive: true, force: true });
console.log(`upgrade unit passed (${n} simulated computers)`);
