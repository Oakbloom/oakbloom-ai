// 2.107.1: a model bigger than an Intel card gets fit-target with an engine that needs the room. node test-setup/t107_room_unit.js [app/core]
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const core = path.resolve(process.argv[2] || path.join(__dirname, '../app/core'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-room-'));
process.env.OAK_DATA = path.join(tmp, 'data'); fs.mkdirSync(process.env.OAK_DATA);
const setup = require(path.join(core, 'lib/setup.js')), up = require(path.join(core, 'lib/upgrade.js'));
const G = 1024 ** 3, pc = (vendor, gb, ram = 64) => ({ ram: ram * G, gpu: { name: `${vendor} card`, vendor, vram: gb * G } });
const arc = pc('intel', 12), Q = setup.MODEL.id, U = setup.MODEL.uncensored.id, B = 36e9;
const sup = { fitCtx: true, ngramMod: true, draftMtp: true, fitTarget: true };

// 1. Who gets it.
for (const id of [Q, U]) assert.deepEqual(setup.presetFor(arc, id, B, sup, true), { 'ctx-size': 65536, 'spec-type': 'draft-mtp', 'spec-draft-n-max': 3, 'fit-target': 2500 });
assert.equal(setup.presetFor(arc, Q, B, { ...sup, fitTarget: false }, true)['fit-target'], undefined, 'an engine that counts it all');
for (const v of ['nvidia', 'amd']) assert.equal(setup.presetFor(pc(v, 12), Q, B, sup, true)['fit-target'], undefined, v);
assert.equal(setup.presetFor(arc, 'x/small-GGUF:Q4_0', 5e9, sup)['fit-target'], undefined, 'fits the card');
for (const a of setup.ALTS) for (const id of [a.id, a.uncensored.id]) assert.equal(setup.presetFor(arc, id, a.approxBytes, sup)['fit-target'], undefined, `${id} keeps its tested settings`);
assert.equal(setup.presetFor({ ram: 64 * G, gpu: null }, Q, B, sup)['fit-target'], undefined, 'no card');

// 2. Another card later: it goes with Intel, and comes with Intel.
const u = up.make({ setup, dataDir: process.env.OAK_DATA }), o = { ids: [Q], bytesOf: () => B, model: Q, sup, mtpOf: () => true };
setup.ensurePreset(Q, setup.presetFor(arc, Q, B, sup, true));
const now = () => setup.iniSections(setup.readIni())[Q]['fit-target'];
u.check({ hw: arc, ...o }); assert.equal(now(), '2500');
u.check({ hw: pc('nvidia', 16), ...o }); assert.equal(now(), undefined);
u.check({ hw: pc('intel', 16), ...o }); assert.equal(now(), '2500');

// 3. The Core's start-up pass, run on its own with the real settings functions.
const src = fs.readFileSync(path.join(core, 'core.js'), 'utf8').replace(/\r\n/g, '\n');   // also a checkout with Windows line endings
const block = /    \/\/ 2\.107\.1 \(once per model, settings\.roomSet\)[\s\S]*?\n    }\n/.exec(src)[0];
assert.ok(src.indexOf(block) < src.indexOf('await setup.reloadPresets(LLAMA)', src.indexOf(block)), 'before the engine reads the file again');
const pass = (hw, s, supNow = sup) => new Function('setup', 'readSettings', 'writeSettings', 'modelsOnDisk', 'modelBytes', 'hw', 'sup', 'console', `let changed = false;\n${block}\nreturn changed;`)(
  setup, () => s, p => Object.assign(s, p), () => [Q, 'someone/Other-GGUF:Q4_K_M'], () => B, hw, supNow, { log() {} });
const ini = t => fs.writeFileSync(setup.INI, t), old = `[*]\r\nfit-ctx = 32768\r\n\r\n[${Q}]\r\nctx-size = 65536\r\nspec-type = draft-mtp\r\nspec-draft-n-max = 3\r\n`;
let s = {};
ini(old); assert.equal(pass(arc, s, { ...sup, fitTarget: false }), false); assert.deepEqual(s, {}, 'the older engine: not marked, so it comes with the engine update');
assert.equal(pass(arc, s), true); assert.equal(now(), '2500');
assert.deepEqual(setup.iniSections(setup.readIni())[Q], { 'fit-target': '2500', 'ctx-size': '65536', 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3' });
assert.equal(setup.iniSections(setup.readIni())['someone/Other-GGUF:Q4_K_M'], undefined);
ini(old); assert.equal(pass(arc, s), false); assert.equal(now(), undefined, 'taken out by the user: stays out');
ini(`${old}fit-target = 1700\r\n`); assert.equal(pass(arc, {}), false); assert.equal(now(), '1700', "the user's own value");
ini(old.replace('fit-ctx = 32768', 'fit-target = 3000')); assert.equal(pass(arc, {}), false); assert.equal(now(), undefined, "the user's own value for all models");

// 4. The engine flag: the option in the help text and a build newer than b12970.
const eng = fs.readFileSync(path.join(core, 'lib/engine.js'), 'utf8');
assert.match(eng, /sup\.fitTarget = sup\.fitTarget && build > FIT_COUNTS_ALL;/); assert.match(eng, /const FIT_COUNTS_ALL = 12970;/);
console.log('t107_room_unit: all passed');
