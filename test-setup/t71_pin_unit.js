// 2.71 unit test: the uncensored model's files are pinned (lib/pin.js). Only files with a checked size and sha256
// are used; a changed file is refused; a model without a pin is always fine; results are kept so a file is read once.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), assert = require('assert');
const { make, PINS } = require('../app/core/lib/pin.js');
(async () => {
  // the real pins: the uncensored model's two parts and its picture file
  const real = PINS['OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:Q4_K_XL'];
  assert.strictEqual(real.length, 3);
  assert.ok(real.every(p => /^[0-9a-f]{64}$/.test(p.sha256) && p.bytes > 1e8));
  assert.strictEqual(require('../app/core/lib/setup.js').MODEL.uncensored.id, 'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:Q4_K_XL', 'the id the engine lists (no UD-), 2.71.2');
  assert.ok(PINS[require('../app/core/lib/setup.js').MODEL.uncensored.id], 'the pin uses the same id');
  assert.ok(!PINS['unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M'], 'Unsloth\'s own model is not pinned (re-uploads would block it)');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-')), hf = path.join(root, 'hub'), data = path.join(root, 'data');
  fs.mkdirSync(data);
  const snap = path.join(hf, 'models--Maker--Model-GGUF', 'snapshots', 'abc');
  fs.mkdirSync(path.join(snap, 'UD-Q4_K_XL'), { recursive: true });
  const put = (rel, text) => { fs.writeFileSync(path.join(snap, rel), text); return { bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex') }; };
  const a = put('UD-Q4_K_XL/Model-UD-Q4_K_XL-00001-of-00002.gguf', 'part one'),
        b = put('UD-Q4_K_XL/Model-UD-Q4_K_XL-00002-of-00002.gguf', 'part two!'),
        c = put('mmproj-BF16.gguf', 'pictures');
  put('Model-Q8_0.gguf', 'another quant, not part of this id');
  const ID = 'Maker/Model-GGUF:Q4_K_XL';   // as the engine lists it: no "UD-"
  const pins = { [ID]: [a, b, c] };
  const P = make({ dataDir: data, hfCache: hf, pins });

  assert.strictEqual(P.files(ID).length, 3);
  assert.strictEqual(P.state('Other/Model:Q4_K_M'), 'ok', 'no pin: always ok');
  assert.strictEqual(P.state(ID), 'unchecked');
  let seen = 0;
  const v = await P.verify(ID, d => { seen = d; });
  assert.deepStrictEqual([v.ok, v.checked, seen], [true, 3, a.bytes + b.bytes + c.bytes]);
  assert.strictEqual(P.state(ID), 'ok');
  assert.strictEqual((await P.verify(ID)).checked, 0, 'checked files are not read again');

  // same size, other bytes: refused
  const f2 = path.join(snap, 'UD-Q4_K_XL/Model-UD-Q4_K_XL-00002-of-00002.gguf');
  fs.writeFileSync(f2, 'part TWO!'); fs.utimesSync(f2, new Date(), new Date(Date.now() + 5000));
  assert.strictEqual(P.state(ID), 'unchecked');
  const v2 = await P.verify(ID);
  assert.deepStrictEqual([v2.ok, v2.bad], [false, ['Model-UD-Q4_K_XL-00002-of-00002.gguf']]);
  assert.strictEqual(P.state(ID), 'bad');
  // other size: refused at once, without reading
  fs.writeFileSync(f2, 'a longer second part');
  assert.strictEqual(P.state(ID), 'bad');
  // an extra unknown picture file: refused
  fs.writeFileSync(f2, 'part two!'); fs.utimesSync(f2, new Date(), new Date(Date.now() + 10000));
  assert.strictEqual((await P.verify(ID)).ok, true);
  fs.writeFileSync(path.join(snap, 'mmproj-F32.gguf'), 'other pictures');
  assert.strictEqual(P.state(ID), 'bad');
  assert.strictEqual(make({ dataDir: data, hfCache: hf, pins }).state('Maker/None-GGUF:Q4'), 'ok');
  assert.strictEqual(make({ dataDir: data, hfCache: path.join(root, 'empty'), pins }).state(ID), 'none');

  // 2.71.1: helper files (draft models, imatrix) are never the model: Unsloth's MTP/dflash-…-Q4_K_M.gguf made ":Q4_K_M" a 1.1 GB download
  const setup = require('../app/core/lib/setup.js');
  for (const f of ['MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf', 'mtp-Qwen4-Q4_K_M.gguf', 'x/eagle3-a-Q8_0.gguf', 'dspark-b.gguf', 'imatrix_unsloth.gguf']) assert.ok(setup.isSidecar(f), f);
  for (const f of ['Mtp-Model-Q4_K_M.gguf', 'UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf', 'Qwen4-35B-A3B-Uncensored-Heretic-v3-UD-Q4_K_XL-00001-of-00002.gguf']) assert.ok(!setup.isSidecar(f), f);
  const setupSrc = fs.readFileSync(path.join(__dirname, '../app/core/lib/setup.js'), 'utf8');
  assert.ok(/mmproj\/i\.test\(n\) \|\| isSidecar\(n\)/.test(setupSrc), 'hfSize skips helper files');
  // 2.71.2: the engine drops "UD-" from section names: one section per model, and Remove finds either spelling
  const ini = path.join(root, 'models.ini');
  fs.writeFileSync(ini, ['[*]', 'fit-ctx = 32768', '', '[a/H-GGUF:UD-Q4_K_XL]', 'ctx-size = 32768', '', '[a/H-GGUF:Q4_K_XL]', 'spec-type = draft-mtp', '', '[a/H-GGUF:UD-Q5_K_XL]', 'ctx-size = 32768', '', '[u/Q-GGUF:Q4_K_M]', 'ctx-size = 32768', ''].join('\r\n'));
  const fixed = setup.fixUdSections(ini);
  assert.strictEqual(fixed.length, 2, fixed.join('; '));
  let secs = setup.iniSections(setup.readIni(ini));
  assert.deepStrictEqual(Object.keys(secs), ['*', 'a/H-GGUF:Q4_K_XL', 'a/H-GGUF:Q5_K_XL', 'u/Q-GGUF:Q4_K_M']);
  assert.deepStrictEqual(secs['a/H-GGUF:Q4_K_XL'], { 'spec-type': 'draft-mtp' }, 'the section without UD- is kept');
  assert.deepStrictEqual(setup.fixUdSections(ini), [], 'once is enough');
  fs.writeFileSync(ini, setup.readIni(ini) + '\r\n[a/H-GGUF:UD-Q6_K_XL]\r\nctx-size = 1\r\n');
  assert.ok(setup.removePreset('a/H-GGUF:Q6_K_XL', ini), 'engine name finds the UD- section');
  secs = setup.iniSections(setup.readIni(ini));
  assert.ok(!secs['a/H-GGUF:UD-Q6_K_XL'] && secs['u/Q-GGUF:Q4_K_M'] && secs['*']);
  // core.js: the uncensored model is used only when its pin is ok, and a download is checked before use
  const core = fs.readFileSync(path.join(__dirname, '../app/core/core.js'), 'utf8');
  assert.ok(/haveModel\(id\) && pinState\(id\) === 'ok'/.test(core));   // 2.100: either size
  assert.ok(/pins\.verify\(id, \(done, total\)/.test(core) && /if \(!v\.ok\) throw new Error/.test(core));
  assert.ok(/!setup\.isSidecar\(f\) && \(!m\[3\]/.test(core) && /!\/mmproj\/i\.test\(f\) && !setup\.isSidecar\(f\)/.test(core), 'modelBytes/modelFile skip helper files');
  assert.ok(/p === '\/api\/setup\/remove-old'/.test(core) && /const isOldModel = id => !setup\.isModel\(id\) && String\(id\)/.test(core), 'old models: one line, removed in one go (2.81: Gemma E2B too)');
  assert.ok(/if \(hadSettings && m\.missing\) \{ uncHave\.at = 0; return; \}/.test(core), 'settings-only leftovers: no delete, no engine restart');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('t71 pin unit: all passed');
})().catch(e => { console.error(e); process.exit(1); });
