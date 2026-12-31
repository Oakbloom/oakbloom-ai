// 2.218: the first set-up when something is not ready: an Nvidia card without its driver, a driver that comes later, a download that Hugging Face
// refuses or a full disk stops, an engine whose fast build did not get through. Simulated computers, no network.
//   node test-setup/t248_first_install_unit.js      (Linux)
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync, spawnSync } = require('node:child_process');
const G = 1024 ** 3, setupFile = '../app/core/lib/setup';
if (process.env.OAK_T248) { os.totalmem = () => 62 * G; require(setupFile).hardware().then(h => console.log(JSON.stringify({ gpu: h.gpu, waits: h.waits || null, auto: require(setupFile).autoFor(h).name }))); return; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't248-')); process.env.OAK_DATA = tmp;
const nvidia = require('../app/core/lib/nvidia'), modelget = require('../app/core/lib/modelget'), engine = require('../app/core/lib/engine'), setup = require(setupFile), upgrade = require('../app/core/lib/upgrade');

// 1. A laptop with an RTX 5090 and Intel's chip, as Linux shows it, in every state of the driver.
const NAME = 'GB203M / GN22-X11 [GeForce RTX 5090 Max-Q / Mobile]';
function look(name, { driver = 'nouveau', smi, built, unsigned, akmod, secure, enrolled, os: rel = 'ID=fedora\nVERSION_ID=45\n', lib = '' }) {
  const d = path.join(tmp, name), bin = path.join(d, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const sh = (f, t) => fs.writeFileSync(path.join(bin, f), `#!/bin/sh\n${t}\n`, { mode: 0o755 });
  [['0x8086', '0000:00:02.0', 'i915'], ['0x10de', '0000:02:00.0', driver]].forEach(([vendor, slot, drv], i) => {
    const dev = path.join(d, 'drm', `card${i}`, 'device'); fs.mkdirSync(path.join(d, 'drv', drv), { recursive: true }); fs.mkdirSync(dev, { recursive: true });
    for (const [f, t] of [['class', '0x030000'], ['vendor', vendor], ['device', '0x1'], ['uevent', `PCI_SLOT_NAME=${slot}`]]) fs.writeFileSync(path.join(dev, f), t + '\n');
    fs.symlinkSync(path.join(d, 'drv', drv), path.join(dev, 'driver'));
  });
  sh('lspci', `case "$3" in *02:00.0) echo '02:00.0 "VGA compatible controller" "NVIDIA Corporation" "${NAME}" -ra1';; *) echo '00:02.0 "VGA compatible controller" "Intel Corporation" "Arrow Lake-S [Intel Graphics]"';; esac`);
  sh('nvidia-smi', smi === undefined ? 'exit 127' : smi); if (smi === undefined) fs.rmSync(path.join(bin, 'nvidia-smi'));
  sh('modinfo', built ? `case "$2" in version) echo 620.85.02;; signer) ${unsigned ? ':' : 'echo fedora_1767200000_ab12cd34'};; esac` : 'exit 1');
  sh('rpm', `[ "$2" = akmod-nvidia ] && exit ${akmod ? 0 : 1}; exit 1`);
  sh('mokutil', `case "$1" in --sb-state) echo "SecureBoot ${secure ? 'enabled' : 'disabled'}";; --list-enrolled) echo "Subject: CN=${enrolled ? 'fedora_1767200000_ab12cd34' : 'Fedora Secure Boot CA'}";; esac`);
  fs.writeFileSync(path.join(d, 'os-release'), rel);
  return JSON.parse(execFileSync(process.execPath, [__filename], { env: { ...process.env, OAK_T248: '1', HOME: d, PATH: `${bin}:/usr/bin:/bin`, OAK_SYS_DRM: path.join(d, 'drm'), OAK_OS_RELEASE: path.join(d, 'os-release'), OAK_LLAMA_BIN: path.join(d, 'none'), LD_LIBRARY_PATH: lib } }).toString());
}
const lines = w => w.steps.map(s => s.copy || '').join('\n');
let r = look('none', { secure: true });
assert.equal(r.waits.state, 'none'); assert.match(r.waits.title, /can’t use the GeForce RTX 5090/); assert.equal(r.gpu.name, NAME); assert.match(lines(r.waits), /install -y akmods && sudo kmodgenca -a && sudo dnf install -y akmod-nvidia xorg-x11-drv-nvidia-cuda[^]*mokutil --import/); assert.equal(r.auto, 'Gemma 4 E4B');
r = look('open', {}); assert.equal(r.waits.state, 'none'); assert.doesNotMatch(lines(r.waits), /mokutil|kmodgenca/, 'no Secure Boot: nothing to enroll');
r = look('building', { akmod: true, secure: true }); assert.equal(r.waits.state, 'building');
r = look('key', { akmod: true, built: true, secure: true }); assert.equal(r.waits.state, 'key'); assert.match(lines(r.waits), /^sudo mokutil --import/);
r = look('unsigned', { akmod: true, built: true, unsigned: true, secure: true }); assert.equal(r.waits.state, 'key'); assert.match(lines(r.waits), /^sudo kmodgenca -a && sudo akmods --force --rebuild && sudo mokutil --import/);
r = look('enrolled', { akmod: true, built: true, secure: true, enrolled: true }); assert.equal(r.waits.state, 'restart');
r = look('notool', { driver: 'nvidia', akmod: true, built: true }); assert.equal(r.waits.state, 'tool'); assert.match(lines(r.waits), /install xorg-x11-drv-nvidia-cuda$/m);
r = look('mismatch', { driver: 'nvidia', akmod: true, built: true, smi: 'echo "Failed to initialize NVML: Driver/library version mismatch"; exit 18' }); assert.equal(r.waits.state, 'restart');
r = look('ubuntu', { os: 'ID=ubuntu\nID_LIKE=debian\n' }); assert.equal(r.waits.state, 'none'); assert.doesNotMatch(lines(r.waits), /dnf/);
r = look('fine', { driver: 'nvidia', akmod: true, built: true, smi: 'echo "NVIDIA GeForce RTX 5090 Laptop GPU, 24463, 00000000:02:00.0"' }); assert.equal(r.waits, null); assert.equal(r.auto, setup.MODEL.name); assert.equal(r.gpu.vram, 24463 * 1048576);
// The driver without nvidia-smi: its library is asked (a stand-in for it, made here).
if (spawnSync('gcc', ['--version']).status === 0) {
  const c = path.join(tmp, 'ml.c'), lib = path.join(tmp, 'lib'); fs.mkdirSync(lib);
  fs.writeFileSync(c, `#include <string.h>
int nvmlInit_v2(void){return 0;} int nvmlDeviceGetCount_v2(unsigned*n){*n=1;return 0;} int nvmlDeviceGetHandleByIndex_v2(unsigned i,void**h){*h=(void*)(1L<<40);return 0;}
int nvmlDeviceGetName(void*h,char*s,unsigned n){if(h!=(void*)(1L<<40))return 1;strncpy(s,"NVIDIA GeForce RTX 5090 Laptop GPU",n);return 0;}
int nvmlDeviceGetMemoryInfo(void*h,unsigned long long*m){m[0]=24463ULL<<20;m[1]=m[0];m[2]=0;return 0;} int nvmlDeviceGetPciInfo_v3(void*h,char*p){memset(p,0,68);strcpy(p,"0000:02:00.0");return 0;}`);
  execFileSync('gcc', ['-shared', '-fPIC', '-o', path.join(lib, 'libnvidia-ml.so.1'), c]);
  r = look('library', { driver: 'nvidia', built: true, lib }); assert.equal(r.waits, null); assert.equal(r.gpu.name, 'NVIDIA GeForce RTX 5090 Laptop GPU'); assert.equal(r.gpu.vram, 24463 * 1048576);
}
assert.ok(nvidia.windows().steps.length === 3 && !nvidia.windows().steps.some(s => s.copy));
fs.writeFileSync(path.join(tmp, 'a'), '\x7fELF....libc.so.6\0libcuda.so.1\0'); fs.writeFileSync(path.join(tmp, 'b'), '\x7fELF....libc.so.6\0');
assert.equal(nvidia.isCudaBuild(path.join(tmp, 'a')), true); assert.equal(nvidia.isCudaBuild(path.join(tmp, 'b')), false); assert.equal(nvidia.isCudaBuild(path.join(tmp, 'c')), null);

// 2. The driver comes after the set-up: said once, with the faster engine.
const hw = vram => { const gpu = { name: vram ? 'NVIDIA GeForce RTX 5090 Laptop GPU' : NAME, vendor: 'nvidia', vram }; return { ram: 62 * G, gpu, gpus: [gpu] }; }, u = upgrade.make({ setup, dataDir: tmp }), o = { ids: [], bytesOf: () => 0 };
u.check({ hw: hw(0), ...o }); assert.equal(u.notice(), null); u.check({ hw: hw(24 * G), ...o }); assert.equal(u.notice().nvidia, true); u.dismiss(); u.check({ hw: hw(24 * G), ...o }); assert.equal(u.notice(), null);

(async () => {
  // 3. A download that stops. The words are the engine's own (b12970), seen 31 December 2026.
  const log = path.join(tmp, 'engine.log'), BUSY = 'E get_repo_files: error: GET failed (429): We had to rate limit your IP\n', CUT = "E srv  server_run_d: download failed for model name=x: Download 'https://huggingface.co/x' failed with status code: -1\n";
  const wait = { busy: [0.01, 0.01], net: [0.01, 0.01] };
  async function get(plan, { free = 100 * G, signal = new AbortController().signal } = {}) {
    const said = []; let n = 0; fs.writeFileSync(log, 'I an old line: GET failed (429)\n');
    const once = async progress => { const s = plan[Math.min(n++, plan.length - 1)]; if (s === true) return true; progress({ done: s.done || 0, total: 36 * G }); fs.appendFileSync(log, s.log || ''); throw new Error(s.error || 'The download failed.'); };
    const end = await modelget.get({ once, signal, say: t => said.push(t), logFile: log, free: () => free, wait }).then(() => 'done', e => e.message); return { end, said, n };
  }
  r = await get([{ log: BUSY }, true]); assert.equal(r.end, 'done'); assert.match(r.said[0], /Hugging Face.*busy.*again by itself/);
  r = await get([{ log: CUT }, { log: CUT }, true]); assert.equal(r.end, 'done'); assert.match(r.said[0], /connection.*broke/);
  r = await get([{ log: BUSY }]); assert.equal(r.n, 3); assert.match(r.end, /still busy.*kept/);
  r = await get([1, 2, 3, 4, 5].map(i => ({ log: CUT, done: i * G })).concat(true)); assert.equal(r.end, 'done', 'as long as it gets further it goes on');
  r = await get([{ log: BUSY, done: 30 * G }], { free: 0 }); assert.equal(r.n, 1); assert.match(r.end, /The disk is full\. 6\.0 GB of the model are left/);
  r = await get([{ error: 'something else' }]); assert.equal(r.end, 'something else'); assert.equal(r.n, 1, 'the old line in the log does not count');
  const c = new AbortController(); setTimeout(() => c.abort(), 30); const t0 = Date.now();
  r = await modelget.get({ once: async () => { fs.appendFileSync(log, BUSY); throw new Error('x'); }, signal: c.signal, logFile: log, wait: { busy: [60] } }).catch(e => e.message); assert.equal(r, 'Download cancelled.'); assert.ok(Date.now() - t0 < 5000);
  fs.writeFileSync(path.join(tmp, 'part'), Buffer.alloc(1234)); fs.writeFileSync(path.join(tmp, 'unfinished-downloads.json'), JSON.stringify({ downloads: [{ model: 'a/b:Q4', partials: [{ path: path.join(tmp, 'part') }, { path: path.join(tmp, 'gone') }] }] }));
  assert.equal(modelget.kept(tmp, 'a/b:Q4'), 1234); assert.equal(modelget.kept(tmp, 'a/b:Q5'), 0); assert.equal(modelget.kept(path.join(tmp, 'no'), 'a/b:Q4'), 0);

  // 4. The engine: a refused download is tried again, and the slow build that llama.app's script then took does not stay.
  const quiet = console.log; console.log = () => {};
  let n = 0; const said = []; await engine.steady(t => said.push(t), 'w', async again => { n++; assert.equal(again, n > 1); return n < 3 ? 'Probing CUDA...\nFound: 120\nDownloading llama...\nFailed to download\nProbing Vulkan...' : 'Installation completed successfully'; }, [0, 0, 0]); assert.equal(n, 3);
  n = 0; await engine.steady(() => {}, 'w', async () => { n++; return 'Failed to download'; }, [0, 0]); assert.equal(n, 3, 'a card without a build of its own: the last result counts');
  n = 0; await assert.rejects(engine.steady(() => {}, 'w', async () => { n++; throw Object.assign(new Error('no'), { text: 'Failed to download' }); }, [0]), /no/); assert.equal(n, 2);
  n = 0; await assert.rejects(engine.steady(() => {}, 'w', async () => { n++; throw new Error('other'); }, [0]), /other/); assert.equal(n, 1);
  console.log = quiet; fs.rmSync(tmp, { recursive: true, force: true }); console.log('first install: all passed');
})().catch(e => { console.error(e); process.exit(1); });
