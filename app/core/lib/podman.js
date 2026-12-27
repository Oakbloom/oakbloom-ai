// Oakbloom Core - the Full workspace on Linux (2.75): a sealed Podman container instead of WSL.
// Podman comes with Fedora Workstation and runs without root ("rootless"): the container is the user's own,
// started on demand, and sees only these folders of the computer: the workspace folder (as ~/Workspace, the same
// folder the light workspace uses, so the user finds the files in Files), the projects' folders (~/Projects, 2.195) and the Parts folder (read-only, as /parts).
// Inside it is the same Ubuntu 24.04 as the WSL workspace on Windows, user "oakbloom", no sudo, no capabilities,
// so the model's tools and their texts stay the same on both systems.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const NAME = 'oakbloom-workspace';
const IMAGE = 'localhost/oakbloom-workspace:2';   // bump when CONTAINERFILE changes: create() then builds it anew (and add the old one to OLD and linux/uninstall.sh)
const OLD = ['localhost/oakbloom-workspace:1'];   // until 2.145.1: without libatomic1, which Node.js 26 needs
const BASE = 'docker.io/library/ubuntu:24.04';    // fully qualified: Fedora asks which registry for a short name
const USER = 'oakbloom';
const HOME = '/home/oakbloom';
const WS = `${HOME}/Workspace`;
const PODMAN = process.env.OAK_PODMAN || 'podman';

// The seal, built into the image: the user "oakbloom" (uid 1000, the same number as the person's own account
// inside the container, see run below), no sudo installed at all, git, Python 3 with venv, curl, and uv.
const CONTAINERFILE = `FROM ${BASE}
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \\
      git python3 python3-venv curl ca-certificates xz-utils procps less file unzip zip libatomic1 \\
 && rm -rf /var/lib/apt/lists/* \\
 && (userdel -r ubuntu 2>/dev/null || true) \\
 && useradd -m -u 1000 -s /bin/bash ${USER} \\
 && mkdir -p ${WS} && chown ${USER}:${USER} ${WS}
USER ${USER}
WORKDIR ${WS}
RUN curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh
LABEL org.oakbloom.workspace="1"
`;

function tool(args, { input, timeout = 60000, signal, cap = 64000 } = {}) {
  return new Promise(resolve => {
    let child;
    try { child = spawn(PODMAN, args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: -1, out: '', err: e.message }); }
    let out = '', err = '', done = false, cut = false;
    const keep = (s, d) => { s += d; if (s.length > cap * 4) { cut = true; s = s.slice(0, cap) + '\n…\n' + s.slice(-cap * 2); } return s; };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');   // a letter such as å may lie across two pieces
    child.stdout.on('data', d => { out = keep(out, d); });
    child.stderr.on('data', d => { err = keep(err, d); });
    const finish = code => { if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); resolve({ code, out, err, cut }); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(124); }, timeout);
    const onAbort = () => { child.kill('SIGKILL'); finish(130); };
    child.on('error', e => { err += e.code === 'ENOENT' ? 'Podman is not installed' : e.message; finish(-1); });
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    child.on('close', code => finish(code));
    child.stdin.on('error', () => {});
    if (input != null) child.stdin.end(input); else child.stdin.end();
  });
}

let folders = { workspace: null, projects: null, parts: null };
function configure({ workspace, projects, parts }) { folders = { workspace: workspace || folders.workspace, projects: projects || folders.projects, parts: parts || folders.parts }; }
const haveFolders = () => { for (const d of [folders.workspace, folders.projects]) if (d) fs.mkdirSync(d, { recursive: true }); };

async function installed() { return (await tool(['--version'], { timeout: 20000 })).code === 0; }
async function exists() { return (await tool(['container', 'exists', NAME], { timeout: 20000 })).code === 0; }
async function running() {
  const r = await tool(['container', 'inspect', '-f', '{{.State.Running}}', NAME], { timeout: 20000 });
  return r.code === 0 && r.out.trim() === 'true';
}
// Started on first use after a restart of the computer (Podman containers do not start by themselves).
let starting = null;
function ensureRunning() {
  if (!starting) starting = (async () => {
    if (await running()) return true;
    try { haveFolders(); } catch { /* start says what is wrong */ }   // one that the user deleted: without it the container cannot start
    const r = await tool(['start', NAME], { timeout: 60000 });
    return r.code === 0;
  })().finally(() => { starting = null; });
  return starting;
}

// WSL-style arguments (as workspace.js has them: -d NAME -u USER [--cd DIR] --exec program args...) -> podman exec.
function execArgs(wslArgs, interactive) {
  const a = [...wslArgs];
  let user = USER, cwd = null;
  const argv = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '-d') { i++; continue; }
    if (a[i] === '-u') { user = a[++i]; continue; }
    if (a[i] === '--cd') { cwd = a[++i]; continue; }
    if (a[i] === '--exec') { argv.push(...a.slice(i + 1)); break; }
  }
  return ['exec', ...(interactive ? ['-i'] : []), '-u', user, ...(cwd ? ['-w', cwd] : []), NAME, ...argv];
}
async function run(wslArgs, opts = {}) {
  if (!(await ensureRunning())) return { code: -1, out: '', err: 'The Full workspace could not start (podman start failed).' };
  return tool(execArgs(wslArgs, opts.input != null), opts);
}

// The run options that make the seal: only those folders, no capabilities, no new privileges, the person's own
// account number as "oakbloom" (so files in the workspace folder stay theirs), a limit on processes.
function runArgs() {
  const rootless = typeof process.getuid === 'function' && process.getuid() !== 0;
  const mounts = [`${folders.workspace}:${WS}:z`];
  if (folders.projects) mounts.push(`${folders.projects}:${HOME}/Projects:z`);   // 2.195
  if (folders.parts && fs.existsSync(folders.parts)) mounts.push(`${folders.parts}:/parts:ro,z`);
  return ['run', '-d', '--name', NAME, '--hostname', 'oakbloom', '--label', 'org.oakbloom.workspace=1',
    ...(rootless ? ['--userns=keep-id:uid=1000,gid=1000'] : []), '--user', USER,
    '--cap-drop=all', '--security-opt=no-new-privileges', '--pids-limit=4096', '--stop-signal=SIGKILL',
    ...mounts.flatMap(m => ['-v', m]), IMAGE, 'sleep', 'infinity'];
}

const SEAL_CHECK = `echo "user=$(whoami)"
# Every folder of the computer the container sees, besides its own system: only the workspace, the projects and /parts may be there.
extra=$(awk '$5 !~ /^\\/(proc|sys|dev|run|etc\\/(hosts|hostname|resolv\\.conf))/ && $5 != "/" && $5 != "${WS}" && $5 != "${HOME}/Projects" && $5 != "/parts" && $4 != "/" {print $5}' /proc/self/mountinfo | sort -u | tr '\\n' ' ')
if [ -z "$extra" ]; then echo drives=sealed; else echo "drives=open ($extra)"; fi
echo programs=sealed
if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then echo admin=open; elif [ "$(id -u)" = 0 ]; then echo admin=open; else echo admin=sealed; fi
if grep -q '^CapEff:[[:space:]]*0*$' /proc/self/status; then echo caps=none; else echo caps=some; fi`;

async function status(bash) {
  if (!(await installed())) return { wsl: false, distro: false, runtime: 'podman' };
  if (!(await exists())) return { wsl: true, distro: false, runtime: 'podman' };
  const stale = await isStale();
  const r = await bash(`${SEAL_CHECK}
    echo "python=$(python3 --version 2>&1 | cut -d' ' -f2)"
    echo "node=$(PATH="$HOME/.local/node/bin:$PATH" node --version 2>/dev/null | tr -d v)"
    echo "git=$(git --version 2>/dev/null | cut -d' ' -f3)"
    echo "uv=$(command -v uv >/dev/null 2>&1 && echo yes || (test -x ~/.local/bin/uv && echo yes) || echo no)"
    echo "net=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 https://pypi.org/simple/ 2>/dev/null || echo none)"
    echo "files=$(find ${WS} -type f 2>/dev/null | wc -l)"`, { timeout: 60000 });
  const kv = Object.fromEntries(r.out.split(/\r?\n/).map(l => l.split('=')).filter(a => a.length >= 2).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
  const sealed = kv.user === USER && kv.drives === 'sealed' && kv.admin === 'sealed' && kv.caps === 'none';
  return { wsl: true, distro: true, runtime: 'podman', stale, ok: r.code === 0, sealed, user: kv.user, drives: kv.drives, programs: kv.programs, admin: kv.admin,
    python: kv.python || null, uv: kv.uv === 'yes', node: kv.node || null, git: kv.git || null, internet: /^[23]\d\d$/.test(kv.net || ''), files: Number(kv.files) || 0,
    windowsPath: folders.workspace, error: r.code === 0 ? null : (r.err || r.out).trim().slice(0, 300) };
}

// Builds the image (once, about 150 MB with the Ubuntu base) and starts the sealed container. A container from an
// older image, or one made with other folders, is replaced; the files are in the workspace folder, so none are lost.
async function create(onStatus, { ensureNode }) {
  if (!(await installed())) throw new Error('Podman is not installed. On Fedora it comes with the system; otherwise: sudo dnf install podman');
  haveFolders();
  if ((await tool(['image', 'exists', IMAGE], { timeout: 20000 })).code !== 0) {
    onStatus('Downloading and building the Linux system for the workspace (about 150 MB, once)…');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'oakbloom-ws-'));
    fs.writeFileSync(path.join(dir, 'Containerfile'), CONTAINERFILE);
    const b = await tool(['build', '--pull=missing', '-t', IMAGE, dir], { timeout: 30 * 60000 }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
    if (b.code !== 0) throw new Error(`Could not build the workspace: ${(b.err || b.out).trim().slice(-300)}`);
  }
  if (await exists() && await isStale()) { onStatus('Replacing the old workspace container (your files stay)…'); await tool(['rm', '-f', NAME], { timeout: 60000 }); }
  if (!(await exists())) {
    onStatus('Sealing the workspace (only the workspace folder, no admin rights)…');
    const a = runArgs();
    a.splice(a.indexOf('--label') + 2, 0, '--label', `org.oakbloom.args=${hash(JSON.stringify(a))}`);
    const r = await tool(a, { timeout: 5 * 60000 });
    if (r.code !== 0) throw new Error(`Could not start the workspace: ${(r.err || r.out).trim().slice(-300)}`);
  }
  await tool(['rmi', ...OLD], { timeout: 60000 });      // not forced: an image still in use stays
  await ensureRunning();
  onStatus('Installing Node.js (npm) inside the workspace…');
  await ensureNode();
}
// A container made from an older image or with other folders (the workspace folder was changed in Setup) is stale:
// it is made again, with the files kept, since they live in the workspace folder.
async function isStale() {
  const lbl = await tool(['container', 'inspect', '-f', '{{index .Config.Labels "org.oakbloom.args"}}|{{.ImageName}}', NAME], { timeout: 20000 });
  if (lbl.code !== 0) return false;
  const [args, image] = lbl.out.trim().split('|');
  return args !== hash(JSON.stringify(runArgs())) || image !== IMAGE;
}
const hash = s => require('node:crypto').createHash('sha256').update(s).digest('hex').slice(0, 16);

// The computer's path of a workspace file (for opening it with the person's programs). Links that lead out of the
// workspace folder are refused, since a program in the container could have made them.
function hostPathOf(full) {
  const its = full.startsWith(`${HOME}/Projects/`) ? full.slice(HOME.length + 10).split('/') : null;      // 2.195: [the project's folder, ...]
  const top = its ? path.join(folders.projects, its[0]) : folders.workspace;
  const p = path.join(top, ...(its ? its.slice(1) : full.slice(WS.length + 1).split('/')));
  if (!fs.existsSync(top)) throw new Error('That file is not there any more.');
  const real = fs.existsSync(p) ? fs.realpathSync(p) : p, root = fs.realpathSync(top);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('That file leads outside the workspace.');
  return p;
}

async function remove() { await tool(['rm', '-f', NAME], { timeout: 60000 }); await tool(['rmi', '-f', IMAGE, ...OLD], { timeout: 60000 }); }

module.exports = { NAME, IMAGE, CONTAINERFILE, configure, folders: () => folders, installed, exists, running, ensureRunning, execArgs, run, runArgs, status, create, hostPathOf, remove, tool };
