// Oakbloom Core - what differs between Windows and Linux (Fedora GNOME), in one place (2.75).
// Windows goes through its own signed tools (taskkill.exe, explorer.exe, PowerShell); Linux through what every
// GNOME desktop has (gio, gdbus, zenity, kill). Nothing here installs anything.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { execFile, execFileSync, spawn } = require('node:child_process');

const WIN = process.platform === 'win32';
const LINUX = process.platform === 'linux';
const SYS = process.env.SystemRoot || 'C:\\Windows';
const winTool = name => path.join(SYS, 'System32', name);

// Options for a program Oakbloom runs in the background. On Linux it gets its own process group, so that
// killTree can end it together with everything it started (the engine's per-model processes).
const bgOptions = (extra = {}) => ({ windowsHide: true, ...(WIN ? {} : { detached: true }), ...extra });

// Linux: every process below this one, from /proc.
function children(pid) {
  const below = new Map();
  try {
    for (const d of fs.readdirSync('/proc')) if (/^\d+$/.test(d)) {
      try { const up = Number(fs.readFileSync(`/proc/${d}/stat`, 'latin1').replace(/^.*\) /s, '').split(' ')[1]); below.set(up, [...(below.get(up) || []), Number(d)]); } catch { /* just ended */ }
    }
  } catch { return []; }
  const all = []; for (let next = [pid]; next.length;) { next = next.flatMap(p => below.get(p) || []); all.push(...next); }
  return all;
}
// Ends a process and everything it started. Resolves when the signal has been sent.
function killTree(pid) {
  pid = Number(pid);
  if (!pid) return Promise.resolve();
  if (WIN) return new Promise(r => execFile(winTool('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => r()));
  // Children in a group of their own first: engine b13499 starts one that outlived its parent and kept the port (2.120).
  const outside = children(pid);
  // Its own group first (started with bgOptions); then the process alone (started some other way).
  try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch {} }
  for (const p of outside) { try { process.kill(p, 'SIGKILL'); } catch { /* went with the group */ } }
  return Promise.resolve();
}

// Does a process with this id still run?
function alive(pid) {
  try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// 2.180.1: is the process with this id the program it is taken for? An id kept in a file may belong to another program after
// a restart of the computer. `name` is part of its command line (Linux) or the program's file name (Windows).
function isProgram(pid, name) {
  pid = Number(pid);
  if (!pid || !alive(pid)) return Promise.resolve(false);
  if (LINUX) { try { return Promise.resolve(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').toLowerCase().includes(name.toLowerCase())); } catch { return Promise.resolve(false); } }
  if (!WIN) return Promise.resolve(true);
  return new Promise(resolve => execFile(winTool('tasklist.exe'), ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 10000 },
    (err, out) => resolve(!err && String(out).toLowerCase().includes(`"${name.toLowerCase()}"`))));
}
// Ends the program whose id is kept in a file (with everything it started), if it still is that program.
async function killKept(file, name) {
  let pid = 0; try { pid = parseInt(fs.readFileSync(file, 'utf8'), 10); } catch { return; }
  if (pid && await isProgram(pid, name)) await killTree(pid);
  try { fs.rmSync(file, { force: true }); } catch {}
}

// How two paths are compared: Windows takes X and x for the same letter, Linux does not.
const pathKey = p => (WIN ? String(p).toLowerCase() : String(p));

// 2.162: GNOME lets a program come to the front only with a token from the window the user clicked in. The Oakbloom
// window gives one with each click on Open or Show in folder (header X-Oak-Front); without it Files stays behind.
const front = new AsyncLocalStorage();
const withFront = (token, f) => front.run(/^[\w.:+/=@-]{1,200}$/.test(token || '') ? token : '', f);
const gdbus = (method, p) => new Promise(resolve => execFile('gdbus', ['call', '--session', '--dest', 'org.freedesktop.FileManager1',
  '--object-path', '/org/freedesktop/FileManager1', '--method', `org.freedesktop.FileManager1.${method}`,
  `['file://${p.split('/').map(encodeURIComponent).join('/').replace(/'/g, '%27')}']`, front.getStore() || ''], { timeout: 10000 }, err => resolve(!err)));

const quietRun = (file, args) => new Promise(resolve => {
  const t = front.getStore();
  const c = spawn(file, args, { stdio: 'ignore', detached: !WIN, ...(t ? { env: { ...process.env, XDG_ACTIVATION_TOKEN: t, DESKTOP_STARTUP_ID: t } } : {}) });
  c.on('error', () => resolve(false));
  c.on('spawn', () => { c.unref(); resolve(true); });
});

// Opens a file or folder with its usual program (Files for a folder, the browser for a page).
// Not windowsHide on Windows: Explorer would honour it and open its window hidden.
async function openPath(p) {
  if (WIN) return new Promise(r => execFile('explorer.exe', [p], () => r(true)));
  if (!LINUX) return false;
  let dir = false; try { dir = fs.statSync(p).isDirectory(); } catch { /* the program says what is wrong */ }
  return (dir && await gdbus('ShowFolders', p)) || await quietRun('gio', ['open', p]) || quietRun('xdg-open', [p]);
}

// 2.215: the quotes stand around the path only. Node puts them around the whole argument when there is a space in it ("/select,C:\Users\First Last\…"),
// which Explorer does not understand: it opened Documents and selected nothing. (A Windows file name cannot hold a quote.)
const selectArgs = file => [`/select,"${path.win32.normalize(String(file)).replace(/"/g, '')}"`];
// Shows a file in the file manager with the file selected (Explorer /select, or GNOME Files through the
// freedesktop FileManager1 interface); its folder when that does not work.
async function showInFolder(file) {
  if (WIN) return new Promise(r => execFile('explorer.exe', selectArgs(file), { windowsVerbatimArguments: true }, () => r(true)));
  if (!LINUX) return false;
  return await gdbus('ShowItems', file) || openPath(path.dirname(file));
}

// 2.184: moves files to the trash (the Recycle Bin on Windows). Resolves to the ones that are gone from their place; a file that
// cannot go there, because its disk has no trash or a program has it open, stays where it is. Never deletes for good.
async function trash(files) {
  for (let i = 0; i < files.length; i += 40) {
    const part = files.slice(i, i + 40);
    await new Promise(r => {
      if (LINUX) execFile('gio', ['trash', '--', ...part], { timeout: 60000 }, () => r());
      else if (WIN) execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName Microsoft.VisualBasic; foreach ($p in (ConvertFrom-Json $env:OAK_TRASH)) { try { " +
        "if (([IO.DriveInfo][IO.Path]::GetPathRoot($p)).DriveType -eq 'Fixed') { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') } } catch { } }"],
        { windowsHide: true, timeout: 60000, env: { ...process.env, OAK_TRASH: JSON.stringify(part) } }, () => r());
      else r();
    });
  }
  return files.filter(f => !fs.existsSync(f));
}

// The user's Documents folder. Windows asks Windows (it may be in OneDrive); Linux reads ~/.config/user-dirs.dirs, as
// xdg-user-dir does (it may be called "Dokument" on a Swedish desktop). Asked once: lib/home.js remembers the answer.
function documentsFolderNow() {
  const fallback = path.join(os.homedir(), 'Documents');
  if (WIN) {
    try {
      const p = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')"], { windowsHide: true, timeout: 15000, encoding: 'utf8' }).trim();
      return p || fallback;
    } catch { return fallback; }
  }
  if (!LINUX) return fallback;
  try {
    const m = /^XDG_DOCUMENTS_DIR="([^"]+)"/m.exec(fs.readFileSync(path.join(os.homedir(), '.config', 'user-dirs.dirs'), 'utf8'));
    const p = m && m[1].replace(/^\$HOME/, os.homedir());
    if (p && p !== os.homedir() && fs.existsSync(p)) return p;
  } catch {}
  return fallback;
}

// GNOME's own dialogs (zenity, part of Fedora Workstation) for picking a folder or a program.
// Resolves to the path, or '' when cancelled.
function zenityPick({ title, directory = false }) {
  if (!LINUX) return Promise.reject(new Error('not on Linux'));
  const args = ['--file-selection', `--title=${title}`, ...(directory ? ['--directory'] : [])];
  return new Promise((resolve, reject) => execFile('zenity', args, { timeout: 10 * 60 * 1000, encoding: 'utf8' }, (err, out) => {
    if (err && err.code === 'ENOENT') return reject(new Error('The file picker needs zenity (sudo dnf install zenity).'));
    if (err && !out) return resolve('');                     // cancelled
    resolve(String(out || '').trim());
  }));
}

// How the app names the file manager and the system in its texts.
const names = WIN ? { files: 'Explorer', system: 'Windows' } : { files: 'Files', system: 'Linux' };

// The accent colour chosen in Windows Settings → Personalisation → Colours (2.108), as the two shades Windows' own
// apps use: the darker one on light backgrounds, the lighter one on dark. Windows keeps the whole palette in the
// registry (8 colours of 4 bytes: three lighter, the colour itself, three darker). null when it cannot be read;
// on Linux always null, where the Oakbloom window itself passes GNOME's accent to the page (linux/window.js).
let accentAt = 0, accentLast = null;
function parseAccentPalette(text) {
  const m = /AccentPalette\s+REG_BINARY\s+([0-9A-Fa-f]{56,})/.exec(String(text || ''));
  if (!m) return null;
  const hex = i => '#' + m[1].slice(i * 8, i * 8 + 6).toLowerCase();
  return { light: hex(4), dark: hex(1) };   // Dark1 on light, Light2 on dark (as WinUI does)
}
function accentColor() {
  const test = process.env.OAK_TEST_ACCENT;   // "#rrggbb,#rrggbb" in tests
  if (test) { const [light, dark] = test.split(','); return Promise.resolve({ light, dark: dark || light }); }
  if (!WIN) return Promise.resolve(null);
  if (Date.now() - accentAt < 3000) return Promise.resolve(accentLast);
  return new Promise(resolve => execFile(winTool('reg.exe'), ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent', '/v', 'AccentPalette'],
    { windowsHide: true, timeout: 4000 }, (err, out) => { accentAt = Date.now(); accentLast = err ? null : parseAccentPalette(out); resolve(accentLast); }));
}

// 2.198: the system's name and version as the user knows it ("Fedora Linux 45", "Windows 11"), for the model's instructions.
function systemName(file = '/etc/os-release') {
  if (WIN) return `Windows ${Number(os.release().split('.')[2]) >= 22000 ? 11 : 10}`;
  try { const t = fs.readFileSync(file, 'utf8'), get = k => (new RegExp(`^${k}="?([^"\n]*)`, 'm').exec(t) || [])[1] || ''; return `${get('NAME')} ${get('VERSION_ID')}`.trim().slice(0, 40) || 'Linux'; } catch { return LINUX ? 'Linux' : ''; }
}

// 2.203: work begins. On Windows, fullspeed.ps1 asks for full processor speed for this Core and what it started (see there); it
// stays for ten quiet minutes. Nothing on other systems, and when it cannot start the work is only slower.
let speed = null, speedOff = !WIN || process.env.OAK_FULL_SPEED === '0';
function fullSpeed() {
  if (speedOff) return;
  if (!speed) {
    const c = speed = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'fullspeed.ps1'), '-Root', String(process.pid)], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    const gone = () => { if (speed === c) speed = null; };
    c.on('error', () => { gone(); speedOff = true; }); c.on('exit', code => { gone(); if (code) { speedOff = true; console.log(`[speed] fullspeed.ps1 ended (${code}); Windows decides which cores are used`); } });
    c.stdin.on('error', () => {}); c.unref(); c.stdin.unref && c.stdin.unref();
  }
  try { speed.stdin.write('\n'); } catch { /* it is ending */ }
}
module.exports = { selectArgs, fullSpeed, systemName, accentColor, parseAccentPalette, WIN, LINUX, bgOptions, children, killTree, killKept, isProgram, pathKey, alive, withFront, openPath, showInFolder, trash, documentsFolderNow, zenityPick, names };
