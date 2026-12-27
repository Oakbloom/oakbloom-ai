// 2.100: two sizes of Qwen 4, picked by the computer; the uncensored small size is pinned; "memory is full" message.
'use strict';
const assert = require('assert');
const setup = require('../app/core/lib/setup');
const G = 1024 ** 3, hw = (card, ram) => ({ ram: ram * G, gpu: card ? { vram: card * G } : null });

// Which size each computer gets.
assert.strictEqual(setup.pickFor(hw(8, 31.7)).quant, 'IQ4_XS');     // RTX 4070 laptop, 32 GB (the QuickSurface case)
assert.strictEqual(setup.pickFor(hw(12, 31.7)).quant, 'IQ4_XS');    // 12 GB + 32 GB: 43.7 GiB together
assert.strictEqual(setup.pickFor(hw(16, 31.7)).quant, 'Q4_K_M');    // 16 GB + 32 GB
assert.strictEqual(setup.pickFor(hw(11.3, 63.7)).quant, 'Q4_K_M');  // the test PC
assert.strictEqual(setup.pickFor(null).quant, 'Q4_K_M');            // hardware unknown: as before 2.100
assert.strictEqual(setup.pickFor({ error: 'x' }).quant, 'Q4_K_M');
// Too small for both: the small size is the one shown, with its needs.
assert.strictEqual(setup.pickFor(hw(6, 32)).quant, 'IQ4_XS');
assert.strictEqual(setup.SMALL.fits(hw(6, 32)), false);
assert.strictEqual(setup.SMALL.fits(hw(8, 15.7)), false);
assert.strictEqual(setup.SMALL.fits(hw(8, 31.7)), true);

// All four ids are Oakbloom's own model (never "old model files"), each with its size.
for (const m of setup.MODELS) {
  assert.ok(setup.isModel(m.id) && setup.isModel(m.uncensored.id));
  assert.strictEqual(setup.tierOf(m.uncensored.id), m);
}
assert.ok(!setup.isModel('unsloth/Qwen4-35B-A3B-GGUF:Q5_K_M'));
assert.strictEqual(setup.SMALL.id, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS');
assert.strictEqual(setup.SMALL.uncensored.id, 'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:IQ4_XS');

// The small uncensored size is pinned like the large one.
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak100-'));
const pins = require('../app/core/lib/pin').make({ dataDir: tmp, hfCache: tmp });
assert.ok(pins.pinned(setup.SMALL.uncensored.id) && pins.pinned(setup.MODEL.uncensored.id));
assert.ok(!pins.pinned(setup.SMALL.id));

// "Memory is full" only when little is free.
const { memoryFull } = require('../app/core/lib/llama');
process.env.OAK_TEST_FREEMEM = String(0.03 * os.totalmem());   // like 1.2 of 31.7 GB
assert.ok(/GB in use/.test(memoryFull()));
process.env.OAK_TEST_FREEMEM = String(Math.max(3 * G, 0.2 * os.totalmem()));
assert.strictEqual(memoryFull(), '');
delete process.env.OAK_TEST_FREEMEM;
console.log('t100_sizes_unit: ok');
