// Oakbloom Core - updating Oakbloom from inside the app (2.24). The user picks a downloaded
// oakbloom-<version>.zip in Setup; the Core checks it and unpacks it into update\staged. "Update and restart"
// hands over to update.ps1, which stops this Core, keeps the current app folder as app.previous, puts the new
// files in place and starts Oakbloom again. If the new version does not start, update.ps1 puts the old one
// back and starts that. The result is written to update\result.json, which the next Core shows once.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn, execFile } = require('node:child_process');

const MAX_ZIP = 30 * 1024 * 1024, MAX_FILE = 30 * 1024 * 1024, MAX_TOTAL = 120 * 1024 * 1024, MAX_FILES = 2000;
// Files the app needs at its top (inside the zip's oakbloom-<version> folder).
// 2.75: on Linux the app's own scripts are in linux/ (start.sh…) and the updater is core/update.sh.
const LINUX = process.platform === 'linux';
const NEEDED = LINUX ? ['core/core.js', 'core/update.sh', 'linux/start.sh', 'linux/stop.sh', 'linux/uninstall.sh', 'linux/window.js']
  : ['core/core.js', 'core/update.ps1', 'start.ps1', 'stop.ps1', 'uninstall.ps1'];

function newer(a, b) {   // is version a newer than b? ("2.24.0" > "2.23.10")
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// Every file of a zip as { name: Buffer } (stored or deflated entries; names checked).
function unzipAll(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not a zip file.');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > MAX_FILES) throw new Error('The zip has too many files to be an Oakbloom update.');
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The zip file is damaged.');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen).replace(/\\/g, '/');
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;                       // a folder entry
    if (flags & 1) throw new Error('The zip is password-protected.');
    if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(s => s === '..' || s === '')) throw new Error(`The zip holds an unsafe path (${name.slice(0, 80)}).`);
    if (usize > MAX_FILE) throw new Error(`${name} is too large.`);
    if ((total += usize) > MAX_TOTAL) throw new Error('The zip unpacks to more than 120 MB.');
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('The zip file is damaged.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    const raw = method === 0 ? Buffer.from(data) : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_FILE }) : null;
    if (!raw) throw new Error('The zip uses a compression Oakbloom cannot read.');
    if (raw.length !== usize) throw new Error('The zip file is damaged.');
    out.set(name, raw);
  }
  return out;
}

// One argument for a Windows command line (CommandLineToArgvW rules: quotes around spaces, \" inside).
function winQuote(a) {
  a = String(a);
  if (a && !/[\s"]/.test(a)) return a;
  return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}
// Starts a command line as its own process through WMI, hidden. Resolves { ok, pid } or { ok: false, error }.
function launchViaWmi(commandLine, cwd, run = execFile) {
  const q = t => "'" + String(t).replace(/'/g, "''") + "'";
  const script = "$ErrorActionPreference = 'Stop'\n" +
    '$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }\n' +
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${q(commandLine)}; CurrentDirectory = ${q(cwd)}; ProcessStartupInformation = $si }\n` +
    '"$($r.ReturnValue) $($r.ProcessId)"';
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise(resolve => {
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true, timeout: 30000 }, (err, out, errOut) => {
      const m = /^\s*(\d+)\s+(\d+)/.exec(String(out || ''));
      if (m && m[1] === '0') return resolve({ ok: true, pid: +m[2] });
      resolve({ ok: false, error: m ? `Win32_Process.Create returned ${m[1]}` : String((errOut || (err && err.message) || out || 'no answer')).trim().slice(0, 300) });
    });
  });
}

function make({ root, appDir, currentVersion, busy = () => null, log = () => {} }) {
  const dir = path.join(root, 'update');
  const stagedDir = path.join(dir, 'staged');
  const stagedInfo = path.join(dir, 'staged.json');
  const resultFile = path.join(dir, 'result.json');
  const progressFile = path.join(dir, 'progress.txt');
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

  // The result of the last update, taken once (then moved aside so it is shown only once). The updater writes a good
  // result only after it has seen this new Core answer, so it is looked for again until it is there (2.32.6: it used
  // to be read at start only, and "Updated to ..." came one start late).
  let lastResult = null;
  function takeResult() {
    if (lastResult) return lastResult;
    const r = readJson(resultFile);
    if (!r) return null;
    lastResult = r;
    try { fs.renameSync(resultFile, path.join(dir, 'result.shown.json')); } catch {}
    log(`[update] last update: ${JSON.stringify(r)}`);
    return r;
  }
  takeResult();

  function staged() {
    const s = readJson(stagedInfo);
    return s && newer(s.version, currentVersion) && fs.existsSync(path.join(stagedDir, 'core.js')) ? s : null;
  }

  function stage(buf, fileName = '') {
    if (!Buffer.isBuffer(buf) || buf.length < 100) throw new Error('The file is empty.');
    if (buf.length > MAX_ZIP) throw new Error('The file is too large to be an Oakbloom update.');
    const files = unzipAll(buf);
    // One top folder (oakbloom-<version>/) or the files at the top.
    const tops = new Set([...files.keys()].map(n => n.split('/')[0]));
    let prefix = '';
    if (tops.size === 1 && ![...files.keys()].some(n => !n.includes('/'))) prefix = [...tops][0] + '/';
    const missing = NEEDED.filter(n => !files.has(prefix + n));
    if (missing.length) throw new Error(`This is not an Oakbloom app zip (missing ${missing.join(', ')}). Pick the oakbloom-<version>.zip file.`);
    const coreJs = files.get(prefix + 'core/core.js').toString('utf8');
    const m = /^const VERSION = '(\d+\.\d+\.\d+)';$/m.exec(coreJs);
    if (!m) throw new Error('Could not find the version in this zip.');
    const version = m[1];
    if (!newer(version, currentVersion)) {
      throw new Error(version === currentVersion ? `Oakbloom ${version} is already installed.` : `This zip holds Oakbloom ${version}, which is older than the installed ${currentVersion}.`);
    }
    // Lay the files out the way start.ps1 installs them: core\* at the top of the app folder, plus the scripts.
    fs.rmSync(stagedInfo, { force: true });                         // 2.180.1: first, so a half-written version is never offered
    fs.rmSync(stagedDir, { recursive: true, force: true });
    fs.mkdirSync(stagedDir, { recursive: true });
    let n = 0, bytes = 0;
    for (const [name, data] of files) {
      if (!name.startsWith(prefix)) continue;
      const rel = name.slice(prefix.length);
      let target = null;
      if (rel.startsWith('core/')) target = rel.slice(5);
      else if (!LINUX && ['start.ps1', 'stop.ps1', 'uninstall.ps1'].includes(rel)) target = rel;
      else if (LINUX && /^linux\/[\w.-]+$/.test(rel)) target = rel.slice(6);   // start.sh, window.js, the icon… (start.sh's layout)
      if (!target) continue;                            // README, the .cmd files: not part of the installed app
      const full = path.join(stagedDir, ...target.split('/'));
      if (!full.startsWith(stagedDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, data);
      n++; bytes += data.length;
    }
    const info = { version, from: currentVersion, files: n, bytes, file: String(fileName).slice(0, 200), staged: new Date().toISOString() };
    fs.writeFileSync(stagedInfo, JSON.stringify(info, null, 2));
    log(`[update] staged ${version} (${n} files, ${Math.round(bytes / 1024)} KB) from ${info.file || 'a zip'}`);
    return info;
  }

  function discard() {
    fs.rmSync(stagedDir, { recursive: true, force: true });
    try { fs.unlinkSync(stagedInfo); } catch {}
  }

  // Starts update.ps1 (from a copy outside the app folder, which it renames). It stops this Core itself.
  async function apply() {
    const s = staged();
    if (!s) throw new Error('No update is ready. Pick the zip file again.');
    const why = busy();
    if (why) throw new Error(why);
    if (process.platform !== 'win32' && !LINUX && !process.env.OAK_TEST_UPDATE) throw new Error('Updating works on Windows and Linux only.');
    const script = path.join(dir, LINUX ? 'update.sh' : 'update.ps1');
    fs.copyFileSync(path.join(stagedDir, LINUX ? 'update.sh' : 'update.ps1'), script);   // the new version's updater (it knows its own layout)
    try { fs.unlinkSync(progressFile); } catch {}
    try { fs.unlinkSync(resultFile); } catch {}                    // an older result must not be taken for this one
    if (LINUX && !process.env.OAK_TEST_UPDATE) {
      // Its own session (setsid), so it lives on when it stops this Core.
      const child = spawn('setsid', ['sh', script, s.version, currentVersion, String(process.pid), root, String(process.env.OAK_PORT || 3090)], { cwd: dir, detached: true, stdio: 'ignore' });
      child.on('error', e => log(`[update] update.sh could not start: ${e.message}`));
      child.unref();
      log(`[update] started update.sh for ${s.version} (process ${child.pid})`);
      return { started: true, version: s.version };
    }
    if (process.env.OAK_TEST_UPDATE) { fs.writeFileSync(progressFile, `test: would run update.ps1 -Version ${s.version} -CorePid ${process.pid}\n`); return { started: true, version: s.version }; }
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script,
      '-Version', s.version, '-From', currentVersion, '-CorePid', String(process.pid), '-Root', root];
    // 2.32.1: started through Windows (WMI, Win32_Process.Create) rather than as a detached child of this Core.
    // A detached powershell.exe (no console) died while starting up on a test PC, before running a line of
    // update.ps1 (2.27.1 and 2.30.0 -> 2.32.0: one "console is starting up" event, then nothing). A normal child
    // would be ended with this Core, which the updater stops. The WMI process is nobody's child, gets its own
    // (hidden) console, and runs as the same user.
    // conhost --headless (2.32.2): PowerShell gets a console that is never shown (no flash, no Windows Terminal).
    const conhost = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'conhost.exe');
    const commandLine = [...(fs.existsSync(conhost) ? [conhost, '--headless'] : []), ps, ...args].map(winQuote).join(' ');
    const r = await launchViaWmi(commandLine, dir).catch(e => ({ ok: false, error: e.message }));
    if (r.ok) { log(`[update] started update.ps1 for ${s.version} through Windows (process ${r.pid})`); return { started: true, version: s.version }; }
    log(`[update] Windows did not start update.ps1 (${r.error}); trying it directly`);
    const child = spawn(ps, args, { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', e => log(`[update] update.ps1 could not start: ${e.message}`));
    child.unref();
    log(`[update] started update.ps1 for ${s.version} (process ${child.pid})`);
    return { started: true, version: s.version };
  }

  function status() {
    let progress = '';
    try { progress = fs.readFileSync(progressFile, 'utf8').trim().split('\n').pop(); } catch {}
    let previous = null;
    try { const pj = path.join(root, 'app.previous', 'core.js'); if (fs.existsSync(pj)) previous = (/^const VERSION = '([^']+)';$/m.exec(fs.readFileSync(pj, 'utf8')) || [])[1] || null; } catch {}
    const last = takeResult();
    // The updater is still finishing (it started this Core and has not written its result yet): the window asks again.
    const finishing = !last && /Starting Oakbloom |going back to /.test(progress);
    return { version: currentVersion, staged: staged(), last, finishing, progress, previous };
  }

  return { stage, discard, apply, status, staged };
}

module.exports = { winQuote, launchViaWmi, make, newer, unzipAll };
