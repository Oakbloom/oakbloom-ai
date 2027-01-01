// 2.103: a model to choose instead of Qwen 4, only where the computer can run it: Muse Glimmer 1.5 (2.117; Mistral 5 Nano before).
'use strict';
const assert = require('assert');
const setup = require('../app/core/lib/setup');
const engine = require('../app/core/lib/engine');
const G = 1024 ** 3, hw = (card, ram) => ({ ram: ram * G, gpu: card ? { vram: card * G } : null });
const N = setup.GLIMMER;

// Only where all of it goes on the graphics card (24 GB).
assert.ok(N.fits(hw(23.9, 63.7)) && N.fits(hw(23.9, 31.7)));   // RTX 5090 Laptop, 3090, 4090
assert.ok(N.fits(hw(32, 63.7)));          // RTX 5090
assert.ok(!N.fits(hw(11.3, 63.9)));       // the test PC
assert.ok(!N.fits(hw(16, 63.7)) && !N.fits(hw(8, 31.7)) && !N.fits(hw(0, 127)));
assert.ok(!N.fits(hw(23.9, 7.8)));
// Qwen 4's size pick does not change.
assert.strictEqual(setup.pickFor(hw(11.3, 63.9)).quant, 'Q4_K_M');

// Oakbloom's own model (never "old model files"), with the name it should give.
assert.ok(setup.isModel(N.id) && setup.altOf(N.id) === N);
assert.ok(!setup.isModel('meta-models/Muse-Glimmer-30B-GGUF:Q4_K_M'));
assert.deepStrictEqual(setup.identityOf(N.id), { name: 'Muse Glimmer 1.5', maker: 'Meta', uncensored: false });

// Its uncensored version (nokeep's Unbound): the same model to Oakbloom, with its settings, pinned files and name.
const U = N.uncensored;
assert.strictEqual(U.id, 'nokeepai/Muse-Glimmer-1.5-30B-Unbound-GGUF:Q4_K');
assert.ok(setup.isModel(U.id) && setup.altOf(U.id) === N);
assert.deepStrictEqual(setup.identityOf(U.id), { name: 'Muse Glimmer 1.5', maker: 'Meta', uncensored: true });
const os = require('os'), path = require('path'), fs = require('fs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak104-'));
const pins = require('../app/core/lib/pin').make({ dataDir: tmp, hfCache: tmp });
assert.ok(pins.pinned(U.id) && !pins.pinned(N.id));
assert.strictEqual(pins.state(U.id), 'none');
// The pin finds exactly its three files in the download (not the other quants of that page).
const snap = path.join(tmp, 'models--nokeepai--Muse-Glimmer-1.5-30B-Unbound-GGUF', 'snapshots', 'x');
fs.mkdirSync(snap, { recursive: true });
for (const f of ['Muse-Glimmer-1.5-30B-Unbound-INT4-Q4_K.gguf', 'mmproj-Muse-Glimmer-1.5-30B-INT4.gguf', 'dflash-Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf',
  'Muse-Glimmer-1.5-30B-Unbound-Q4_K_M.gguf']) fs.writeFileSync(path.join(snap, f), 'x');
assert.deepStrictEqual(pins.files(U.id).map(f => path.basename(f)).sort(), ['Muse-Glimmer-1.5-30B-Unbound-INT4-Q4_K.gguf', 'dflash-Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf', 'mmproj-Muse-Glimmer-1.5-30B-INT4.gguf']);
assert.strictEqual(pins.state(U.id), 'bad');   // files of the wrong size are never used
assert.strictEqual(setup.identityOf(setup.MODEL.id), null);   // Qwen 4: worked out from its id, as before

// Its settings: a fixed context, and its guess-ahead file, which the engine downloads with it.
assert.deepStrictEqual(N.preset, { 'ctx-size': 65536, 'spec-type': 'draft-dflash2', 'spec-draft-n-max': 15 });
assert.deepStrictEqual(N.sidecars, ['mmproj', 'dflash']);
assert.ok(setup.isSidecar('dflash-Muse-Glimmer-1.5-30B-INT4-Q4_K.gguf'));

// Mistral 5 Nano (2.103-2.116) is an old model now: not used, and offered under "Old model files · Remove".
for (const id of ['unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:Q4_K_XL', 'synthetic0x/NemoChonk-Nano-95B-A7B-Heretic-GGUF:MXFP4_MOE']) assert.ok(!setup.isModel(id) && !setup.altOf(id));

// It needs a newer engine than the pinned one, and that build is one Oakbloom accepts.
assert.ok(setup.buildNo(N.engine) >= 13489);
assert.ok(setup.buildNo(engine.PINNED) < setup.buildNo(N.engine));
assert.ok(engine.TESTED.includes(N.engine) && engine.TESTED.includes(engine.PINNED));
assert.strictEqual(setup.buildNo('b12970'), 12970);
assert.strictEqual(setup.buildNo('1.1.0-dev'), 0);

// 2.105: what the Use button stores for each version, and why Glimmer is greyed on a computer.
assert.deepStrictEqual(setup.choiceOf(setup.MODEL.id), { alt: '', uncensored: false });
assert.deepStrictEqual(setup.MODELS.map(m => setup.choiceOf(m.uncensored.id)), [{ alt: '', uncensored: true }, { alt: '', uncensored: true }]);
assert.deepStrictEqual(setup.choiceOf(N.id), { alt: N.id, uncensored: false });
assert.deepStrictEqual(setup.choiceOf(U.id), { alt: N.id, uncensored: true });
assert.strictEqual(N.lack(hw(11.3, 63.9)), 'Needs a graphics card with 24 GB.');
assert.strictEqual(N.lack(hw(23.9, 7.8)), 'Needs 16 GB of memory. This computer has 8 GB.');

// 2.105: Gemma 4 12B, the fast one: whole on a 12 GB card; on an 8 GB card part of it is in memory (32k context).
const M = setup.GEMMA, GU = M.uncensored;
assert.ok(M.fits(hw(11.3, 63.9)) && M.fits(hw(8, 31.7)) && M.fits(hw(8, 15.8)));
assert.ok(!M.fits(hw(6, 31.7)) && !M.fits(hw(0, 64)) && !M.fits(hw(8, 7.8)));
assert.deepStrictEqual([setup.speedOf(M, hw(11.3, 63.9)).pct, setup.speedOf(M, hw(8, 31.7)).pct], [100, 16]);   // 8 GB: measured on a laptop, 49 s against Qwen 4's 30
assert.deepStrictEqual([setup.presetOf(M, hw(11.3, 63.9)), setup.presetOf(M, hw(8, 31.7))], [{ 'ctx-size': 65536 }, { 'ctx-size': 32768 }]);
assert.deepStrictEqual(setup.presetOf(N, hw(11.3, 63.9)), N.preset);
assert.deepStrictEqual(setup.choiceOf(GU.id), { alt: M.id, uncensored: true });
assert.deepStrictEqual(setup.identityOf(GU.id), { name: 'Gemma 4 12B', maker: 'Google DeepMind', uncensored: true });
assert.ok(pins.pinned(GU.id) && !pins.pinned(M.id));
const gs = path.join(tmp, 'models--OS-Software--gemma-4-12B-it-qat-q4_0-uncensored-heretic-v3-GGUF', 'snapshots', 'x');
fs.mkdirSync(gs, { recursive: true });
fs.writeFileSync(path.join(gs, 'gemma-4-12B-it-qat-q4_0-uncensored-heretic-v3-Q4_0.gguf'), 'x');
assert.strictEqual(pins.state(GU.id), 'bad');   // found, and the wrong size is never used
assert.ok(setup.buildNo(M.engine) <= setup.buildNo(engine.PINNED));   // no newer engine needed

// 2.107: Gemma 4 E4B, the size where the 12B does not fit the card whole (2.107.2: 8 GB too); below 8 GB the model Oakbloom uses without choosing.
const E = setup.GEMMA_SMALL, EU = E.uncensored;
for (const [card, ram, gemma, auto] of [[6, 31.7, E, E], [6, 15.8, E, E], [4, 15.8, E, E], [0, 31.7, E, E], [8, 31.7, E, setup.pickFor(hw(8, 31.7))], [11.3, 63.9, M, setup.MODEL]]) {
  assert.strictEqual(setup.gemmaFor(hw(card, ram)), gemma); assert.strictEqual(setup.autoFor(hw(card, ram)), auto);
  assert.deepStrictEqual(setup.altsFor(hw(card, ram)), [gemma, N]);
}
assert.ok(!E.fits(hw(6, 7.8)) && !setup.altOf(setup.autoFor(hw(6, 7.8)).id));
assert.strictEqual(setup.gemmaFor(null), M); assert.strictEqual(setup.autoFor(null), setup.pickFor(null));
// A card of 8 GB or more with too little memory for Qwen 4: Glimmer with 24 GB, else Gemma in its size. With room for Qwen 4 it stays Qwen 4.
for (const [card, ram, auto] of [[8, 15.8, E], [11.3, 15.8, M], [16, 15.8, M], [20, 23.7, M], [23.9, 15.8, N], [31.9, 15.8, N], [23.9, 31.7, setup.MODEL], [23.9, 63.7, setup.MODEL], [31.9, 63.7, setup.MODEL]]) assert.strictEqual(setup.autoFor(hw(card, ram)), auto);
assert.ok(!setup.altOf(setup.autoFor(hw(23.9, 7.8)).id));
// "Best for ..." only where both run: one card says what Qwen 4 is for, one Glimmer, none Gemma; nothing on other computers.
for (const ram of [31.7, 63.7]) assert.deepStrictEqual([setup.pickFor(hw(23.9, ram)), N, M].map(m => setup.bestFor(m, hw(23.9, ram))), ['Best for questions and chat', 'Best for files, code and CAD', '']);
for (const h of [hw(23.9, 15.8), hw(16, 63.7), hw(11.3, 63.9), hw(8, 31.7), hw(6, 31.7), null, { error: 'x' }]) for (const m of [...setup.MODELS, N, M, E]) assert.strictEqual(setup.bestFor(m, h), '');
assert.deepStrictEqual(setup.choiceOf(EU.id), { alt: E.id, uncensored: true });
assert.ok(setup.isModel(E.id) && setup.isModel(EU.id) && pins.pinned(EU.id) && !pins.pinned(E.id));
const es = path.join(tmp, 'models--SC117--gemma-4-E4B-it-heretic-QAT-GGUF', 'snapshots', 'x');
fs.mkdirSync(es, { recursive: true });
for (const f of ['gemma-4-E4B-it-heretic-QAT-UD-Q4_K_XL.gguf', 'mmproj-gemma-4-E4B-it-heretic-BF16.gguf']) fs.writeFileSync(path.join(es, f), 'x');
assert.strictEqual(pins.files(EU.id).length, 2); assert.strictEqual(pins.state(EU.id), 'bad');
// Its chat template: Google's file, unchanged (LF line ends, also after a checkout on Windows).
const tpl = fs.readFileSync(path.join(__dirname, '../app/core/templates', EU.template));
assert.strictEqual(require('crypto').createHash('sha256').update(tpl).digest('hex'), '0a2c8073c878ab1da004bee933a998606537bbb62016310352c7285c3f01c5b5');
console.log('t103_alt_unit: ok');
