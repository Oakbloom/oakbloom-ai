// Oakbloom Core - the coding workspace: the model runs commands and writes files inside the sealed
// WSL distribution "Oakbloom" (user "oakbloom", no sudo, no Windows drives, no Windows programs).
// Only Windows' own signed wsl.exe is used; nothing runs on Windows itself.
// On Linux (2.75) the same workspace is a sealed Podman container (lib/podman.js): the commands below are written
// for wsl.exe, and podman.js turns each of them into a "podman exec" in that container.
'use strict';

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const platform = require('./platform');
const newfiles = require('./newfiles');
const podman = require('./podman');
const dirs = require('./projectdirs');

const DISTRO = 'Oakbloom';
const USER = 'oakbloom';
const HOME = '/home/oakbloom';
const WS = `${HOME}/Workspace`;
const WSL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe');
const ENV = { ...process.env, WSL_UTF8: '1' };            // plain UTF-8 output from wsl.exe
const OUT_CAP = 16000;                                    // characters of output kept for the model
const EDIT_CAP = 4_000_000;                               // the largest file edit_file changes, in characters
const DEFAULT_TIMEOUT = 120, MAX_TIMEOUT = 900;

// The seal, applied by root when the workspace is created.
const ROOT_SETUP = `set -euo pipefail
id ${USER} >/dev/null 2>&1 || useradd -m -s /bin/bash ${USER}
gpasswd -d ${USER} sudo >/dev/null 2>&1 || true
passwd -l ${USER} >/dev/null 2>&1 || true
cat > /etc/wsl.conf <<'EOF'
# Written by Oakbloom AI. This distribution is the AI's sealed workspace.
[boot]
systemd = true
[user]
default = ${USER}
[automount]
enabled = false
mountFsTab = false
[interop]
enabled = false
appendWindowsPath = false
EOF
mkdir -p ${WS}
chown -R ${USER}:${USER} ${HOME}
echo root-setup-done`;

function run(args, opts = {}) {
  if (platform.LINUX) return podman.run(args, { cap: OUT_CAP, ...opts });
  const { input, timeout = 60000, signal, cap = OUT_CAP } = opts;
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ code: -1, out: '', err: 'The workspace needs Windows (WSL) or Linux (Podman).' });
    const child = spawn(WSL, args, { env: ENV, windowsHide: true });
    let out = '', err = '', done = false, cut = false;
    const keep = (s, d) => { s += d; if (s.length > cap * 4) { cut = true; s = s.slice(0, cap) + '\n…\n' + s.slice(-cap * 2); } return s; };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');   // a letter such as å may lie across two pieces
    child.stdout.on('data', d => { out = keep(out, d); });
    child.stderr.on('data', d => { err = keep(err, d); });
    child.stdin.on('error', () => {});
    const finish = code => { if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); resolve({ code, out, err, cut }); };
    const timer = setTimeout(() => { child.kill(); finish(124); }, timeout);
    const onAbort = () => { child.kill(); finish(130); };
    child.on('error', e => { err += e.message; finish(-1); });
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    child.on('close', code => finish(code));
    if (input != null) child.stdin.end(input); else child.stdin.end();
  });
}

// Runs bash inside the workspace as the sealed user. The script travels base64-encoded, so no
// quoting can break between Windows and Linux.
function bash(script, opts = {}) {
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  // SHLVL=2: Ubuntu's .bash_logout runs at the end of a first login shell, and after "set -e" its clear_console, which fails without a terminal, turned a
  // script's "exit 0" into exit 1 (2.145.2, seen on a Fedora laptop; the model's own commands too).
  return run(['-d', DISTRO, '-u', USER, '--cd', WS, '--exec', 'bash', '-lc', `SHLVL=2; eval "$(echo ${b64} | base64 -d)"`], opts);
}

// ---------- status and setup ----------
async function distros() {
  const r = await run(['-l', '-q'], { timeout: 20000 });
  if (r.code !== 0) return null;                                  // WSL is not installed (or not ready)
  return r.out.replace(/\u0000/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

// Is hardware virtualization usable, and is Windows waiting for a restart to finish installing something?
// WSL 2 needs virtualization, which is switched off in the BIOS/UEFI on some PCs. When Windows' own hypervisor
// already runs, the processor reports "off" even though it is on. A pending restart is what Windows itself
// records (Component Based Servicing\RebootPending), so a shutdown with Fast Startup does not count as one.
function windowsState() {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ virtualization: null, rebootPending: null });
    const script = "$c = Get-CimInstance Win32_ComputerSystem; $p = Get-CimInstance Win32_Processor | Select-Object -First 1; " +
      "[pscustomobject]@{ hv = [bool]$c.HypervisorPresent; fw = [bool]$p.VirtualizationFirmwareEnabled; " +
      "rp = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending') } | ConvertTo-Json -Compress";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000 }, (err, out) => {
      try { const r = JSON.parse(String(out).trim()); resolve({ virtualization: r.hv || r.fw, rebootPending: !!r.rp }); }
      catch { resolve({ virtualization: null, rebootPending: null }); }
    });
  });
}
const virtualization = async () => (await windowsState()).virtualization;

// WSL itself: "wsl -l" fails when WSL is installed but has no Linux yet, so ask "wsl --status".
async function wslInstalled() {
  const r = await run(['--status'], { timeout: 20000 });
  return r.code === 0;
}

// Installs WSL (Windows' own installer, administrator permission once) and waits for it to finish.
function installWsl() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('WSL needs Windows.'));
    // 1223: the user said no to Windows' question (its text is in the language of Windows).
    const script = "$ErrorActionPreference='Stop'; try { $p = Start-Process wsl.exe -ArgumentList '--install --no-distribution' -Verb RunAs -Wait -PassThru } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; if ($e.NativeErrorCode -eq 1223) { exit 223 }; throw }; exit $p.ExitCode";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30 * 60000 }, (err, out, errOut) => {
      const text = `${out || ''}\n${errOut || ''}`;
      if (/cancel|\b1223\b|avbr[öo]t/i.test(text) || (err && err.code === 223)) return reject(new Error('Windows did not get permission (the prompt was declined).'));
      resolve({ code: err ? (err.code ?? 1) : 0, text: text.trim().slice(-300) });
    });
  });
}

async function status() {
  if (platform.LINUX) return podman.status(bash);
  if (process.platform !== 'win32') return { platform: process.platform, wsl: false, distro: false };
  const list = await distros();
  if (!list) return { wsl: await wslInstalled(), distro: false };
  if (!list.includes(DISTRO)) return { wsl: true, distro: false };
  const r = await bash(`echo "user=$(whoami)"
    if [ -e /mnt/c/Windows ]; then echo drives=open; else echo drives=sealed; fi
    if command -v cmd.exe >/dev/null 2>&1; then echo programs=open; else echo programs=sealed; fi
    if sudo -n true 2>/dev/null; then echo admin=open; else echo admin=sealed; fi
    echo "python=$(python3 --version 2>&1 | cut -d' ' -f2)"
    echo "node=$(PATH="$HOME/.local/node/bin:$PATH" node --version 2>/dev/null | tr -d v)"
    echo "git=$(git --version 2>/dev/null | cut -d' ' -f3)"
    echo "uv=$(command -v uv >/dev/null 2>&1 && echo yes || (test -x ~/.local/bin/uv && echo yes) || echo no)"
    echo "net=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://pypi.org/simple/ 2>/dev/null || echo none)"
    echo "files=$(find ${WS} -type f 2>/dev/null | wc -l)"`, { timeout: 60000 });
  const kv = Object.fromEntries(r.out.split(/\r?\n/).map(l => l.split('=')).filter(a => a.length >= 2).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
  const sealed = kv.user === USER && kv.drives === 'sealed' && kv.programs === 'sealed' && kv.admin === 'sealed';
  return { wsl: true, distro: true, ok: r.code === 0, sealed, user: kv.user, drives: kv.drives, programs: kv.programs, admin: kv.admin,
    python: kv.python || null, uv: kv.uv === 'yes', node: kv.node || null, git: kv.git || null, internet: /^[23]\d\d$/.test(kv.net || ''), files: Number(kv.files) || 0,
    windowsPath: `\\\\wsl.localhost\\${DISTRO}\\home\\${USER}\\Workspace`, error: r.code === 0 ? null : (r.err || r.out).trim().slice(0, 300) };
}

// Creates the sealed workspace in its own folder (needs WSL already installed).
async function create(location, onStatus) {
  if (platform.LINUX) {
    await podman.create(onStatus, { ensureNode });
    onStatus('Checking the seal…');
    const st = await status();
    if (!st.sealed) throw new Error(`The seal is not complete (user ${st.user}, drives ${st.drives}, admin ${st.admin}).`);
    return st;
  }
  const list = await distros();
  if (!list) throw new Error('WSL is not installed yet.');
  if (!list.includes(DISTRO)) {
    onStatus('Downloading the Linux system for the workspace (about 400 MB, once)…');
    const r = await run(['--install', 'Ubuntu-24.04', '--name', DISTRO, '--location', location, '--no-launch'], { timeout: 30 * 60000 });
    if (!(await distros() || []).includes(DISTRO)) throw new Error(`Could not create the workspace: ${(r.err || r.out).trim().slice(-300)}`);
  }
  onStatus('Sealing the workspace (no Windows drives, no Windows programs, no admin rights)…');
  const s = await run(['-d', DISTRO, '-u', 'root', '--exec', 'bash', '-s'], { input: ROOT_SETUP.replace(/\r/g, ''), timeout: 5 * 60000 });
  if (!/root-setup-done/.test(s.out)) throw new Error(`Sealing failed: ${(s.err || s.out).trim().slice(-300)}`);
  await run(['--terminate', DISTRO], { timeout: 30000 });
  onStatus('Installing uv (the Python package manager) inside the workspace…');
  await bash('command -v uv >/dev/null 2>&1 || test -x ~/.local/bin/uv || (curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh)', { timeout: 5 * 60000 });
  onStatus('Installing Node.js (npm) inside the workspace…');
  await ensureNode();
  onStatus('Checking the seal…');
  const st = await status();
  if (!st.sealed) throw new Error(`The seal is not complete (user ${st.user}, drives ${st.drives}, programs ${st.programs}, admin ${st.admin}).`);
  return st;
}

// 2.72: Node.js and npm for the sealed user (no sudo, so not from apt): the official build from nodejs.org, newest
// LTS, checked against its SHA256SUMS before it is unpacked into ~/.local/node. Workspaces made before 2.72 get it
// the first time Oakbloom sees them without it.
const NODE_SETUP = `set -euo pipefail
command -v node >/dev/null 2>&1 && exit 0
~/.local/node/bin/node --version >/dev/null 2>&1 && exit 0
case "$(uname -m)" in x86_64) A=x64;; aarch64) A=arm64;; *) echo "no Node.js build for $(uname -m)"; exit 1;; esac
V=$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c "import json,sys; print(next(r['version'] for r in json.load(sys.stdin) if r['lts'] and 'linux-$A' in r['files']))")
F=node-$V-linux-$A.tar.xz
T=$(mktemp -d); cd "$T"
curl -fsSLO --retry 3 "https://nodejs.org/dist/$V/$F"
curl -fsSL "https://nodejs.org/dist/$V/SHASUMS256.txt" | grep " $F\$" | sha256sum -c - >/dev/null
mkdir -p ~/.local/node.tmp && tar -xJf "$F" -C ~/.local/node.tmp --strip-components=1
rm -rf ~/.local/node && mv ~/.local/node.tmp ~/.local/node && cd / && rm -rf "$T"
~/.local/node/bin/node --version >/dev/null
echo "node $V installed"`;
// Node.js 26 needs libatomic1, which Ubuntu's small system leaves out. In WSL root adds it (the sealed user has no sudo);
// on Linux it is part of the container's image (podman.js).
const NODE_LIB = 'ldconfig -p | grep -q libatomic.so.1 || (apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libatomic1)';
let nodeSetup = null;
function ensureNode() {
  if (!nodeSetup) nodeSetup = (async () => {
    if (!platform.LINUX) await run(['-d', DISTRO, '-u', 'root', '--exec', 'bash', '-c', NODE_LIB], { timeout: 5 * 60000 });
    return bash(NODE_SETUP, { timeout: 10 * 60000 });
  })().finally(() => { nodeSetup = null; });
  return nodeSetup;
}

// ---------- tools for the model ----------
const DEFS = [
  { type: 'function', function: {
    name: 'run_command',
    description: 'Run a bash command in your Linux workspace (Ubuntu 24.04, current folder ~/Workspace). Use it to run and test code, ' +
      'do exact calculations, process data and inspect files. git, Node.js (npm), Python 3 and uv are available: install Python packages with `pip install <package>`. There is no sudo and no access to the user\'s ' +
      (platform.LINUX ? 'other' : 'Windows') + ' files. Do not start programs that keep running (such as servers); they are stopped at the timeout.',
    parameters: { type: 'object', properties: {
      command: { type: 'string', description: 'The bash command or script to run.' },
      timeout_seconds: { type: 'integer', description: `Stop after this many seconds (default ${DEFAULT_TIMEOUT}, max ${MAX_TIMEOUT}).` },
    }, required: ['command'] } } },
  { type: 'function', function: {
    name: 'write_file',
    description: 'Create or overwrite a text file in the workspace. Use this instead of echo or heredocs for code and documents.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Path relative to ~/Workspace, for example "project/main.py".' },
      content: { type: 'string', description: 'The full file content.' },
    }, required: ['path', 'content'] } } },
  { type: 'function', function: {
    name: 'read_file',
    description: 'Read a text file from the workspace.',
    parameters: { type: 'object', properties: {
      path: { type: 'string', description: 'Path relative to ~/Workspace.' },
    }, required: ['path'] } } },
];

// 2.195: in a project's chat the folder is ~/Projects/<its folder>. The model is told ~/Workspace in every chat (so no chat reads
// different instructions), and that means this folder in its paths and commands too.
const place = () => { const f = dirs.here(); return f ? `${HOME}/Projects/${f}` : WS; };
const sh = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
// The command's own ~/Workspace. A folder name with a space would fall apart in it, so then a link without one stands for it.
function inPlace(cmd) {
  const dir = place(); if (dir === WS) return { cmd, before: '' };
  const plain = /^[\w\p{L}/.-]+$/u.test(dir), link = `${HOME}/.oak-projects/${crypto.createHash('sha256').update(dir).digest('hex').slice(0, 10)}`;
  const out = cmd.replace(/(?:~|\$HOME|\$\{HOME\}|\/home\/oakbloom)\/Workspace(?![\w-]|\.\w)/g, () => (plain ? dir : `${link}/.`));
  return { cmd: out, before: `mkdir -p ${sh(dir)} && cd ${sh(dir)} || exit 1\n` + (plain || out === cmd ? '' : `mkdir -p ~/.oak-projects && ln -sfn ${sh(dir)} ${link}\n`) };
}
// Keeps paths inside the chat's folder.
function wsPath(p) {
  const its = dirs.split(p), at = dirs.here();              // a name from the chat's list of files (lib/projectdirs.js)
  if (its && (!at || at === its.folder)) p = its.rel;
  const WS = its && !at ? `${HOME}/Projects/${its.folder}` : place();
  let rel = String(p || '').replace(/\\/g, '/').replace(/^(~|\/home\/oakbloom)\/Workspace(\/|$)/, '');
  for (const d of at ? [WS, WS.replace(HOME, '~')] : []) if (rel === d || rel.startsWith(d + '/')) rel = rel.slice(d.length + 1);
  rel = rel.replace(/^(?:~\/)?(?:[^/]+\/){0,3}Oakbloom\/Workspace\/(?=.)/, '');     // 2.204: the folder as the user knows it
  if (!rel || rel.includes('\0')) throw new Error('A file path is needed.');
  const full = path.posix.normalize(path.posix.join(WS, rel));
  if (full !== WS && !full.startsWith(WS + '/')) throw new Error('Files must stay inside ~/Workspace.');
  return full;
}

function clip(s) {
  s = String(s || '');
  if (s.length <= OUT_CAP) return s;
  return s.slice(0, OUT_CAP / 4) + `\n… (${s.length - OUT_CAP} characters left out) …\n` + s.slice(-OUT_CAP * 3 / 4);
}

// 2.166: "python", "pip" and "uv pip install" work at once. Ubuntu has only "python3", without pip, and small models went in
// circles between "command not found", "No virtual environment found" and "No module named pip".
// One environment of the workspace's own (~/.local/py, with pip) is made at the first command. Small commands in ~/.local/oak choose
// between it and a project's own .venv in the current folder, so python, pip and "uv pip" always mean the same one.
// "uv venv" adds pip, and keeps an environment that is already there instead of failing (never UV_VENV_CLEAR: "uv venv ." would
// empty the folder). A .venv from before 2.166 gets its pip. What needs the internet and failed is tried again after an hour.
const PY_ENV = `export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$PATH" OAK_PY="$HOME/.local/py" UV_VENV_SEED=1
O="$HOME/.local/oak"
if [ ! -e "$O/v1" ]; then
  mkdir -p "$O"
  cat > "$O/python" <<'EOF'
#!/bin/bash
for p in "$PWD/.venv/bin/python" "$OAK_PY/bin/python"; do [ -x "$p" ] && exec "$p" "$@"; done
exec /usr/bin/python3 "$@"
EOF
  cp "$O/python" "$O/python3"
  printf '#!/bin/bash\\nexec python -m pip "$@"\\n' > "$O/pip"
  cp "$O/pip" "$O/pip3"
  cat > "$O/uv" <<'EOF'
#!/bin/bash
PATH=":$PATH:"; PATH="\${PATH//:$HOME\\/.local\\/oak:/:}"; PATH="\${PATH#:}"; export PATH="\${PATH%:}"
if [ "$1" = venv ]; then
  case " $* " in *" --clear "*|*" -c "*|*" --allow-existing "*) ;; *) shift; set -- venv --allow-existing "$@";; esac
elif [ "$1" = pip ] && [ -z "$VIRTUAL_ENV" ] && [ ! -x .venv/bin/python ] && [ -x "$OAK_PY/bin/python" ]; then
  export VIRTUAL_ENV="$OAK_PY"
fi
exec uv "$@"
EOF
  chmod +x "$O"/* && touch "$O/v1"
fi
haspip() { [ -x "$OAK_PY/bin/pip" ] && { [ ! -x .venv/bin/python ] || [ -x .venv/bin/pip ]; }; }
if ! haspip && [ -z "$(find "$O/tried" -mmin -60 2>/dev/null)" ]; then
  {
    [ -x "$OAK_PY/bin/pip" ] || /usr/bin/python3 -m venv --system-site-packages "$OAK_PY" || timeout 60 uv venv --allow-existing --system-site-packages --python /usr/bin/python3 "$OAK_PY" ||
      UV_VENV_SEED=0 uv venv --allow-existing --system-site-packages --python /usr/bin/python3 "$OAK_PY"
    [ ! -x .venv/bin/python ] || [ -x .venv/bin/pip ] || .venv/bin/python -m ensurepip --default-pip || timeout 30 uv pip install --python .venv/bin/python pip
  } >/dev/null 2>&1
  haspip || touch "$O/tried"
fi
export PATH="$O:.venv/bin:$OAK_PY/bin:$PATH"`;
// The container has no screen, so a game made in Python can never be seen: said when it happens.
const NO_SCREEN = /No module named '?(pygame|tkinter|_tkinter|turtle|ursina|pyglet|arcade|panda3d)\b|no \$DISPLAY|cannot open display|could not connect to display|No available video device/i;
const SCREEN_HINT = '\n[Oakbloom: programs with their own window cannot be shown from here. Make one self-contained HTML file with JavaScript instead: it is shown in the chat and can be played there.]';

async function runCommand({ command, timeout_seconds }, signal) {
  const cmd = String(command || '').trim();
  if (!cmd) return { ok: false, text: 'Error: the command was empty.', summary: 'empty command' };
  const t = Math.min(MAX_TIMEOUT, Math.max(1, parseInt(timeout_seconds, 10) || DEFAULT_TIMEOUT));
  const tag = crypto.randomBytes(6).toString('hex');
  // `timeout` stops the command inside Linux too, and the tag lets Stop find leftovers.
  const at = inPlace(cmd), quoted = sh(at.cmd);
  // Files the command made (a chart saved by matplotlib, a PDF) are listed after it, marked, so the
  // chat can show them; a marker file taken before the run tells which ones are new or changed.
  const script = `export OAKBLOOM_JOB=${tag}\n${at.before}${PY_ENV}\nM=$(mktemp); ` +
    `timeout -k 5 ${t} bash -c ${quoted} </dev/null 2>&1; rc=$?; ` +
    `${newfiles.findNew('$M')} | head -200 | sed 's|^\\./|@@OAKFILE@@ |'; rm -f "$M"; exit $rc`;
  const started = Date.now();
  const r = await bash(script, { timeout: (t + 20) * 1000, signal });
  if (r.code === 130 || r.code === 124) {
    // (2.180.1: the tag is in the programs' environment, not in their command line, so pkill -f never found them)
    await bash(`for p in $(grep -lsz "^OAKBLOOM_JOB=${tag}$" /proc/[0-9]*/environ | cut -d/ -f3); do kill -KILL $p 2>/dev/null; done; true`, { timeout: 15000 });
  }
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const files = [];
  r.out = r.out.replace(/^@@OAKFILE@@ (.+)\n?/gm, (m, f) => { files.push(f.trim()); return ''; });
  const out = clip(r.out + (r.err ? `\n${r.err}` : '')).trimEnd();
  const code = r.code === 124 ? 'timed out' : r.code;
  const text = `Exit code: ${code} (${secs} s)\n` + (out ? `Output:\n${out}` : '(no output)') + (r.code !== 0 && NO_SCREEN.test(out) ? SCREEN_HINT : '');
  return {
    ok: r.code === 0, text,
    summary: r.code === 0 ? `done in ${secs} s` : r.code === 124 ? `stopped after ${t} s` : r.code === 130 ? 'stopped' : `exit code ${r.code}`,
    output: out.slice(-6000), sources: [], files: newfiles.pick(files),
  };
}

async function writeFile({ path: p, content }, signal) {
  let full;
  try { full = wsPath(p); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  const text = String(content == null ? '' : content);
  if (text.length > 2_000_000) return { ok: false, text: 'Error: the file is too large (max 2 MB).', summary: 'too large' };
  const r = await run(['-d', DISTRO, '-u', USER, '--exec', 'bash', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'write', full], { input: text, timeout: 60000, signal });
  if (r.code !== 0) return { ok: false, text: `Could not write ${p}: ${(r.err || r.out).trim().slice(0, 300)}`, summary: 'write failed' };
  const lines = text ? text.split('\n').length : 0;
  const rel = full.slice(place().length + 1);
  return { ok: true, text: `Wrote ~/Workspace/${rel} (${lines} lines, ${text.length} characters).`, summary: `${lines} lines`, file: rel, sources: [] };
}

// 2.22: binary files the Core makes for the model (Word and Excel documents).
async function writeBytes(p, buf, signal) {
  const full = wsPath(p);
  const r = await run(['-d', DISTRO, '-u', USER, '--exec', 'bash', '-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'write', full], { input: buf, timeout: 60000, signal });
  if (r.code !== 0) throw new Error((r.err || r.out).trim().slice(0, 300) || 'write failed');
  return full.slice(place().length + 1);
}
// The bytes of a picture for a document (office.js).
async function readBytes(p) {
  try { return await require('node:fs').promises.readFile(windowsPathOf(p)); } catch (e) { throw new Error(e.code === 'ENOENT' ? `there is no picture ${p} in the workspace` : e.message); }
}
async function editFile({ path: p, old_text, new_text }, signal) {
  const edit = require('./edit');
  let full;
  try { full = wsPath(p); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  const r0 = await run(['-d', DISTRO, '-u', USER, '--exec', 'cat', full], { timeout: 60000, signal, cap: EDIT_CAP / 4 });
  if (r0.code !== 0) return { ok: false, text: `Could not read ${p}: ${(r0.err || r0.out).trim().slice(0, 300)}`, summary: 'not found' };
  // 2.180.1: a file over 64,000 characters came back with its middle cut out, and was then saved like that.
  if (r0.cut) return { ok: false, text: `Error: ${p} is too large for edit_file (max ${EDIT_CAP / 1e6} MB). Change it with a command instead.`, summary: 'too large' };
  if (r0.out.includes('\ufffd')) return { ok: false, text: `Error: ${p} is not saved as UTF-8, so edit_file would spoil its letters. Change it with a command instead (for example with sed or Python).`, summary: 'not UTF-8' };
  const rel = full.slice(place().length + 1);
  const r = edit.apply(r0.out, old_text, new_text, rel);
  if (r.error) return { ok: false, text: `Error: ${r.error}`, summary: 'not changed' };
  const w = await run(['-d', DISTRO, '-u', USER, '--exec', 'bash', '-c', 'cat > "$1"', 'write', full], { input: r.text, timeout: 60000, signal });
  if (w.code !== 0) return { ok: false, text: `Could not write ${p}: ${(w.err || w.out).trim().slice(0, 300)}`, summary: 'write failed' };
  return { ok: true, text: `Changed ~/Workspace/${rel} at line ${r.line} (${r.removed} line${r.removed === 1 ? '' : 's'} replaced by ${r.added}).`, summary: edit.summary(r), file: rel, sources: [] };
}
async function readFile({ path: p }, signal) {
  let full;
  try { full = wsPath(p); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  const r = await run(['-d', DISTRO, '-u', USER, '--exec', 'head', '-c', '400000', full], { timeout: 60000, signal });
  if (r.code !== 0) return { ok: false, text: `Could not read ${p}: ${(r.err || r.out).trim().slice(0, 300)}`, summary: 'not found' };
  if (r.out.includes('\u0000')) return { ok: false, text: `${p} is not a text file.`, summary: 'not a text file' };
  return { ok: true, text: clip(r.out), summary: `${r.out.split('\n').length} lines`, sources: [] };
}

function definitions() {
  const d = [...DEFS, require('./edit').DEF];
  return (platform.WIN || platform.LINUX) && require('./preview').browserPath() ? [...d, require('./preview').DEF] : d;
}
function label(name, a) {
  if (name === 'run_command') return `Running: ${String(a.command || '').split('\n')[0].slice(0, 90)}`;
  if (name === 'write_file') return `Writing: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'read_file') return `Reading file: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'edit_file') return `Editing: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'look_at_page') return require('./preview').label(a);
  return null;
}
async function execute(name, args, signal) { return dirs.marked(await runTool(name, args, signal)); }
async function runTool(name, args, signal) {
  if (name === 'run_command') return runCommand(args, signal);
  if (name === 'write_file') return writeFile(args, signal);
  if (name === 'read_file') return readFile(args, signal);
  if (name === 'edit_file') return editFile(args, signal);
  if (name === 'look_at_page') {
    let full; try { full = windowsPathOf(args.file); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
    return require('./preview').lookTool(args, full, signal);
  }
  return null;
}

// Opens the workspace folder in Windows Explorer (through \\wsl.localhost; read and write for the user).
function openFolder() {
  if (platform.LINUX) return platform.openPath(podman.folders().workspace);
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve(false);
    // Not windowsHide: Explorer would honour it and open its window hidden.
    execFile('explorer.exe', [`\\\\wsl.localhost\\${DISTRO}\\home\\${USER}\\Workspace`], () => resolve(true));
  });
}

const defaultLocation = () => path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Oakbloom', 'distro');

// The Windows path of a file in the workspace (through \\wsl.localhost), for opening it with a Windows program.
function windowsPathOf(p) {
  const full = wsPath(p);
  if (platform.LINUX) return podman.hostPathOf(full);         // the same file in the workspace folder
  return `\\\\wsl.localhost\\${DISTRO}${full.replace(/\//g, '\\')}`;
}

async function listNames() {
  const r = await run(['-d', DISTRO, '-u', USER, '--cd', WS, '--exec', 'bash', '-c', '[ ! -d "$1" ] || { cd "$1" && find . -maxdepth 2 -not -path "*/.*" -type f; }', 'list', place()], { timeout: 20000 });
  if (r.code !== 0) return null;
  return r.out.split('\n').map(l => l.trim().replace(/^\.\//, '')).filter(Boolean).sort().slice(0, 200);
}
async function fileExists(p) {
  let full; try { full = wsPath(p); } catch { return null; }
  const r = await run(['-d', DISTRO, '-u', USER, '--exec', 'test', '-e', full], { timeout: 20000 });
  return r.code === 0 ? true : r.code === 1 ? false : null;
}

module.exports = { configure: podman.configure, ensureNode, writeBytes, readBytes, listNames, fileExists, windowsPathOf, windowsState, virtualization, installWsl, wslInstalled, status, create, definitions, label, execute, openFolder, defaultLocation, wsPath, DISTRO, ROOT_SETUP };
