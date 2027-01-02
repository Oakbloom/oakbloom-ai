// Oakbloom Core - setup: reads the hardware, suggests a model,
// writes safe presets, downloads the model through Llama's own engine and runs a self-test.
// Windows work goes through Windows' own signed tools (powershell.exe, explorer.exe).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const safefile = require('./safefile');

// Oakbloom's own engine settings (a llama.cpp models-preset file). The engine reads it directly.
const INI = path.join(process.env.OAK_DATA || path.join(os.homedir(), '.oakbloom2'), 'models.ini');
const LLAMA_USER_INI = path.join(os.homedir(), '.llama', 'models.user.ini');   // the Llama app's file, copied once
const GiB = 1024 ** 3;

// ---------- PowerShell (Windows' own, signed) ----------
function ps(script, timeout = 60000) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('This step needs Windows.'));
    const encoded = Buffer.from('$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"; ' + script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) => {
        if (err) return reject(new Error((String(errOut || '').trim().split(/\r?\n/).filter(Boolean).pop()) || err.message));
        resolve(String(out || '').trim());
      });
  });
}
const psJson = async (script, timeout) => { const t = await ps(script, timeout); return t ? JSON.parse(t) : null; };

// ---------- hardware ----------
const cards = require('./cards');   // which of them is the fast one
const nvidia = require('./nvidia');
let hwCache = null, hwOpen = false, hwEngine = '', hwAt = 0;
const engineStamp = () => { try { const { exe } = require('./engine').state, st = fs.statSync(exe); return `${st.size}:${st.mtimeMs}`; } catch { return ''; } };
// again: the user asks for a new look (2.218). A driver that arrives while Oakbloom is open was not seen before Oakbloom was started anew.
async function hardware({ again = false } = {}) {
  if (hwCache && !hwCache.waits) again = false;            // nothing is missing: the computer stays the same while Oakbloom runs
  if (again && Date.now() - hwAt > 2000) hwCache = null;
  const h = await lookAtHardware();
  // 2.180.1: the free disk is looked at each time (the rest stays the same while Oakbloom runs): after the user had made room,
  // Setup still said that a model does not fit.
  if (!process.env.OAK_TEST_HARDWARE) try { const st = fs.statfsSync(os.homedir()); h.freeDisk = st.bavail * st.bsize; } catch { /* as it was */ }
  return h;
}
async function lookAtHardware() {
  if (process.env.OAK_TEST_HARDWARE) return JSON.parse(fs.readFileSync(process.env.OAK_TEST_HARDWARE, 'utf8'));   // tests: a simulated computer
  if (process.platform === 'linux') {
    // 2.158: a card whose memory nobody could say is asked about again once the engine is there (or another build of it).
    const eng = engineStamp();
    if (!hwCache || (hwOpen && eng !== hwEngine)) { const r = await hardwareLinux(); hwAt = Date.now(); hwEngine = eng; hwOpen = r.open; hwCache = r.hw; }
    return hwCache;
  }
  if (hwCache) return hwCache;
  const raw = await psJson(LOOK_WINDOWS), gpus = cards.fromWindows(raw); hwAt = Date.now();
  hwCache = { ram: raw.ram, cpu: raw.cpu, cores: raw.cores || 0, logical: raw.logical || 0, fast: raw.fast || 0, gpus, gpu: gpus[0] || null, ...(raw.bare && !gpus.some(g => g.vendor === 'nvidia') ? { waits: nvidia.windows() } : {}), freeDisk: raw.freeDisk, diskName: raw.diskName };
  return hwCache;
}
const LOOK_WINDOWS = String.raw`
    # 2.209: the fast cores. Windows gives each core a class; where there are slow ones beside them, the fast ones have the highest.
    $fast = 0
    try {
      Add-Type -Namespace Oak -Name Cores -MemberDefinition '[DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetLogicalProcessorInformationEx(int what, byte[] into, ref int size);'
      $size = 0; [void][Oak.Cores]::GetLogicalProcessorInformationEx(0, $null, [ref]$size); $b = New-Object byte[] $size
      if ($size -gt 0 -and [Oak.Cores]::GetLogicalProcessorInformationEx(0, $b, [ref]$size)) {
        $classes = @(for ($i = 0; $i -lt $size; $i += [BitConverter]::ToInt32($b, $i + 4)) { [int]$b[$i + 9] })
        $fast = @($classes | Where-Object { $_ -eq ($classes | Measure-Object -Maximum).Maximum }).Count
      }
    } catch { }
    $cs = Get-CimInstance Win32_ComputerSystem
    $chips = @(Get-CimInstance Win32_Processor); $cpu = $chips[0].Name
    $cores = ($chips | Measure-Object NumberOfCores -Sum).Sum; $logical = ($chips | Measure-Object NumberOfLogicalProcessors -Sum).Sum
    $gpus = @()
    $key = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
    foreach ($k in (Get-ChildItem $key -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' })) {
      $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
      if (-not $p -or -not $p.DriverDesc) { continue }
      $q = $p.'HardwareInformation.qwMemorySize'
      $m = $p.'HardwareInformation.MemorySize'
      $v = 0
      if ($q -is [byte[]]) { $v = [BitConverter]::ToUInt64($q, 0) } elseif ($q) { $v = [uint64]$q }
      if (-not $v -and $m) { if ($m -is [byte[]]) { $v = [BitConverter]::ToUInt32($m, 0) } else { $v = [uint64]$m } }
      $gpus += [pscustomobject]@{ key = [string]$k.PSChildName; name = [string]$p.DriverDesc; vram = [uint64]$v; driver = [string]$p.DriverVersion }
    }
    $now = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue)
    $present = @($now | ForEach-Object { [string]$_.Name })
    # 2.217: where each card sits on the PCI bus, and which of the keys above is its driver's: tells a chip built into the processor.
    $places = @($now | Where-Object { $_.PNPDeviceID } | ForEach-Object {
      $e = Get-ItemProperty -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Enum\' + $_.PNPDeviceID) -ErrorAction SilentlyContinue
      if ($e) { [pscustomobject]@{ key = [string]$e.Driver; at = [string]$e.LocationInformation } }
    })
    # 2.218: an Nvidia card (class 03: display) without a driver: Windows shows it as a basic adapter, or as a device it knows nothing about.
    $bare = @(Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'PCI\\VEN[_]10DE%'" -ErrorAction SilentlyContinue | Where-Object { @($_.HardwareID) + @($_.CompatibleID) -match 'CC_03' }).Count -gt 0
    $drive = (Get-Item $env:USERPROFILE).PSDrive
    [pscustomobject]@{ ram = [uint64]$cs.TotalPhysicalMemory; cpu = [string]$cpu; cores = [int]$cores; logical = [int]$logical; fast = [int]$fast; gpus = $gpus; present = $present; places = $places; bare = [bool]$bare; freeDisk = [uint64]$drive.Free; diskName = $drive.Name } | ConvertTo-Json -Depth 4 -Compress`;

// Linux (2.75): the same facts from the kernel. Graphics cards from /sys/class/drm (vendor, PCI slot), their memory from
// the driver (amdgpu: mem_info_vram_total; Intel, 2.158: gpumem.py), nvidia-smi for Nvidia, and else from the engine itself
// (llama --list-devices names every card it can use with its memory). Until 2.158 only the engine knew an Intel card's
// memory, so before the engine was installed Setup saw 0 GB and suggested the smaller Qwen 4.
const run = (cmd, args, timeout = 15000) => new Promise(resolve => execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out || ''))));
const readNum = f => { try { const n = Number(String(fs.readFileSync(f, 'utf8')).trim()); return Number.isFinite(n) ? n : 0; } catch { return 0; } };
const SYS_DRM = process.env.OAK_SYS_DRM || '/sys/class/drm';   // tests: a made-up computer
async function hardwareLinux() {
  const VENDOR = { '0x10de': 'nvidia', '0x8086': 'intel', '0x1002': 'amd' };
  const gpus = [];
  let found = []; try { found = fs.readdirSync(SYS_DRM).filter(n => /^card\d+$/.test(n)); } catch {}
  for (const c of found) {
    const dev = path.join(SYS_DRM, c, 'device');
    let cls = ''; try { cls = fs.readFileSync(path.join(dev, 'class'), 'utf8').trim(); } catch { continue; }
    if (!/^0x03/.test(cls)) continue;                                   // display controllers only
    let vendorId = ''; try { vendorId = fs.readFileSync(path.join(dev, 'vendor'), 'utf8').trim(); } catch {}
    const slot = (/PCI_SLOT_NAME=(\S+)/.exec((() => { try { return fs.readFileSync(path.join(dev, 'uevent'), 'utf8'); } catch { return ''; } })()) || [])[1] || '';
    let device = ''; try { device = fs.readFileSync(path.join(dev, 'device'), 'utf8').trim(); } catch {}   // 2.170: which Intel card it is
    let name = slot ? (/^\S+\s+"[^"]*"\s+"[^"]*"\s+"([^"]+)"/.exec(await run('lspci', ['-mm', '-s', slot])) || [])[1] || '' : '';
    let vram = readNum(path.join(dev, 'mem_info_vram_total'));
    const driver = path.basename((() => { try { return fs.realpathSync(path.join(dev, 'driver')); } catch { return ''; } })());
    const vendor = VENDOR[vendorId] || 'other', own = cards.builtIn({ name, vendor, place: cards.placeOf(slot) });   // 2.217
    let shared = false;                                                 // built into the processor: no memory of its own
    if (!vram && vendorId === '0x8086' && /^(xe|i915)$/.test(driver)) {
      let node = ''; try { node = fs.readdirSync(path.join(dev, 'drm')).find(n => /^renderD\d+$/.test(n)) || ''; } catch {}
      const said = node ? (await run('python3', ['-I', path.join(__dirname, 'gpumem.py'), driver, `/dev/dri/${node}`])).trim() : '';
      if (/^\d+$/.test(said)) { vram = Number(said); shared = !vram; }
      else shared = own;                                                // 2.217: no answer: the engine would name the computer's memory
    }
    gpus.push({ name: name || `${(VENDOR[vendorId] || 'other')} graphics (${slot || c})`, vram, driver, vendor, device, slot, shared, ...(shared || (own && vendor === 'amd') ? { builtIn: true } : {}) });
  }
  // Nvidia: its own tool knows the memory (and the proper name).
  if (gpus.some(g => g.vendor === 'nvidia')) {
    const smi = (await run('nvidia-smi', ['--query-gpu=name,memory.total,pci.bus_id', '--format=csv,noheader,nounits'])).trim();
    const rows = (smi || (await run('python3', ['-I', path.join(__dirname, 'gpumem.py'), 'nvidia'])).trim()).split('\n').filter(Boolean);   // 2.218: the driver without nvidia-smi
    for (const r of rows) {
      const [n, mib, bus] = r.split(',').map(x => x.trim());
      const g = gpus.find(x => x.vendor === 'nvidia' && bus && bus.toLowerCase().endsWith(x.slot.toLowerCase())) || gpus.find(x => x.vendor === 'nvidia' && !x.vram);
      if (g) { g.name = n || g.name; g.vram = (Number(mib) || 0) * 1024 * 1024; }
    }
  }
  // Still unknown, or no proper name (no lspci): ask the engine, which lists each card with its memory. Never for a chip
  // without memory of its own: the engine lists it with a share of the computer's memory.
  const unnamed = g => /^\w+ graphics \(/.test(g.name), ask = g => !g.shared && (!g.vram || unnamed(g));
  if (gpus.some(ask)) {
    const eng = require('./engine');
    if (fs.existsSync(eng.state.exe)) {
      const text = (await run(eng.state.exe, ['--list-devices'], 30000)) || (await run(eng.state.exe, ['serve', '--list-devices'], 30000));
      for (const m of text.matchAll(/^\s*(?:Vulkan|CUDA|ROCm|SYCL)\d+:\s*(.+?)\s*\((\d+) MiB/gm)) {
        const want = m[1].toLowerCase(), bytes = Number(m[2]) * 1024 * 1024;
        const left = gpus.filter(x => ask(x) && (!x.vram || Math.abs(x.vram - bytes) < GiB));
        const g = left.find(x => want.includes(x.vendor === 'other' ? '' : x.vendor)) || left.find(x => !x.vram);
        if (g) { if (!g.vram) g.vram = bytes; if (unnamed(g)) g.name = m[1]; }
      }
    }
  }
  const open = gpus.some(g => !g.vram && !g.shared);
  gpus.forEach(g => { delete g.shared; });
  cards.sort(gpus);
  // 2.218: an Nvidia card that still has no memory: its driver is missing or not running. Why, and what to do.
  const bare = gpus.find(g => g.vendor === 'nvidia' && !g.vram), waits = bare ? await nvidia.lookLinux(bare) : null;
  let freeDisk = 0; try { const st = fs.statfsSync(os.homedir()); freeDisk = st.bavail * st.bsize; } catch {}
  return { open, hw: { ram: os.totalmem(), cpu: ((os.cpus()[0] || {}).model || '').trim(), gpus, gpu: gpus[0] || null, ...(waits ? { waits } : {}), freeDisk, diskName: 'home' } };
}

// ---------- the model, its size and presets ----------
// Models that do not write text (embedding and classifier/"decision" models).
const NOT_CHAT = /embedding|rerank|laya|classif|guard\b/i;
const canChat = (...names) => !names.some(n => NOT_CHAT.test(String(n || '')));

// Real download size of a Hugging Face model (all GGUF parts of that quant), cached.
const sizeCache = new Map();
// 2.71.1: helper files next to a model (small draft models for guessing, imatrix data). llama.cpp never takes one of
// these as the model (common/download.cpp sidecars: mmproj, mtp-, dflash-, eagle3-, dspark-), so Oakbloom must not either:
// Unsloth added MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf (240 MB), which made ":Q4_K_M" look like a 1.1 GB download.
const isSidecar = f => /(mtp|dflash|eagle3|dspark)-|imatrix/.test(String(f).split(/[\/\\]/).pop());   // as llama.cpp: file name, lower case
async function hfSize(id) {
  if (sizeCache.has(id)) return sizeCache.get(id);
  const [repo, quant] = id.split(':');
  try {
    const r = await fetch(`https://huggingface.co/api/models/${repo}/tree/main?recursive=true`, { headers: { 'User-Agent': 'Oakbloom' }, signal: AbortSignal.timeout(10000) });
    const files = await r.json();
    // Group the GGUF files (one group = one model file, possibly split into parts) and take the group
    // whose name ends with exactly this quant, preferring the plain one over variants such as "UD-".
    const q = String(quant || '').toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const groups = new Map();
    for (const f of files || []) {
      const n = String(f.path || '');
      if (!/\.gguf$/i.test(n) || /mmproj/i.test(n) || isSidecar(n)) continue;   // 2.71.1: not the 240 MB MTP/dflash-…-Q4_K_M draft
      const base = n.replace(/-\d{5}-of-\d{5}\.gguf$/i, '').replace(/\.gguf$/i, '');
      if (!new RegExp(`(^|[-_./])${q}$`, 'i').test(base)) continue;
      groups.set(base, (groups.get(base) || 0) + ((f.lfs && f.lfs.size) || f.size || 0));
    }
    const names = [...groups.keys()].sort((a, b) => (/ud-/i.test(a) - /ud-/i.test(b)) || a.split('/').length - b.split('/').length || a.length - b.length);
    const bytes = names.length ? groups.get(names[0]) : 0;
    sizeCache.set(id, bytes || null);
    return bytes || null;
  } catch { return null; }
}

// 2.71: ONE model. Oakbloom runs Qwen 4 35B-A3B in Unsloth's Q4_K_M (2026-12-18: fewer choices, so every
// setting and test is tuned for the model everyone uses). Only Unsloth's "UD-Q4_K_M" exists in that repo; ":Q4_K_M"
// finds it, like ":Q5_K_M" found UD-Q5_K_M. 23.66 + 11.52 GB (the shared n-gram part) + 0.90 GB vision file.
// Its KV cache is tiny (32k is about 0.7 GB), so the file size decides.
// 2.100: still one model, in two sizes, and Oakbloom picks the size from the computer (2026-12-21). On a laptop
// with an 8 GB card and 32 GB of memory (RTX 4070) Q4_K_M filled the memory to 96 % next to QuickSurface: reading
// 494 tokens took 71 s and the engine was stopped as silent again and again. Unsloth's UD-IQ4_XS (20.52 + 11.52 GB,
// about 3 GB less) ran well on that laptop before 2.71. So: graphics card + system memory together at least 46 GiB
// (a 16 GB card with 32 GB, or 64 GB of memory) -> Q4_K_M; less -> IQ4_XS; below an 8 GB card or 32 GB -> too small.
const vram = h => (h && h.gpu ? h.gpu.vram : 0);
const total = h => vram(h) + ((h && h.ram) || 0);
const BIG_TOTAL = 46 * GiB;
const enough = h => ((h && h.ram) || 0) >= 31 * GiB && vram(h) >= 7.5 * GiB;
const MODEL = { id: 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', name: 'Qwen 4 35B-A3B', quant: 'Q4_K_M', size: 'larger', vision: true, approxBytes: 36.08e9,
  maker: 'Alibaba', speed: { pct: 26, text: 'Medium' }, best: 'Best for questions and chat', blurb: 'Very good answers and tool use. Sees images.',
  needs: 'a graphics card with 8 GB, and graphics card and memory together of about 46 GB (for example 16 GB + 32 GB, or 64 GB of memory)',
  fits: h => enough(h) && total(h) >= BIG_TOTAL,
  // The one switch left (2.35, kept in 2.71): the same model with its refusals taken out by OS-Software
  // (Heretic v3: refuses 2 of 208 harmful prompts, MMLU 81.51 % vs 81.58 %, experts untouched). It has no Q4_K_M;
  // UD-Q4_K_XL is the nearest (24.72 + 11.52 GB + 0.90 GB vision, about 1 GB more). Used instead of the original once the
  // user turned "Show uncensored versions" on (after the warning) and downloaded it.
  // 2.71.2: the id is ":Q4_K_XL" (the engine lists its files under that name, without "UD-", like ":Q4_K_M" for UD-Q4_K_M;
  // with ":UD-Q4_K_XL" Oakbloom never saw it as installed). llama.cpp downloads the same UD-Q4_K_XL files either way.
  uncensored: { id: 'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:Q4_K_XL', by: 'OS-Software', quant: 'UD-Q4_K_XL', approxBytes: 37.14e9 } };
// 2.100: the same model, smaller (Unsloth UD-IQ4_XS: 20.52 + 11.52 GB + 0.90 GB vision), for 8-15 GB cards with 32 GB.
// Its uncensored version is the same Heretic v3 in UD-IQ4_XS (same sizes; part 2 is byte for byte Unsloth's shared part).
const SMALL = { id: 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS', name: 'Qwen 4 35B-A3B', quant: 'IQ4_XS', size: 'smaller', vision: true, approxBytes: 32.94e9,
  maker: 'Alibaba', speed: { pct: 26, text: 'Medium' }, best: 'Best for questions and chat', blurb: 'Very good answers and tool use. Sees images.',
  needs: 'a graphics card with 8 GB and 32 GB of memory',
  fits: h => enough(h),
  uncensored: { id: 'OS-Software/Qwen4-35B-A3B-Uncensored-Heretic-v3-GGUF:IQ4_XS', by: 'OS-Software', quant: 'UD-IQ4_XS', approxBytes: 32.94e9 } };
const MODELS = [MODEL, SMALL];
// 2.105: speed (the bar in Setup) = how soon an answer is ready: reading 3,000 tokens and writing 500, as measured on the test PC:
// Gemma 4 12B 8 s (2.105.1, with its guess-ahead file; 13 s without), Qwen 4 30 s. pct 0 = never measured on such a computer.
const speedOf = (m, h) => (typeof m.speed === 'function' ? m.speed(h) : m.speed);
const presetOf = (m, h) => (typeof m.preset === 'function' ? m.preset(h) : m.preset) || {};
// The size for this computer. Unknown hardware: the larger one (as before 2.100).
const pickFor = h => (!h || h.error || MODEL.fits(h) ? MODEL : SMALL);
// 2.117 (2026-12-23): Muse Glimmer 1.5 30B instead of Mistral 5 Nano, which made mistakes and was very slow on the test PC.
// Meta's own files, trained for 4 bits: 15.69 GB + 1.66 GB picture file + 1.88 GB guess-ahead file (DFlash-2). Every word
// goes through the whole model (it is not a mixture of experts like Qwen 4), so it is only quick when all of it is on the
// graphics card: with 24 GB. Published measurements: 18.6 GB of card memory at most without the
// guess-ahead file and 19.3-20.3 GB with it (Nvidia L4 24 GB, 64k-128k context, no pictures); that file took writing from
// 14.5 to 24.4 tok/s there, and on an RTX 3090 from 46 to 191.
// Tried 2026-12-23 with the signed b13499 (the 2-bit size, on a processor): all three files load, guessing ahead works.
// Pictures need b13489 or newer.
const GLIMMER = { id: 'meta-models/Muse-Glimmer-1.5-30B-GGUF:Q4_K', name: 'Muse Glimmer 1.5', short: 'Glimmer', maker: 'Meta', quant: 'INT4-Q4_K',
  vision: true, visionBytes: 1.66e9, approxBytes: 19.23e9, engine: 'b13499',
  // Measured on an RTX 5090 Laptop (24 GB, CUDA, b13499, 64k, 2027-01-01): reads about 1,780 tok/s and writes 92-162 (Qwen 4 there 1,420
  // and 61-95), but it thinks more: 34 everyday jobs took 710 s, Qwen 4's 651 and 687. So the same bar as Qwen 4. 20.3 GB of the card in use.
  speed: { pct: 26, text: 'Medium' }, best: 'Best for files, code and CAD',
  blurb: 'Thinks longer before it answers. Sees images.',
  needs: 'a graphics card with 24 GB and 16 GB of memory',
  fits: h => ((h && h.ram) || 0) >= 15 * GiB && vram(h) >= 22 * GiB,
  // 2.105: why it is greyed on this computer.
  lack: h => (vram(h) < 22 * GiB ? 'Needs a graphics card with 24 GB.' : `Needs 16 GB of memory. This computer has ${Math.round(((h && h.ram) || 0) / GiB)} GB.`),
  // Its guess-ahead file comes with the model: the engine downloads it when asked (sidecars), from either version's page,
  // and removes it with the model. 15 ahead is what its makers and the measurements above use (it was trained for 16).
  sidecars: ['mmproj', 'dflash'], sidecarBytes: 1.88e9,
  // Written into its own section of the engine settings when it is downloaded (never over values the user set). A fixed
  // context, as for Gemma: the engine does not count the guess-ahead file when it sizes the context itself.
  preset: { 'ctx-size': 65536, 'spec-type': 'draft-dflash2', 'spec-draft-n-max': 15 },
  // Its uncensored version: nokeep's Unbound of the same 4-bit weights, the one with the most published tests of the very
  // file (refuses 2 of 128 where the original refuses about 85 %; 89.0 % vs 86.3 % on 300 MMLU questions, 98.2 vs 99.4 % on
  // HumanEval, tool calls 95 of 100 like the original; the maker's own numbers). Passed over: AtomicChat's, the most
  // downloaded (follows 34 % at full thinking), synthetic0x's Heretic (follows 61 % with thinking off), dealignai's (its own
  // licence), Kujirachan's (no picture file; 11 % worse perplexity). Checked by hand 2026-12-23, every table read in full
  // against Meta's file: same settings, word list and chat template; of 731 tables only attn_output and ffn_down in the 52
  // layers changed (104); its picture and guess-ahead files are Meta's byte for byte. Pinned in pin.js.
  uncensored: { id: 'nokeepai/Muse-Glimmer-1.5-30B-Unbound-GGUF:Q4_K', by: 'nokeep', quant: 'INT4-Q4_K', approxBytes: 19.23e9 } };
// 2.105 (2026-12-21: a fast option): the pick of 2.4-2.70 again. ggml-org's Q4_0 is made
// from Google's own 4-bit-trained (QAT) weights: 7.22 GB + a 0.18 GB picture file. It fits whole on a 12 GB card.
// Measured on the test PC (Arc B580, driver 32.0.101.9261): reads 1,303 tok/s and writes 37 (Qwen 4: about 200 and 34).
// An 8 GB card holds most of it and the engine puts the rest in system memory: allowed, not measured. There it gets a
// 32k context, because every layer pushed off the card by a bigger one costs speed (it is not a mixture of experts).
const GEMMA = { id: 'ggml-org/gemma-4-12B-it-GGUF:Q4_0', name: 'Gemma 4 12B', short: 'Gemma', maker: 'Google DeepMind', quant: 'Q4_0',
  vision: true, visionBytes: 0.18e9, approxBytes: 7.4e9,
  // On an 8 GB card 21 of its 49 layers run in system memory. Measured on a laptop (RTX 4070 Laptop 8 GB, CUDA, b12970, 32k,
  // 2026-12-22): reads 721, writes 11 tok/s = 49 s; Qwen 4 there reads about 300, writes 26 = 30 s, as on the test PC.
  speed: h => (fitOf(h || {}, 7.4e9) === 'gpu' ? { pct: 100, text: 'Fastest' } : { pct: 16, text: 'Slow' }),
  blurb: 'Quick answers for everyday questions, simpler than Qwen 4. Leaves memory for other programs. Sees images.',
  needs: 'a graphics card with 8 GB and 16 GB of memory',
  fits: h => ((h && h.ram) || 0) >= 15 * GiB && vram(h) >= 7.5 * GiB,
  lack: h => (vram(h) < 7.5 * GiB ? 'Needs a graphics card with 8 GB.' : `Needs 16 GB of memory. This computer has ${Math.round(((h && h.ram) || 0) / GiB)} GB.`),
  // A fixed context (2.105.1): the engine does not count the guess-ahead file when it sizes the context itself, so the card
  // ends up full to the brim (11.6 of 12 GB on the test PC; with the larger Q8_0 file it spilled over: 8 tok/s).
  preset: h => ({ 'ctx-size': vram(h || {}) >= 11 * GiB ? BIG_CTX : 32768 }),
  // Its guess-ahead file (Google's MTP helper for these QAT weights, converted by ggml-org), for both versions; see drafter.js.
  // Test PC (Arc B580, b13499, 64k, 2026-12-21), writing tok/s: none 44, 3 ahead 91 (code 117, Swedish 64; 55 % right);
  // uncensored 47 -> 89. At the automatic context: 2 ahead 81, 3 ahead 92, 4 ahead 91. The Q8_0 file: 73. +230 MB on the card.
  drafter: { name: 'mtp-gemma-4-12B-it-Q4_0.gguf', what: "Gemma's guess-ahead file", ahead: 3, bytes: 253708960,
    sha256: 'b894e614824dfc2746b26d3c3ba78c50000a464382682502392b4325257b7602',
    url: 'https://huggingface.co/ggml-org/gemma-4-12B-it-GGUF/resolve/501d13dba70e3c02b1b12c78fd9e6b08ad413960/mtp-gemma-4-12B-it-Q4_0.gguf' },
  // Its uncensored version: OS-Software's Heretic v3 of the same QAT weights (refuses 0 of 100 where the original refuses 99;
  // KL 0.0032, the lowest published; coder3101's has 8 of 100 and 0.0575). Checked by hand 2026-12-21 against ggml-org's
  // Q4_0 with Range reads: same chat template, word list and settings; of 667 tables only attn_output and ffn_down in
  // layers 23-31 changed (18), exactly the ones its page names; the word table is stored smaller (Q4_0, not Q8_0).
  // Its picture file has the same tables as Unsloth's. Pinned in pin.js.
  uncensored: { id: 'OS-Software/gemma-4-12B-it-qat-q4_0-uncensored-heretic-v3-GGUF:Q4_0', by: 'OS-Software', quant: 'Q4_0', approxBytes: 6.89e9 } };
// 2.107 (2026-12-22: the automatic choice for less than 8 GB, the same way Oakbloom
// decides what version of Qwen will be used): one Gemma card, two sizes. Cards below 8 GB, where Qwen 4 does not run
// either, get the E4B as Oakbloom's model. From 8 GB up Gemma is the one to choose instead of Qwen 4: the 12B where it fits
// the card whole, else (8 GB, 2.107.2) the E4B, because the 12B is slower than Qwen 4 there (2026-12-22).
const GEMMA_SMALL = { id: 'ggml-org/gemma-4-E4B-it-GGUF:Q4_0', name: 'Gemma 4 E4B', short: 'Gemma', maker: 'Google DeepMind', quant: 'Q4_0', size: 'smaller',
  vision: true, visionBytes: 0.56e9, approxBytes: 5.15e9,
  speed: h => (vram(h || {}) >= 5.5 * GiB ? { pct: 100, text: 'Fastest' } : { pct: 0, text: 'Not tested' }),
  blurb: 'Quick answers for everyday questions, simpler than Gemma 4 12B. Fits small graphics cards. Sees images.',
  needs: '16 GB of memory',
  fits: h => ((h && h.ram) || 0) >= 15 * GiB,
  lack: h => `Needs 16 GB of memory. This computer has ${Math.round(((h && h.ram) || 0) / GiB)} GB.`,
  preset: { 'ctx-size': 32768 },
  // Its guess-ahead file, as for the 12B (3 ahead is measured there, not yet on the E4B).
  drafter: { name: 'mtp-gemma-4-E4B-it-Q4_0.gguf', what: "Gemma's guess-ahead file", ahead: 3, bytes: 59678240,
    sha256: 'd19a11e4fd5019967d9296f77f4d3e139c8903909f70c3a9cf009c9af4b9b88d',
    url: 'https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF/resolve/8903cb408c7df39cde2ed15fac397e6d7be92951/mtp-gemma-4-E4B-it-Q4_0.gguf' },
  // Its uncensored version: coder3101's Heretic of Google's QAT weights, converted by SC117 (refuses 5 of 100 where the
  // original refuses 98; KL 0.0065, the lowest published for a QAT one; prithivMLmods' has 40 of 100 and 0.0140). Checked by
  // hand 2026-12-22 against ggml-org's Q4_0, every table read in full: same word list and settings; of 666 tables only
  // attn_output in layers 20-35 changed (16), and the word table is stored smaller (Q4_0, not Q8_0). A second, separate
  // conversion (FadedRedStar) has the same 666 tables, and the picture file has the same tables as Google's own QAT model.
  // Pinned in pin.js. The file carries Google's older chat template; Google's of 2026-07-09 (in ggml-org's file) fixes
  // endless tool calls, so Oakbloom gives the engine that one: core/templates, unchanged from Google's model page.
  uncensored: { id: 'SC117/gemma-4-E4B-it-heretic-QAT-GGUF:Q4_K_XL', by: 'SC117', quant: 'UD-Q4_K_XL', approxBytes: 5.25e9, visionBytes: 0.99e9, template: 'gemma-4-E4B-it.jinja' } };
const GEMMAS = [GEMMA, GEMMA_SMALL];
// Unknown hardware: the 12B, as before 2.107.
const gemmaFor = h => (!h || h.error || fitOf(h, GEMMA.approxBytes) === 'gpu' ? GEMMA : GEMMA_SMALL);
const ALTS = [GEMMA, GEMMA_SMALL, GLIMMER];        // every model besides Qwen 4 that Oakbloom knows
const altsFor = h => [gemmaFor(h), GLIMMER];       // the ones with a card on this computer
// The model Oakbloom uses when nobody chose one: Qwen 4 in its size, or where it does not fit (a card below 8 GB, or less than
// 32 GB of memory) Glimmer on a 24 GB card and else Gemma 4 in its size. The first guide said "too small" with an 8 GB card or more and
// 16 GB of memory, though these fit. Nothing fits: Qwen 4, with what it needs.
const autoFor = h => (!h || h.error || SMALL.fits(h) ? pickFor(h) : [GLIMMER, gemmaFor(h)].find(m => m.fits(h)) || pickFor(h));
// What to choose a model for, only where both Qwen 4 and Glimmer run. From one comparison (see GLIMMER.speed): the passed jobs were about
// the same, Glimmer's files had fewer serious mistakes and Qwen 4 was quicker on plain questions. Never switched by itself: loading took 18 s.
const bestFor = (m, h) => (h && !h.error && SMALL.fits(h) && GLIMMER.fits(h) && m.best) || '';
const altOf = id => ALTS.find(a => a.id === id || (a.uncensored && a.uncensored.id === id)) || null;
// The name and maker a model should give when asked who it is, where its file name does not say it well. null: worked out from the id as before.
const identityOf = id => { const a = altOf(id); return a ? { name: a.name, maker: a.maker, uncensored: id !== a.id } : null; };
// llama.cpp build numbers, to compare ("b13565" -> 13565).
const buildNo = v => { const m = /^b?(\d{4,})$/.exec(String(v || '')); return m ? Number(m[1]) : 0; };
// 2.81: speech to text is no longer a model of the engine (Gemma 4 E2B): whisper.cpp does it, see listen.js.
const isModel = id => MODELS.some(m => id === m.id || id === m.uncensored.id) || !!altOf(id);
// 2.105: what choosing this version (the Use button) means in the settings.
const choiceOf = id => { const a = altOf(id); return { alt: a ? a.id : '', uncensored: a ? id !== a.id : MODELS.some(m => m.uncensored.id === id) }; };
const tierOf = id => MODELS.find(m => id === m.id || id === m.uncensored.id) || null;

// How a model of this size fits this computer.
function fitOf(h, bytes) {
  const v = vram(h), ram = h.ram || 0;
  if (bytes + 1.5 * GiB <= v) return 'gpu';                         // fully on the graphics card: fastest
  if (bytes + 1.5 * GiB <= v + Math.max(0, ram - 8 * GiB)) return 'split'; // part in system memory: slower
  return 'too-big';
}

// Settings for ALL models on this hardware, in the global [*] section (llama.cpp applies it to every model).
// Keeping them global means a downloaded model needs no section of its own, and Llama can delete it later
// without a restart (it refuses to delete models that have their own section).
// sup says which engine options this llama.exe knows (engine.supports); an option it does not know would stop it.
function globalPresetFor(h, sup = {}) {
  const g = {};
  // (Until 2.40 Intel cards got flash-attn = off here. With Intel's driver 32.0.101.9261 the engine's own choice is
  // faster and ran without resets on an Arc B580: Qwen4 read 246 -> 290 tok/s, Gemma 4 12B 134 -> 1,303 tok/s.)
  // The engine sizes every model to the free memory itself (llama.cpp's "fit", on by default): the parts every
  // word needs go on the graphics card, whole layers of experts move to system memory. It shrinks the context
  // first, though, down to 4,096 tokens. Never below 32,768 (or the model's own maximum, if smaller), so a big
  // model moves experts to system memory instead of losing its context (2.28).
  if (sup.fitCtx) g['fit-ctx'] = 32768;
  // Guessing ahead from text already in the chat (n-gram speculative decoding, any model): when the answer
  // repeats code or text from the chat, the model checks a whole run of guessed tokens in one step. The answer
  // is the same; it only comes sooner. "spec-type = none" in [*] turns it off (2.28).
  if (sup.ngramMod) g['spec-type'] = 'ngram-mod';
  // 2.216: the engine keeps what it has read in system memory: up to 32 saved points in the chat (70 MB each with Qwen 4, about two for each
  // message) and up to 8 GB of the chats before it. On a computer with 32 GB and a big model that filled the memory (0.2 GB free). Under
  // 48 GB now half of both. Measured: with 8 points an edited message 4 back was read again from the start of the chat, with 16 not (in a chat of 25,000 tokens a part of it was: 27 s instead of 1); a chat of
  // 65,536 tokens (about 3 GB) still fits in the 4 GB, with 2 GB one of 21,000 was not kept at all. A value set by hand stays.
  if (sup.cacheRam && sup.savedPoints && h && h.ram && h.ram < 48 * GiB) { g['ctx-checkpoints'] = 16; g['cache-ram'] = 4096; }
  return g;
}
// The fixed context of a model bigger than the graphics card (2.31: 32,768; 2.85: 65,536). Measured on the test PC (Arc B580
// 12 GB, Qwen4 Q4_K_M, MTP 3, 2026-12-18): writing 35.8 tok/s at 32k, 35.3 at 49k, 34.0 at 65k, 32.9 at 98k, 31.3 at 131k;
// reading 187-203 tok/s at every size. The engine never shrinks it: it moves more experts to system memory instead
// (31 of 42 layers at 32k, 39 of 42 at 131k), and the card stays about 9.1 of 11.3 GB full either way.
const BIG_CTX = 65536;
// 2.225: the larger one, for the user to choose (Setup → Model, "Context size"); never by itself. The choice is the model's own
// ctx-size in models.ini, nothing else is stored, so a value typed there by hand shows in Setup too.
// Offered where there is room for it beside the chats the engine keeps in memory (about 27 MB for each 1,000 tokens of Qwen 4).
// Measured with the real models (test-setup/context), 65,536 -> 131,072, no errors: all answers right at both.
//   Qwen 4 Q4_K_M, 24 GB Nvidia, Windows: reads 1,420 -> 1,054 tok/s, writes 67 -> 73, card 22.6 -> 22.5 GB.
//   Qwen 4 Q4_K_M, 12 GB Arc B580, ArcAngel: reads 1,076 -> 994, writes 60 -> 56, card the same (68 -> 49 experts of 256 kept there).
//   The same card with llama.cpp: reads 207 -> 166, writes 18 -> 21; a full chat of 116,000 tokens took 13 minutes to read anew.
//   Glimmer, 24 GB Nvidia: reads 1,734 -> 1,558, writes 80 -> 81, card 20.3 -> 21.1 GB.
const LARGE_CTX = 131072;
const contextOf = (id, file) => Number((iniSections(readIni(file))[id] || {})['ctx-size']) || 0;
const roomForLarge = (h, id, bytes) => !!(h && !h.error && (tierOf(id) ? vram(h) >= 7.5 * GiB && h.ram >= 58 * GiB && fitOf(h, bytes || tierOf(id).approxBytes) !== 'gpu'
  : altOf(id) === GLIMMER && vram(h) >= 22 * GiB && h.ram >= 31 * GiB));
// What Setup shows for a model: null where there is nothing to choose.
function contextChoice(h, id, bytes, file) {
  const size = contextOf(id, file);
  return roomForLarge(h, id, bytes) || size > BIG_CTX ? { size: size || BIG_CTX, standard: BIG_CTX, large: LARGE_CTX } : null;
}
// How many words the model's own guessing layers (MTP) guess ahead (2.60: 2; 2.85: 3). Test PC, Qwen4 Q4_K_M at 32k:
// no guessing 24.9 tok/s, 2 ahead 33.6 (75 % right), 3 ahead 35.8 (68 % right; code and JSON +10-13 %, prose -7 %).
// Unsloth's separate DFlash2 drafter (240 MB) was slower: 30.0 with 3 ahead, 26.2 with 7.
const MTP_AHEAD = 3;
// Graphics memory (MiB) the engine keeps free on an Intel card for a model bigger than the card (2.107.1; its own default
// is 1,024). Engine b13499 takes about 640 MiB more while it reads the first 2,000 tokens of a chat (two buffers of
// 310 MiB, with MTP) and does not count them when it decides what goes on the card. With 1,024 the card overflowed by 1 GB
// and Qwen4 read 26 tok/s, so the first message stopped after 90 s of silence. Test PC (Arc B580, Q4_K_M, 64k, MTP 3,
// 6,578 tokens, 2026-12-22), reading / writing tok/s: 1,700 221 / 26.5 (little room left for other programs), 2,500 205-212 / 25,
// 3,500 197 / 24; the older b12970 235 / 27 with nothing set. So only where engine.supports says fitTarget (newer than b12970).
const FIT_TARGET = 2500;
const needsRoom = (h, id, bytes, sup = {}) => !!(sup.fitTarget && bytes && h && h.gpu && h.gpu.vendor === 'intel' && !altOf(id) && fitOf(h, bytes) !== 'gpu');
// 2.158: on Linux with an Intel card, a model partly in system memory reads long texts on the processor for that part
// (op-offload = off). By default the engine sends those parts to the card for every step, and there that is slow. Test PC
// (Arc B580, Fedora 45, Vulkan, Q4_K_M, 2026-12-26), reading tok/s: 55-68 by default, 211-219 with this; writing the same.
// Windows reads 191 on the same card without it. Only Qwen 4 on this one card was measured, so only: Linux
// (engine.supports), an Intel card of 8 GB or more, a model that does not fit it, and not the other models Oakbloom knows.
const HOST_KEYS = ['op-offload', 'no-op-offload', 'nopo'];   // every way to write it: one of them there = the user's own choice
const readsOnHost = (h, id, bytes, sup = {}) => !!(sup.hostOps && bytes && h && h.gpu && h.gpu.vendor === 'intel' && vram(h) >= 7.5 * GiB && !altOf(id) && fitOf(h, bytes) !== 'gpu');
// Extra settings only for a model that really needs them (tested combinations only).
// mtp: the model file has its own guessing layers (gguf.hasMtp), see below.
function presetFor(h, id, bytes = 0, sup = {}, mtp = false) {
  const p = {};
  // (Until 2.27 Qwen4 had its own n-gpu-layers 99 / n-cpu-moe 36 here; the engine now sizes it like any model.)
  // A model bigger than the graphics card gets a fixed 32k context (2.31). Without one the engine first tries the
  // model's full context for 4 chats at once (Qwen4: 4 x 262k), and on an Arc B580 with Vulkan that stopped the
  // load ("cannot run the operation (SET_ROWS)" on the attention cache) before the engine could size anything.
  // With the context fixed, the engine's fit still decides what goes on the card and what goes to system memory.
  // Guessing ahead (spec-type in [*]) is off for such a model (2.32.6): part of it runs on the processor, where checking
  // wrong guesses costs more than right ones save. Measured on an Arc B580: Qwen4 rewriting a file 29 -> 25 tok/s with
  // it, while a small model that fits the card went 122 -> 490 tok/s when repeating itself.
  if (bytes && fitOf(h, bytes) !== 'gpu') Object.assign(p, { 'ctx-size': BIG_CTX }, sup.ngramMod ? { 'spec-type': 'none' } : {});
  // A model file with its own guessing layers (multi-token prediction, "MTP"; 2.60) lets the model guess its next two
  // words itself, and one step checks them. The answer is the same; it comes sooner. Measured on an Arc B580 with
  // Qwen4 Q5_K_M (partly in system memory, 2026-12-17, 25 min nonstop + 18 part runs): writing 21.4 -> 25.5 tok/s,
  // code and JSON up to 34, reading ~8 % slower, ~200 MB more graphics memory, identical results, no errors.
  // Decided by the file (gguf.hasMtp) and the engine (it knows draft-mtp), never by the model's name.
  if (mtp && sup.draftMtp) Object.assign(p, { 'spec-type': 'draft-mtp', 'spec-draft-n-max': MTP_AHEAD });
  if (needsRoom(h, id, bytes, sup)) p['fit-target'] = FIT_TARGET;
  if (readsOnHost(h, id, bytes, sup)) p['op-offload'] = 'off';
  // (Until 2.40 Intel cards also got 512-token steps for such models, and Gemma 4 / Gemma 4 12B their own settings:
  // all were there for the old Intel driver, and are slower or no longer needed with 32.0.101.9261.)
  return p;
}

// Makes sure the [*] section holds these keys; never changes a value the user set. Returns true if it wrote.
function ensureGlobal(g, file = INI) {
  const keys = Object.keys(g);
  if (!keys.length) return false;
  const text = readIni(file);
  const cur = iniSections(text)['*'];
  const missing = keys.filter(k => !cur || cur[k] === undefined);
  if (!missing.length) return false;
  const lines = missing.map(k => `${k} = ${g[k]}`);
  let out;
  if (cur) {   // add the keys right under the existing [*] header
    out = text.replace(/^(\s*\[\*\]\s*)$/m, `$1\r\n${lines.join('\r\n')}`);
  } else {     // a new [*] section at the top, so it reads as the defaults
    out = `; added by Oakbloom setup: settings for all models\r\n[*]\r\n${lines.join('\r\n')}\r\n` + (text ? `\r\n${text}` : '');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  safefile.write(file, out);
  return true;
}

function readIni(file = INI) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }
function iniSections(text) {
  const out = {}; let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const s = /^\s*\[(.+)\]\s*$/.exec(line);
    if (s) { cur = s[1].trim(); out[cur] = out[cur] || {}; continue; }
    const kv = /^\s*([^#;=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line);
    if (cur && kv) out[cur][kv[1]] = kv[2];
  }
  return out;
}
// Adds a section for the model if there is none. Never changes what the user already wrote.
function ensurePreset(id, preset, file = INI) {
  const text = readIni(file);
  if (iniSections(text)[id]) return { written: false, existing: iniSections(text)[id] };
  const block = [`[${id}]`, ...Object.entries(preset).map(([k, v]) => `${k} = ${v}`)].join('\r\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sep = text && !/\n\s*$/.test(text) ? '\r\n\r\n' : text ? '\r\n' : '';
  safefile.write(file, text + sep + `; added by Oakbloom setup\r\n${block}\r\n`);
  return { written: true, preset };
}

// Sets one key in a model's section (creates the section if needed). Keeps a backup. Returns true if it changed.
function setPresetKey(id, key, value, file = INI) {
  const text = readIni(file);
  const sec = iniSections(text)[id];
  if (!sec) return ensurePreset(id, { [key]: value }, file).written;
  if (sec[key] === String(value)) return false;
  if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak');
  const lines = text.split(/\r?\n/);
  let inSec = false, done = false;
  for (let i = 0; i < lines.length && !done; i++) {
    const h = /^\s*\[(.+)\]\s*$/.exec(lines[i]);
    if (h) { inSec = h[1].trim() === id; if (inSec && sec[key] === undefined) { lines.splice(i + 1, 0, `${key} = ${value}`); done = true; } continue; }
    if (inSec && new RegExp(`^\\s*${key.replace(/[-]/g, '\\-')}\\s*=`).test(lines[i])) { lines[i] = `${key} = ${value}`; done = true; }
  }
  safefile.write(file, lines.join('\r\n'));
  return done;
}

// Takes one key out of a model's section; an empty section goes too. Keeps a backup. Returns true if it was there.
function dropPresetKey(id, key, file = INI) {
  const text = readIni(file), sec = iniSections(text)[id];
  if (!sec || sec[key] === undefined) return false;
  if (Object.keys(sec).length === 1 && id !== '*') return removeOnePreset(id, file);
  let cur = null;
  const out = text.split(/\r?\n/).filter(line => {
    const h = /^\s*\[(.+)\]\s*$/.exec(line);
    if (h) { cur = h[1].trim(); return true; }
    const kv = /^\s*([^#;=\s][^=]*?)\s*=/.exec(line);
    return !(cur === id && kv && kv[1] === key);
  });
  fs.copyFileSync(file, file + '.bak');
  safefile.write(file, out.join('\r\n'));
  return true;
}

// Until 2.27 Oakbloom wrote "n-gpu-layers = 99" + "n-cpu-moe = 36" for Qwen4 on 12 GB cards (and the Llama app
// may have had the same tuned pair, copied over). With both set the engine cannot size the model itself, so the
// pair is taken out once, wherever exactly this pair stands. Other values are the user's own and stay. Returns
// the sections that changed; the old file is kept as models.ini.bak.
function dropOldMoeRule(file = INI) {
  const text = readIni(file);
  const secs = iniSections(text);
  const hit = Object.keys(secs).filter(id => id !== '*' && secs[id]['n-gpu-layers'] === '99' && secs[id]['n-cpu-moe'] === '36');
  if (!hit.length) return [];
  let cur = null;
  const out = text.split(/\r?\n/).filter(line => {
    const h = /^\s*\[(.+)\]\s*$/.exec(line);
    if (h) { cur = h[1].trim(); return true; }
    return !(hit.includes(cur) && /^\s*(n-gpu-layers|n-cpu-moe)\s*=/.test(line));
  });
  fs.copyFileSync(file, file + '.bak');
  safefile.write(file, out.join('\r\n'));
  return hit;
}

// 2.40: takes out the Intel/Arc settings Oakbloom wrote until 2.39 (and the "middle setting" for Qwen4 of 2.32.7),
// exactly as Oakbloom wrote them; other values are the user's own and stay. bytesOf(id) gives a model's size.
// Returns what changed; the old file is kept as models.ini.bak.
function dropOldArcRules(h, bytesOf = () => 0, file = INI) {
  const text = readIni(file);
  const secs = iniSections(text);
  const drop = {};                                   // section -> keys to take out
  const add = (id, ...keys) => { (drop[id] = drop[id] || new Set()); keys.forEach(k => drop[id].add(k)); };
  const intel = h && h.gpu && h.gpu.vendor === 'intel';
  if (intel && secs['*'] && secs['*']['flash-attn'] === 'off') add('*', 'flash-attn');
  for (const [id, kv] of Object.entries(secs)) {
    if (id === '*') continue;
    if (kv['batch-size'] === '512' && kv['ubatch-size'] === '512') add(id, 'batch-size', 'ubatch-size');
    if (kv.parallel === '1') add(id, 'parallel');
    if (kv['n-gpu-layers'] === '99' && kv['n-cpu-moe'] === '30') add(id, 'n-gpu-layers', 'n-cpu-moe');
    if (intel && /gemma-4/i.test(id) && kv['flash-attn'] === 'on') add(id, 'flash-attn');
    // Gemma 4 12B's 32k context came with its old Intel settings; a model that fits the card needs none.
    if (/gemma-4-12B/i.test(id) && kv['ctx-size'] === '32768' && fitOf(h || {}, bytesOf(id) || 0) === 'gpu' && bytesOf(id)) add(id, 'ctx-size');
  }
  if (!Object.keys(drop).length) return [];
  let cur = null;
  const out = text.split(/\r?\n/).filter(line => {
    const m = /^\s*\[(.+)\]\s*$/.exec(line);
    if (m) { cur = m[1].trim(); return true; }
    const kv = /^\s*([^#;=\s][^=]*?)\s*=/.exec(line);
    return !(kv && drop[cur] && drop[cur].has(kv[1]));
  });
  fs.copyFileSync(file, file + '.bak');
  safefile.write(file, out.join('\r\n'));
  // A section left empty goes too (the engine refuses to delete a model that has a section of its own).
  const left = iniSections(readIni(file));
  for (const id of Object.keys(drop)) if (id !== '*' && left[id] && !Object.keys(left[id]).length) removeOnePreset(id, file, false);
  return Object.entries(drop).map(([id, keys]) => `${id}: ${[...keys].join(', ')}`);
}

// Removes a model's section (and Oakbloom's comment line above it). Keeps a backup of the old file.
// 2.71.2: the engine names a section "repo:UD-Q4_K_XL" as the model "repo:Q4_K_XL" (it drops "UD-"), so both
// spellings are one model. A section is found under either.
const noUd = id => String(id).replace(/:UD-/i, ':');
function removePreset(id, file = INI, backup = true) {
  const names = Object.keys(iniSections(readIni(file))).filter(n => n !== id && n !== '*' && noUd(n) === noUd(id));
  let any = false;
  for (const n of names) any = removeOnePreset(n, file, backup && !any) || any;
  return removeOnePreset(id, file, backup && !any) || any;
}
// 2.71.2: once at start: a "UD-" section goes when the same section without "UD-" is there, else it is renamed, so
// the engine and Oakbloom see one section per model (2.71.0 wrote [..:UD-Q4_K_XL] and 2.71.2 writes [..:Q4_K_XL]).
function fixUdSections(file = INI) {
  const done = [];
  for (const n of Object.keys(iniSections(readIni(file)))) {
    if (!/:UD-/i.test(n)) continue;
    const to = noUd(n);
    if (iniSections(readIni(file))[to]) { removeOnePreset(n, file, !done.length); done.push(`dropped [${n}] (kept [${to}])`); }
    else {
      if (!done.length) fs.copyFileSync(file, file + '.bak');
      const text = readIni(file).split(/\r?\n/).map(l => { const h = /^\s*\[(.+)\]\s*$/.exec(l); return h && h[1].trim() === n ? `[${to}]` : l; }).join('\r\n');
      safefile.write(file, text); done.push(`renamed [${n}] to [${to}]`);
    }
  }
  return done;
}
function removeOnePreset(id, file = INI, backup = true) {
  const text = readIni(file);
  if (!iniSections(text)[id]) return false;
  const out = [];
  let skipping = false, pending = [];
  for (const line of text.split(/\r?\n/)) {
    const h = /^\s*\[(.+)\]\s*$/.exec(line);
    if (h) {
      const was = skipping;
      skipping = h[1].trim() === id;
      if (was && !skipping) { out.push(...pending.filter((l, i, a) => l.trim() || (i > 0 && a[i - 1].trim()))); pending = []; }
      if (skipping) {   // also drop Oakbloom's comment and blank lines directly above the section
        while (out.length && /^\s*$/.test(out[out.length - 1])) out.pop();
        if (out.length && /^\s*;\s*added by Oakbloom setup\s*$/i.test(out[out.length - 1])) out.pop();
        while (out.length && /^\s*$/.test(out[out.length - 1])) out.pop();
        if (out.length) out.push('');
      }
    }
    if (!skipping) { out.push(line); continue; }
    // Inside the removed section: comments at its end may belong to the next section, so hold them.
    if (h) { pending = []; continue; }
    if (/^\s*([;#].*)?$/.test(line)) pending.push(line); else pending = [];
    continue;
  }
  if (backup) fs.copyFileSync(file, file + '.bak');
  safefile.write(file, out.join('\r\n').replace(/(\r\n){3,}/g, '\r\n\r\n'));
  return true;
}

// Applies settings to the running engine without restarting Llama (which would pop up its panel):
// the same section goes into the file the engine reads, then the engine re-reads it. Llama itself
// rebuilds that file from models.user.ini on its next start, so the two stay the same.
// The engine re-reads the settings file on request; models that are not loaded pick the changes up at once.
async function reloadPresets(base) {
  try {
    const r = await fetch(`${base}/models?reload=1`, { signal: AbortSignal.timeout(15000) });
    console.log(`[setup] engine reloaded its settings (HTTP ${r.status})`);
    return r.ok;
  } catch (e) { console.log(`[setup] reload failed: ${e.message}`); return false; }
}

// First run of the engine: copy the settings the user had made for the Llama app (for example tuned
// Qwen4 values), so nothing has to be set up again. Only done while Oakbloom's file has no sections.
function migrateFromLlama() {
  const mine = readIni(INI);
  if (Object.keys(iniSections(mine)).length) return false;
  const theirs = readIni(LLAMA_USER_INI);
  if (!Object.keys(iniSections(theirs)).length) return false;
  safefile.write(INI, `${mine.trimEnd()}\r\n; copied from the Llama app's ${LLAMA_USER_INI} on ${new Date().toISOString().slice(0, 10)}\r\n${theirs.replace(/\r?\n/g, '\r\n')}\r\n`);
  console.log(`[setup] copied the Llama app's model settings into ${INI}`);
  return true;
}

// Deletes a downloaded model through the engine (the same request Llama's own bin button uses).
async function deleteModel(base, id) {
  await fetch(`${base}/models/unload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(15000) }).catch(() => {});
  const r = await fetch(`${base}/models?model=${encodeURIComponent(id)}`, { method: 'DELETE', signal: AbortSignal.timeout(30000) });
  console.log(`[setup] DELETE ${id} answered HTTP ${r.status}`);
  if (!r.ok) throw new Error(`The engine refused to remove the model (HTTP ${r.status}): ${(await r.text().catch(() => '')).slice(0, 200)}`);
}

// ---------- downloading a model through Llama's engine ----------
// POST /models starts the download; GET /models/sse streams {event, model, data} progress events.
// sidecars: which helper files come along (2.117; the engine's own choice is only the picture file).
async function downloadModel(base, id, signal, onProgress, file = INI, sidecars) {
  const sameRepo = (a, b) => String(a || '').split(':')[0].toLowerCase() === String(b || '').split(':')[0].toLowerCase();
  const sse = await fetch(`${base}/models/sse`, { signal });
  if (!sse.ok || !sse.body) throw new Error(`The engine's download channel answered HTTP ${sse.status}.`);
  const ask = () => fetch(`${base}/models`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id, ...(sidecars ? { sidecars } : {}) }), signal });
  let post = await ask(), why = post.ok ? '' : await post.text();
  // 2.34.2: the engine counts a model with its own section in models.ini as "already exists", also when its files are
  // not on the disk (settings copied from the Llama app, or a download that was stopped before a restart). The section
  // is taken out only while the engine accepts the download, and is back before anything else reads the file.
  if (!post.ok && /already exists/i.test(why)) {
    const before = readIni(file);
    if (removeOnePreset(id, file, false)) {
      try { await reloadPresets(base); post = await ask(); why = post.ok ? '' : await post.text(); }
      finally { safefile.write(file, before); }
    }
  }
  if (!post.ok) sse.body.cancel().catch(() => {});
  // 2.209: seen on a new computer: Hugging Face answered 429 (too many questions from one network), the engine only says this.
  if (!post.ok && /resolves no file/i.test(why)) throw new Error('Hugging Face, where the models are, did not show the files of this model. It may be busy, or your network asked too often: try again in a few minutes.');
  if (!post.ok) throw new Error(`The engine refused the download (HTTP ${post.status}): ${why.slice(0, 200)}`);
  const files = new Map();
  const dec = new TextDecoder(); let buf = '', data = [];
  try {
    for await (const chunk of sse.body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, ''); buf = buf.slice(nl + 1);
        if (line.startsWith('data:')) { data.push(line.slice(5).trim()); continue; }
        if (line !== '' || !data.length) continue;
        let ev; try { ev = JSON.parse(data.join('\n')); } catch { ev = null; } data = [];
        if (!ev || !sameRepo(ev.model, id)) continue;
        if (ev.event === 'download_progress' && ev.data && ev.data.progress) {
          for (const [url, p] of Object.entries(ev.data.progress)) {
            const prev = files.get(url) || { done: 0, total: 0 };
            files.set(url, { done: Math.max(prev.done, p.done || 0), total: Math.max(prev.total, p.total || 0) });
          }
          let done = 0, total = 0; for (const f of files.values()) { done += f.done; total += f.total; }
          onProgress({ done, total });
        } else if (ev.event === 'download_finished') return true;
        else if (ev.event === 'download_failed') throw new Error((ev.data && (ev.data.error || ev.data.message)) || 'The download failed.');
      }
    }
  } catch (e) {
    if (signal.aborted) {
      await fetch(`${base}/models/unload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id }) }).catch(() => {});
      throw new Error('Download cancelled.');
    }
    throw e;
  }
  throw new Error('The engine stopped reporting the download.');
}

// ---------- self-test ----------
// 2.217: what the engine refused, in plain words instead of its raw answer.
function plainError(status, text) {
  let e = null; try { e = JSON.parse(text).error; } catch { /* no JSON */ }
  if (require('./ctx').isOverflow(e)) {
    const n = Number(e.n_ctx) || 0;
    return `The model has too little room for a long text${n ? `: ${n.toLocaleString('en-US')} tokens, about ${(Math.round(n * 0.075) * 10).toLocaleString('en-US')} words` : ''}. Restart the computer, open Oakbloom and run the test again.`;
  }
  return e && e.message ? `The engine answered: ${String(e.message).slice(0, 200)}` : `HTTP ${status}: ${text.slice(0, 200)}`;
}
async function chatOnce(base, body, signal) {
  const t0 = Date.now();
  const r = await fetch(`${base}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, stream: false }), signal });
  const text = await r.text();
  if (!r.ok) throw new Error(plainError(r.status, text));
  const j = JSON.parse(text);
  return { j, msg: j.choices && j.choices[0] && j.choices[0].message || {}, t: j.timings || {}, seconds: (Date.now() - t0) / 1000 };
}

async function selfTest(base, model, signal, report) {
  const results = [];
  const step = async (name, fn) => {
    report({ step: name, status: 'running' });
    try { const r = await fn(); results.push({ step: name, ok: true, ...r }); report({ step: name, status: 'done', ...r }); return true; }
    catch (e) { const msg = String(e && e.message || e); results.push({ step: name, ok: false, error: msg }); report({ step: name, status: 'failed', error: msg }); return false; }
  };

  await step('load', async () => {
    const { msg, t, seconds } = await chatOnce(base, { model, messages: [{ role: 'user', content: 'Reply with just the word: ready' }], max_tokens: 1024 }, signal);
    if (!/ready/i.test(msg.content || '')) throw new Error(`Unexpected answer: ${(msg.content || '').slice(0, 80)}`);
    return { detail: `Answered in ${seconds.toFixed(1)} s`, writeSpeed: +(t.predicted_per_second || 0).toFixed(1) };
  });

  await step('tools', async () => {
    const tools = [{ type: 'function', function: { name: 'get_weather', description: 'Get the current weather for a city.', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }];
    const { msg } = await chatOnce(base, { model, tools, tool_choice: 'auto', messages: [{ role: 'user', content: 'What is the weather in Stockholm right now? Use the tool.' }], max_tokens: 2048 }, signal);
    const call = (msg.tool_calls || [])[0];
    if (!call || call.function.name !== 'get_weather') throw new Error('The model did not use the tool. Web search will not work well with it.');
    let args = {}; try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* checked below */ }
    if (!/stockholm/i.test(args.city || '')) throw new Error('The model called the tool with the wrong arguments.');
    return { detail: 'Called the tool correctly' };
  });

  await step('long', async () => {
    // About 8,000 tokens: the kind of long prompt a web page or file gives. This is where unstable drivers crash.
    const words = ['amber', 'birch', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'heron', 'iris', 'juniper', 'kestrel', 'lumen'];
    const lines = [];
    for (let i = 1; i <= 260; i++) lines.push(`Item ${i}: the code word is ${words[i % 12]}-${(i * 7919) % 1000}. It was filed in drawer ${i % 17} next to the ${words[(i * 5) % 12]} folder.`);
    const n = 171, expect = `${words[n % 12]}-${(n * 7919) % 1000}`;
    const { msg, t } = await chatOnce(base, { model, messages: [{ role: 'user', content: `${lines.join('\n')}\n\nWhat is the code word for item ${n}? Answer with only the code word.` }], max_tokens: 2048 }, signal);
    if (!String(msg.content || '').toLowerCase().includes(expect)) throw new Error(`It read the long text but answered wrongly (${(msg.content || '').trim().slice(0, 40)}).`);
    return { detail: `Read ${t.prompt_n || '?'} tokens in ${((t.prompt_ms || 0) / 1000).toFixed(1)} s`, readSpeed: +(t.prompt_per_second || 0).toFixed(0), writeSpeed: +(t.predicted_per_second || 0).toFixed(1) };
  });
  return results;
}

module.exports = { LARGE_CTX, contextOf, contextChoice, bestFor, plainError, LOOK_WINDOWS, HOST_KEYS, readsOnHost, FIT_TARGET, needsRoom, BIG_CTX, MTP_AHEAD, isSidecar, fixUdSections, noUd, dropOldMoeRule, dropOldArcRules, dropPresetKey, setPresetKey, canChat, globalPresetFor, ensureGlobal, reloadPresets, migrateFromLlama, removePreset, deleteModel, hfSize, hardware, fitOf, presetFor, ensurePreset, readIni, iniSections, downloadModel, selfTest, MODEL, SMALL, MODELS, pickFor, GLIMMER, ALTS, altOf, identityOf, buildNo, tierOf, isModel, GEMMA, GEMMA_SMALL, GEMMAS, gemmaFor, altsFor, autoFor, speedOf, presetOf, choiceOf, INI };
