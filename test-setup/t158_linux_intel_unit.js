// 2.158: Linux with an Intel card: the card's memory is known before the engine is installed, and Qwen 4 reads long texts on
// the processor (op-offload = off). node test-setup/t158_linux_intel_unit.js [app/core]   (parts 3 and 4 need Linux)
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { execFileSync } = require('child_process');
const core = path.resolve(process.argv[2] || path.join(__dirname, '../app/core'));
const G = 1024 ** 3;

if (process.env.OAK_T158) {   // part 4's own process: prints what Setup sees, before and after the engine is there
  const setup = require(path.join(core, 'lib/setup.js')), exe = process.env.OAK_LLAMA_BIN;
  (async () => {
    const say = h => ({ gpus: h.gpus.map(g => [g.name, g.vendor, g.vram]), pick: setup.pickFor({ ...h, ram: 62.5 * G }).quant });
    const before = say(await setup.hardware()), same = (await setup.hardware()) === (await setup.hardware());
    fs.writeFileSync(exe, "#!/bin/sh\necho x >> \"$0.asked\"\necho '  Vulkan0: Intel(R) UHD Graphics 630 (47900 MiB, 40000 MiB free)'\necho '  Vulkan1: Intel(R) Arc(tm) B580 Graphics (12216 MiB, 11000 MiB free)'\n", { mode: 0o755 });
    const after = say(await setup.hardware()); await setup.hardware();
    console.log(JSON.stringify({ before, same, after, asked: fs.existsSync(exe + '.asked') ? fs.readFileSync(exe + '.asked', 'utf8').length / 2 : 0 }));
  })();
  return;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-lintel-'));
process.env.OAK_DATA = path.join(tmp, 'data'); fs.mkdirSync(process.env.OAK_DATA);
const setup = require(path.join(core, 'lib/setup.js')), up = require(path.join(core, 'lib/upgrade.js'));
const pc = (vendor, gb, ram = 64) => ({ ram: ram * G, gpu: { name: `${vendor} card`, vendor, vram: gb * G } });
const arc = pc('intel', 12), Q = setup.MODEL.id, U = setup.MODEL.uncensored.id, B = 36e9, sup = { fitCtx: true, hostOps: true };
const get = (h, id = Q, bytes = B, s = sup) => setup.presetFor(h, id, bytes, s)['op-offload'];

// 1. Who gets it.
for (const id of [Q, U, setup.SMALL ? setup.SMALL.id : Q]) assert.equal(get(arc, id), 'off');
assert.equal(get(arc, Q, B, { fitCtx: true }), undefined, 'Windows, or an engine without the option');
for (const v of ['nvidia', 'amd']) assert.equal(get(pc(v, 12)), undefined, v);
assert.equal(get(pc('intel', 0)), undefined, 'a chip built into the processor');
assert.equal(get(arc, 'x/small-GGUF:Q4_0', 5e9), undefined, 'fits the card');
for (const a of setup.ALTS) assert.equal(get(arc, a.id, a.approxBytes), undefined, `${a.id} keeps its own settings`);
assert.match(fs.readFileSync(path.join(core, 'lib/engine.js'), 'utf8'), /sup\.hostOps = sup\.hostOps && platform\.LINUX;/);

// Another card later: it goes with Intel.
const now = () => (setup.iniSections(setup.readIni())[Q] || {})['op-offload'];
const u = up.make({ setup, dataDir: process.env.OAK_DATA }), o = { ids: [Q], bytesOf: () => B, sup };
setup.ensurePreset(Q, setup.presetFor(arc, Q, B, sup));
u.check({ hw: arc, ...o }); assert.equal(now(), 'off');
u.check({ hw: pc('nvidia', 16), ...o }); assert.equal(now(), undefined);

// 2. An install that is already there: the Core's start-up pass, with the real settings functions.
const src = fs.readFileSync(path.join(core, 'core.js'), 'utf8').replace(/\r\n/g, '\n');
const block = /    \/\/ 2\.158 \(once per model, settings\.hostSet\)[\s\S]*?\n    }\n/.exec(src)[0];
assert.ok(src.indexOf('await setup.reloadPresets(LLAMA)', src.indexOf(block)) - src.indexOf(block) < block.length + 100, 'right before the engine reads the file again');
assert.match(src, /s\.hostSet = patch\.hostSet/, 'the mark is kept in the settings');
const pass = (hw, s, supNow = sup) => new Function('setup', 'readSettings', 'writeSettings', 'modelsOnDisk', 'modelBytes', 'hw', 'sup', 'console', `let changed = false;\n${block}\nreturn changed;`)(
  setup, () => s, p => Object.assign(s, p), () => [Q, 'someone/Other-GGUF:Q4_K_M'], () => B, hw, supNow, { log() {} });
const ini = t => fs.writeFileSync(setup.INI, t), old = `[*]\r\nfit-ctx = 32768\r\n\r\n[${Q}]\r\nctx-size = 65536\r\n`;
let s = {};
ini(old); assert.equal(pass(arc, s, {}), false); assert.deepEqual(s, {}, 'no engine yet: not marked');
assert.equal(pass(arc, s), true); assert.equal(now(), 'off'); assert.deepEqual(s, { hostSet: [Q] });
assert.equal(setup.iniSections(setup.readIni())['someone/Other-GGUF:Q4_K_M'], undefined);
ini(old); assert.equal(pass(arc, s), false); assert.equal(now(), undefined, 'taken out by the user: stays out');
for (const own of ['op-offload = on', 'no-op-offload = false', 'nopo = 0']) {
  ini(`${old}${own}\r\n`); let t = setup.readIni(); assert.equal(pass(arc, {}), false, own); assert.equal(setup.readIni(), t, own);
  ini(old.replace('fit-ctx = 32768', own)); t = setup.readIni(); assert.equal(pass(arc, {}), false, `${own}, for all models`); assert.equal(setup.readIni(), t);
}

if (process.platform === 'linux') {
  // 3. gpumem.py against a made-up driver that answers as the kernel headers say (drm/xe_drm.h, drm/i915_drm.h).
  const py = path.join(tmp, 'drv.py');
  fs.writeFileSync(py, `
import ctypes, runpy, struct, sys, fcntl
cards = {'arc': [(0, 64 << 30), (1, 0x2fb800000)], 'chip': [(0, 64 << 30)]}
kind, card, tool = sys.argv[1:4]
region = lambda c, size: struct.pack('=HHIQ', c, 0, 0, size) + b'\\xff' * 72
body = b''.join(region(*r) for r in cards.get(card, []))
def ioctl(fd, req, buf, mutate):
    if card == 'refused': raise PermissionError(13, 'no')
    n = len(cards[card])
    if kind == 'xe':
        assert req == 0xC0286440 and len(buf) == 40
        ext, query, size, data, a, b = struct.unpack('=QIIQQQ', buf); assert query == 1 and not (ext or a or b)
        full = struct.pack('=II', n, 0) + body
        if size == 0: struct.pack_into('=I', buf, 12, len(full)); return 0
        assert size == len(full); ctypes.memmove(data, full, size); return 0
    assert req == 0xC0106479 and len(buf) == 16
    items, flags, ptr = struct.unpack('=IIQ', buf); assert items == 1 and flags == 0
    qid, size, flags, data = struct.unpack('=QiIQ', ctypes.string_at(ptr, 24)); assert qid == 4 and flags == 0
    full = struct.pack('=IIII', n, 0, 0, 0) + body
    if size == 0: ctypes.memmove(ptr + 8, struct.pack('=i', len(full)), 4); return 0
    assert size == len(full); ctypes.memmove(data, full, size); return 0
fcntl.ioctl = ioctl
sys.argv = [tool, kind, '/dev/null']
runpy.run_path(tool, run_name='__main__')
`);
  const mem = (...a) => { try { return execFileSync('python3', [py, ...a, path.join(core, 'lib/gpumem.py')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) { assert.equal(String(e.stderr), '', 'quiet'); return 'none'; } };
  for (const k of ['xe', 'i915']) { assert.equal(mem(k, 'arc'), String(0x2fb800000), k); assert.equal(mem(k, 'chip'), '0', k); assert.equal(mem(k, 'refused'), 'none', k); }

  // 4. Setup on a made-up computer: the processor's own Intel chip first, then an Arc B580. The driver answers, or not.
  const look = (name, answers, lspci = true) => {
    const d = path.join(tmp, name), bin = path.join(d, 'bin'); fs.mkdirSync(bin, { recursive: true });
    for (const [c, slot, drv, node] of [['card0', '0000:00:02.0', 'i915', 'renderD128'], ['card1', '0000:03:00.0', 'xe', 'renderD129']]) {
      const dev = path.join(d, 'drm', c, 'device'); fs.mkdirSync(path.join(dev, 'drm', node), { recursive: true }); fs.mkdirSync(path.join(d, 'drv', drv), { recursive: true });
      fs.writeFileSync(path.join(dev, 'class'), '0x030000\n'); fs.writeFileSync(path.join(dev, 'vendor'), '0x8086\n'); fs.writeFileSync(path.join(dev, 'uevent'), `PCI_SLOT_NAME=${slot}\n`);
      fs.symlinkSync(path.join(d, 'drv', drv), path.join(dev, 'driver'));
    }
    const sh = (f, t) => fs.writeFileSync(path.join(bin, f), `#!/bin/sh\n${t}\n`, { mode: 0o755 });
    sh('python3', answers ? 'case "$3 $4" in "xe /dev/dri/renderD129") echo 12813598720;; "i915 /dev/dri/renderD128") echo 0;; esac' : 'exit 1');
    sh('lspci', lspci ? `case "$3" in *03:00.0) echo '03:00.0 "VGA compatible controller" "Intel Corporation" "Battlemage G21 [Arc B580]"';; *) echo '00:02.0 "VGA compatible controller" "Intel Corporation" "UHD Graphics 630"';; esac` : 'exit 1');
    return JSON.parse(execFileSync(process.execPath, [__filename, core], { encoding: 'utf8', env: { ...process.env, OAK_T158: '1', OAK_DATA: d, OAK_SYS_DRM: path.join(d, 'drm'), OAK_LLAMA_BIN: path.join(d, 'llama'), PATH: `${bin}:${process.env.PATH}` } }));
  };
  const M = setup.MODEL.quant, B580 = 'Battlemage G21 [Arc B580]';
  let r = look('driver', true);
  assert.deepEqual(r.before, { gpus: [[B580, 'intel', 12813598720], ['UHD Graphics 630', 'intel', 0]], pick: M }, 'known before the engine is there');
  assert.deepEqual(r.after, r.before, "the processor's chip never gets the computer's memory as its own"); assert.equal(r.same, true); assert.equal(r.asked, 0);
  r = look('no-lspci', true, false);
  assert.equal(r.before.pick, M); assert.equal(r.before.gpus[0][2], 12813598720);
  r = look('silent', false);
  assert.ok(r.before.gpus.every(g => g[2] === 0)); assert.ok(r.after.gpus[0][2] > 0, 'asked again once the engine is there, without a restart'); assert.equal(r.asked, 1, 'once');
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('t158_linux_intel_unit: all passed');
