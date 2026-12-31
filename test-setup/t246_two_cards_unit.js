// 2.217: a computer with graphics built into the processor and a separate card: the separate one counts, whatever memory the built-in one
// says it has (Intel's Windows driver counts what it may borrow: 37 GB on a computer with 64 GB). Simulated computers.
//   node test-setup/t246_two_cards_unit.js      (the last part needs Linux)
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const G = 1024 ** 3, setupFile = '../app/core/lib/setup';
if (process.env.OAK_T246) { require(setupFile).hardware().then(h => console.log(JSON.stringify(h.gpus.map(g => [g.name, g.vram, !!g.builtIn])))); return; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't246-')); process.env.OAK_DATA = tmp;
const cards = require('../app/core/lib/cards'), setup = require(setupFile), upgrade = require('../app/core/lib/upgrade'), { lacks } = require('../app/core/lib/notyet');

// 1. What Windows says about a computer. Each card: name, GB as its driver says, bus, device.
const CLASS = '{4d36e968-e325-11ce-bfc1-08002be10318}\\';
const pci = (bus, dev) => `@System32\\drivers\\pci.sys,#65536;PCI bus %1, device %2, function %3;(${bus},${dev},0)`;
const windows = (ram, list, { places = true, gone = [] } = {}) => {
  const all = [...list, ...gone].map(([name, gb], i) => ({ key: `000${i}`, name, vram: gb * G, driver: '1' }));
  const gpus = cards.fromWindows({ gpus: all, present: list.map(c => c[0]), places: places ? list.map((c, i) => ({ key: `${CLASS}000${i}`, at: pci(c[2], c[3]) })) : [] });
  return { ram: ram * G, gpus, gpu: gpus[0] || null };
};
const IGPU = ['Intel(R) Graphics', 37, 0, 2], N5090 = ['NVIDIA GeForce RTX 5090 Laptop GPU', 23.9, 2, 0], N4070 = ['NVIDIA GeForce RTX 4070 Laptop GPU', 8, 1, 0];
for (const o of [{}, { places: false }]) for (const list of [[IGPU, N5090], [N5090, IGPU]]) {
  const h = windows(63.4, list, o);
  assert.equal(h.gpu.name, N5090[0]); assert.equal(h.gpu.vram, 23.9 * G); assert.equal(h.gpus.length, 2);
  assert.equal(setup.autoFor(h), setup.MODEL); assert.equal(setup.fitOf(h, setup.MODEL.approxBytes), 'split'); assert.equal(setup.GLIMMER.fits(h), true);
}
// The same chip beside a small card: never more than the card has.
let h = windows(63.4, [IGPU, N4070]);
assert.equal(h.gpu.name, N4070[0]); assert.equal(setup.GLIMMER.fits(h), false); assert.equal(setup.gemmaFor(h), setup.GEMMA_SMALL);
assert.match(lacks({ needs: { ram: 1, vram: 11e9 } }, h), /a graphics card with 8 GB/);
h = windows(31.7, [IGPU, ['NVIDIA GeForce RTX 3060 Laptop GPU', 6, 1, 0]]); assert.equal(setup.autoFor(h), setup.GEMMA_SMALL);
// Only the chip: no memory of its own.
h = windows(63.4, [IGPU]); assert.equal(h.gpu.vram, 0); assert.equal(h.gpu.builtIn, true); assert.equal(setup.GLIMMER.fits(h), false);
assert.match(lacks({ needs: { ram: 1, vram: 11e9 } }, h), /no separate graphics card/);
// A card that was taken out does not count; one card alone is as before; two separate cards: the larger.
assert.equal(windows(64, [IGPU], { gone: [N5090] }).gpus.length, 1);
assert.equal(windows(64, [N4070]).gpu.vram, 8 * G);
assert.equal(windows(64, [['Intel(R) Arc(TM) B580 Graphics', 12, 4, 0], N5090, IGPU]).gpu.name, N5090[0]);
// Other pairs: AMD's chip with much memory set aside; a driver that names no size for the separate card; a USB screen adapter.
assert.equal(windows(48, [['AMD Radeon(TM) 890M Graphics', 16, 100, 0], N4070]).gpu.name, N4070[0]);
assert.equal(windows(64, [IGPU, [N5090[0], 0, 2, 0]]).gpu.name, N5090[0]);
assert.equal(windows(64, [['DisplayLink USB Device', 0, 0, 0], IGPU]).gpu.name, IGPU[0]);
h = windows(32, [['AMD Radeon(TM) 8060S Graphics', 96, 100, 0]]); assert.equal(h.gpu.vram, 96 * G, "AMD's own part is really its own");

// 2. Built in or separate, by name and place.
const at = (bus, device) => ({ bus, device });
for (const [name, place, want] of [
  ['Intel(R) UHD Graphics 770', at(0, 2), true], ['Intel(R) Iris(R) Xe Graphics', null, true], ['Intel(R) Arc(TM) Graphics', null, true], ['Intel(R) Arc(TM) 140V GPU (16GB)', at(0, 2), true],
  ['Intel(R) Arc(TM) B390 GPU', at(0, 2), true], ['Intel(R) Arc(TM) B390 GPU', null, true], ['Intel(R) Arc(TM) B580 Graphics', at(3, 0), false], ['Intel(R) Arc(TM) B580 Graphics', null, false],
  ['Intel(R) Arc(TM) A770 Graphics', null, false], ['Intel(R) Arc(TM) A370M Graphics', null, false], ['Intel(R) Arc(TM) Pro B50 Graphics', null, false], ['Intel(R) Arc(TM) C780 Graphics', at(3, 0), false], ['Battlemage G21 [Arc B580]', at(3, 0), false],
  ['AMD Radeon(TM) Graphics', at(100, 0), true], ['AMD Radeon 780M Graphics', null, true], ['AMD Radeon(TM) RX Vega 10 Graphics', null, true], ['Renoir [Radeon RX Vega 6 (Ryzen 4000/5000 Mobile Series)]', null, true], ['Granite Ridge [Radeon Graphics]', null, true],
  ['AMD Radeon RX 7900 XTX', at(3, 0), false], ['AMD Radeon RX 7600M XT', null, false], ['Radeon RX Vega 64', null, false], ['AMD Radeon Pro W7900', null, false], ['Navi 48 [Radeon RX 9070/9070 XT/9070 GRE]', null, false],
  ['NVIDIA GeForce RTX 5090 Laptop GPU', at(2, 0), false],
]) assert.equal(cards.builtIn({ name, place }), want, `${name} ${JSON.stringify(place)}`);
assert.deepEqual(cards.placeOf('PCI bus 1, device 0, function 0'), at(1, 0)); assert.deepEqual(cards.placeOf(pci(0, 2)), at(0, 2)); assert.deepEqual(cards.placeOf('0000:c1:00.0'), at(193, 0)); assert.equal(cards.placeOf(''), null);

// 3. Oakbloom was set up while it took the chip for the card: put right at the next start, at once, without "this computer now has...".
const Q = setup.MODEL.id, sup = { fitCtx: true }, o = { ids: [Q], bytesOf: () => setup.MODEL.approxBytes, sup };
const file = path.join(tmp, 'hardware.json'), was = { ram: 63.4 * G, gpu: { name: IGPU[0], vendor: 'intel', vram: 37 * G } }, now = windows(63.4, [IGPU, N5090]);
const ctx = () => (setup.iniSections(setup.readIni())[Q] || {})['ctx-size'], u = upgrade.make({ setup, dataDir: tmp });
fs.writeFileSync(file, JSON.stringify({ hw: was }));
assert.equal(ctx(), undefined); assert.equal(u.check({ hw: now, ...o }), true); assert.equal(ctx(), String(setup.BIG_CTX)); assert.equal(u.notice(), null); assert.equal(u.check({ hw: now, ...o }), false);
// A card that is really put in later is still told.
fs.writeFileSync(file, '{}'); u.check({ hw: windows(63.4, [IGPU]), ...o }); u.check({ hw: now, ...o }); assert.equal(u.notice().nvidia, true);

// 4. The same on Linux, with drivers that answer and with an Intel driver that does not (then the engine would name the computer's memory).
if (process.platform === 'linux') {
  const look = (name, list, engine = '') => {
    const d = path.join(tmp, name), bin = path.join(d, 'bin'); fs.mkdirSync(bin, { recursive: true });
    const sh = (f, t) => fs.writeFileSync(f, `#!/bin/sh\n${t}\n`, { mode: 0o755 });
    list.forEach(([vendor, slot, , vram], i) => {
      const dev = path.join(d, 'drm', `card${i}`, 'device'), drv = { '0x8086': 'xe', '0x1002': 'amdgpu', '0x10de': 'nvidia' }[vendor]; fs.mkdirSync(path.join(dev, 'drm', `renderD${128 + i}`), { recursive: true }); fs.mkdirSync(path.join(d, 'drv', drv), { recursive: true });
      for (const [f, t] of [['class', '0x030000'], ['vendor', vendor], ['uevent', `PCI_SLOT_NAME=${slot}`], ...(vram ? [['mem_info_vram_total', String(vram * G)]] : [])]) fs.writeFileSync(path.join(dev, f), t + '\n');
      fs.symlinkSync(path.join(d, 'drv', drv), path.join(dev, 'driver'));
    });
    sh(path.join(bin, 'python3'), 'exit 1');
    sh(path.join(bin, 'lspci'), `case "$3" in ${list.map(c => `${c[1]}) echo 'x "VGA" "Maker" "${c[2]}"';;`).join(' ')} esac`);
    sh(path.join(bin, 'nvidia-smi'), "echo 'NVIDIA GeForce RTX 5090 Laptop GPU, 24463, 00000000:02:00.0'");
    if (engine) sh(path.join(d, 'llama'), `echo '${engine}'`);
    return JSON.parse(execFileSync(process.execPath, [__filename], { encoding: 'utf8', env: { ...process.env, OAK_T246: '1', OAK_DATA: d, OAK_SYS_DRM: path.join(d, 'drm'), OAK_LLAMA_BIN: path.join(d, 'llama'), PATH: `${bin}:${process.env.PATH}` } }));
  };
  const chip = ['0x8086', '0000:00:02.0', 'Arrow Lake-S [Intel Graphics]'], nv = ['0x10de', '0000:02:00.0', 'GN22 [GeForce RTX 5090 Max-Q / Mobile]'];
  let r = look('intel-nvidia', [chip, nv], '  Vulkan0: Intel(R) Graphics (48000 MiB, 40000 MiB free)');
  assert.deepEqual(r, [[N5090[0], 24463 * 1024 * 1024, false], [chip[2], 0, true]]);
  r = look('amd-amd', [['0x1002', '0000:c4:00.0', 'Strix [Radeon 880M / 890M]', 16], ['0x1002', '0000:03:00.0', 'Navi 33 [Radeon RX 7600M XT]', 8]]);
  assert.deepEqual(r.map(g => g[2]), [false, true]); assert.equal(r[0][1], 8 * G);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('T246 TWO CARDS PASSED');
