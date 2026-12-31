// 2.217: the real question to Windows (setup.js LOOK_WINDOWS), in Windows' own PowerShell, with a made-up laptop's cards in the registry:
// an Intel chip that says 37 GB and an Nvidia card with 24 GB. And the computer as it is, unchanged.  Needs Windows.
'use strict';
const assert = require('node:assert'), { execFileSync } = require('node:child_process');
const setup = require('../app/core/lib/setup'), cards = require('../app/core/lib/cards'), G = 1024 ** 3;
const ps = t => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"; ' + t, 'utf16le').toString('base64')], { encoding: 'utf8' });
const T = 'HKCU:\\Software\\OakbloomTest246', CLASS = '{4d36e968-e325-11ce-bfc1-08002be10318}';
const list = [['Intel(R) Graphics', 37 * G, 'PCI\\VEN_8086&DEV_7D67&SUBSYS_1&REV_06\\3&11583659&0&10', '(0,2,0)'], ['NVIDIA GeForce RTX 5090 Laptop GPU', 24463 * 1048576, 'PCI\\VEN_10DE&DEV_2C58&SUBSYS_1&REV_A1\\4&2283F625&0&0008', '(2,0,0)']];
const make = list.map(([name, bytes, id, at], i) => `
  $c = New-Item -Force -Path '${T}\\Class\\${CLASS}\\000${i}'; Set-ItemProperty -LiteralPath $c.PSPath DriverDesc '${name}'
  New-ItemProperty -LiteralPath $c.PSPath -Name 'HardwareInformation.qwMemorySize' -PropertyType QWord -Value ${bytes} | Out-Null
  $e = New-Item -Force -Path '${T}\\Enum\\${id}'; Set-ItemProperty -LiteralPath $e.PSPath Driver '${CLASS}\\000${i}'
  Set-ItemProperty -LiteralPath $e.PSPath LocationInformation '@System32\\drivers\\pci.sys,#65536;PCI bus %1, device %2, function %3;${at}'`).join('\n');
// Only the list of cards Windows sees now is made up (in the text: a function of that name would also answer PowerShell's own questions); everything else is asked for real.
const fake = list.map(c => `[pscustomobject]@{ Name = '${c[0]}'; PNPDeviceID = '${c[2]}' }`).join('; ');
const swap = (t, a, b) => { assert(t.includes(a), a); return t.split(a).join(b); };
const script = swap(swap(swap(setup.LOOK_WINDOWS, 'Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue', fake), 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class', `${T}\\Class`), 'HKLM:\\SYSTEM\\CurrentControlSet\\Enum', `${T}\\Enum`);
(async () => {
  try {
    ps(make);
    const raw = JSON.parse(ps(script)), gpus = cards.fromWindows(raw); console.log(JSON.stringify(raw)); console.log(JSON.stringify(gpus));
    assert.equal(raw.places.length, 2); assert.equal(raw.gpus[0].vram, 37 * G);
    assert.deepEqual(gpus.map(g => [g.name, g.vram, !!g.builtIn]), [[list[1][0], list[1][1], false], [list[0][0], 0, true]]);
    // 2.218: an Nvidia card whose driver is missing: Windows shows only its own basic driver. The list of devices is made up too.
    const DEV = `Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'PCI\\\\VEN[_]10DE%'" -ErrorAction SilentlyContinue`, card = c => `[pscustomobject]@{ HardwareID = @('PCI\\VEN_10DE&DEV_2C58&CC_${c}00', 'PCI\\VEN_10DE&DEV_2C58&CC_${c}'); CompatibleID = $null }`;
    assert.equal(raw.bare, false, 'no such card in this computer');
    for (const [c, bare] of [['0300', true], ['0302', true], ['0403', false]]) assert.equal(JSON.parse(ps(swap(script, DEV, card(c)))).bare, bare, `class ${c}`);
    assert.equal(JSON.parse(ps(`@{ n = @(Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'PCI\\\\VEN[_]%'").Count } | ConvertTo-Json`)).n >= 0, true, 'Windows takes the question');
  } finally { ps(`Remove-Item -Recurse -Force '${T}' -ErrorAction SilentlyContinue`); }
  const h = await setup.hardware(); console.log(JSON.stringify(h)); assert(h.ram > G && Array.isArray(h.gpus) && !h.waits);
  console.log('T246 WINDOWS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
