// Oakbloom Core - the light coding workspace: Python (Pyodide, Python built for WebAssembly) and JavaScript
// (the Node.js Oakbloom already uses), run in a normal Windows folder. No virtual machine, no administrator
// rights, no restart. Each run is a separate Node process started with --permission: it may only read and
// write the workspace folder (and read Pyodide's own files), and cannot start programs or load native code.
'use strict';
const fs = require('node:fs');
const path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawn, execFile } = require('node:child_process');
const textfile = require('./textfile');
const dirs = require('./projectdirs');

// Pyodide from the npm registry, checked against its published sha512 before anything is unpacked.
const PYODIDE = {
  version: '314.0.8', python: '3.14',
  url: 'https://registry.npmjs.org/pyodide/-/pyodide-314.0.8.tgz',
  integrity: 'sha512-74Wq1kXOC+CCEzAfxuRAO701nAcCMLjf8NrwvWpu8S41dVMXwXmLQ05dYB+F4e46AdnGo0oq7YHSVUpHsoarLQ==',
  files: ['package.json', 'pyodide-lock.json', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'pyodide.mjs', 'python_stdlib.zip'],
};
const DEFAULT_TIMEOUT = 60, MAX_TIMEOUT = 600, OUT_CAP = 16000;
// --allow-net exists from Node 25; older Node has no network permission (and then needs no flag).
const NET_FLAG = Number(process.versions.node.split('.')[0]) >= 25 ? ['--allow-net'] : [];

const state = { root: null, folder: null, projects: null, parts: null };   // 2.43: parts = the Oakbloom Parts folder (read-only for programs)
const pyDir = () => path.join(state.root, 'pyodide', PYODIDE.version);
const cacheDir = () => path.join(state.root, 'packages');
const RUNNER = path.join(__dirname, 'light-runner.mjs'), TEXTLANG = path.join(__dirname, 'textlang.cjs'), DRAWN = path.join(__dirname, 'drawn.py');
const PRELOAD = path.join(__dirname, 'light-preload.mjs');

// root: Oakbloom's own folder for Pyodide; folder: the workspace (a normal folder the user can open).
// projects: the folder with the projects' own (2.195).
function configure({ root, folder, projects = null }) {
  state.root = root;
  state.folder = folder ? path.resolve(folder) : folder;   // 2.43: the same folder however its slashes are written
  state.projects = projects ? path.resolve(projects) : null;
}
// 2.43: connectors (ScanRuler, SolidCraft…) save their files in the Parts folder; the model may read them there.
function setParts(dir) { state.parts = dir || null; }
// A full path inside the Parts folder (or /parts/…), for reading only. Throws when it is not one.
// A few files with this name in a folder (3 levels deep), as paths relative to it.
function findByName(root, name) {
  const out = [], want = String(name || '').toLowerCase();
  const walk = (dir, rel, depth) => {
    let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (out.length >= 5) return;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (depth < 3) walk(path.join(dir, e.name), r, depth + 1); }
      else if (e.name.toLowerCase() === want) out.push(r);
    }
  };
  if (want) walk(root, '', 0);
  return out;
}
function partsPath(p) {
  if (!state.parts) throw new Error('no Parts folder');
  let s = String(p || '').trim();
  const fwd = s.replace(/\\/g, '/'), base = state.parts.replace(/\\/g, '/').replace(/\/+$/, '');
  let rel;
  if (/^\/parts(\/|$)/i.test(fwd)) rel = fwd.replace(/^\/parts\/?/i, '');
  else if (fwd.toLowerCase().startsWith(base.toLowerCase() + '/')) rel = fwd.slice(base.length + 1);
  else throw new Error('not in the Parts folder');
  const full = path.resolve(state.parts, rel);
  const real = fs.existsSync(full) ? fs.realpathSync(full) : full, root = fs.realpathSync(state.parts);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('the path must stay inside the Parts folder');
  return full;
}

const pythonInstalled = () => PYODIDE.files.every(f => fs.existsSync(path.join(pyDir(), f)));

function status() {
  if (!state.root || !state.folder) return { kind: 'light', ready: false, python: null, pyodide: PYODIDE.version, folder: null, files: 0 };
  const ready = pythonInstalled() && fs.existsSync(state.folder);
  let files = 0;
  try { files = countFiles(state.folder, 2000); } catch {}
  return { kind: 'light', ready, python: pythonInstalled() ? PYODIDE.python : null, pyodide: PYODIDE.version, folder: state.folder, files, packages: ready ? packageStatus() : null };
}
function countFiles(dir, max, n = 0) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (n >= max) break;
    if (e.isDirectory()) n = countFiles(path.join(dir, e.name), max, n); else n++;
  }
  return n;
}

// 2.129: the packages programs use most, fetched in the background once Python is here (27 files, 40 MB), so a chart or a
// table also works without the internet. Others still come the first time a program imports them. Pyodide looks in this same
// folder first. Each file is checked against the sha256 in Pyodide's own list, which came with the checked download.
const PACKAGES = ['numpy', 'pandas', 'matplotlib', 'pillow', 'scipy', 'sympy', 'beautifulsoup4', 'lxml', 'micropip'];
// 2.203: and what opens and changes the user's own Excel, Word, PowerPoint and PDF files (1.6 MB): not in Pyodide's list, so named here
// with PyPI's own checksums. light-runner.mjs unpacks the ones a program imports (WHEELS there).
const PYPI = 'https://files.pythonhosted.org/packages/';
const OFFICE = [
  ['c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl', '5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2'],
  ['c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl', '7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa'],
  ['d0/00/1e03a4989fa5795da308cd774f05b704ace555a70f9bf9d3be057b680bcf/python_docx-1.2.0-py3-none-any.whl', '3fd478f3250fbbbfd3b94fe1e985955737c145627498896a8a6bf81f4baf66c7'],
  ['d9/4f/00be2196329ebbff56ce564aa94efb0fbc828d00de250b1980de1a34ab49/python_pptx-1.0.2-py3-none-any.whl', '160838e0b8565a8b1f67947675886e9fea18aa5e795db7ae531606d68e785cba'],
  ['ec/ae/fff452ce6310e87e8b94ea9b941123320b0b1567367466afab7c9ef8d60c/xlsxwriter-3.3.7-py3-none-any.whl', '84de3a3305e003b4d5a8dfaa48af9b62dc0f3c8a216bda967d032e9e6ec738ae'],
  ['22/9e/d1dfa9f3fe72390050fff365c34137aab93f9d46771046fdd33ba0281ada/pypdf-7.4.2-py3-none-any.whl', '50c057d2928b337757944aff50d9da4f72666381f9f94f3684f490f1380bd3f7'],
].map(([at, sha256]) => ({ file: at.split('/').pop(), sha256, url: PYPI + at }));
const PACKAGES_URL = () => process.env.OAK_PY_PACKAGES || `https://cdn.jsdelivr.net/pyodide/v${PYODIDE.version}/full/`;
let packageFiles = null, fetching = null;
function wantedPackages() {
  if (packageFiles) return packageFiles;
  const all = JSON.parse(fs.readFileSync(path.join(pyDir(), 'pyodide-lock.json'), 'utf8')).packages, files = new Map();
  const add = n => { const p = all[n.toLowerCase()]; if (!p || files.has(p.file_name)) return; files.set(p.file_name, p.sha256); p.depends.forEach(add); };
  PACKAGES.forEach(add);
  return (packageFiles = [...files].map(([file, sha256]) => ({ file, sha256 })).concat(OFFICE));
}
const missingPackages = () => wantedPackages().filter(p => !fs.existsSync(path.join(cacheDir(), p.file)));
function packageStatus() {
  try { const of = wantedPackages().length; return { have: of - missingPackages().length, of, busy: !!fetching }; } catch { return null; }
}
async function fetchPackage(p) {
  const r = await fetch(p.url || PACKAGES_URL() + p.file, { signal: AbortSignal.timeout(10 * 60000) });
  if (!r.ok) throw new Error(`${p.file}: HTTP ${r.status}`);
  const body = Buffer.from(await r.arrayBuffer());
  if (crypto.createHash('sha256').update(body).digest('hex') !== p.sha256) throw new Error(`${p.file} did not match its checksum`);
  const to = path.join(cacheDir(), p.file), part = `${to}.${process.pid}-${++parts}.part`;
  fs.writeFileSync(part, body); fs.renameSync(part, to);
}
let parts = 0, office = null;
// The small ones for Office files, at once, also while the big ones are still on their way.
function fetchOffice() {
  if (!office) office = (async () => { fs.mkdirSync(cacheDir(), { recursive: true }); for (const p of missingPackages().filter(x => x.url)) await fetchPackage(p); })().finally(() => { office = null; });
  return office;
}
function fetchPackages() {
  if (!fetching) fetching = (async () => {
    fs.mkdirSync(cacheDir(), { recursive: true });
    const want = missingPackages().sort((a, b) => !a.url - !b.url); let n = 0;
    for (const p of want) { if (fs.existsSync(path.join(cacheDir(), p.file))) continue; await fetchPackage(p); n++; }
    return n;
  })().finally(() => { fetching = null; });
  return fetching;
}

// Downloads Pyodide (about 6.5 MB), checks it and unpacks the files Oakbloom needs.
async function setup(onStatus = () => {}) {
  fs.mkdirSync(state.folder, { recursive: true });
  fs.mkdirSync(cacheDir(), { recursive: true });
  if (!pythonInstalled()) {
    onStatus('Downloading Python for the workspace (about 6.5 MB, once)…');
    const r = await fetch(PYODIDE.url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60000) });
    if (!r.ok) throw new Error(`Could not download Python (HTTP ${r.status}).`);
    const tgz = Buffer.from(await r.arrayBuffer());
    const sum = 'sha512-' + crypto.createHash('sha512').update(tgz).digest('base64');
    if (sum !== PYODIDE.integrity) throw new Error('The Python download did not match its published checksum, so it was not used.');
    onStatus('Unpacking Python…');
    const tar = zlib.gunzipSync(tgz);
    const want = new Set(PYODIDE.files.map(f => `package/${f}`));
    const tmp = pyDir() + '.part';
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    let found = 0;
    for (let off = 0; off + 512 <= tar.length;) {
      const h = tar.subarray(off, off + 512);
      if (h.every(b => b === 0)) break;
      const name = (h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '') ? h.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '') + '/' : '') + h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
      const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
      const type = String.fromCharCode(h[156] || 48);
      off += 512;
      if ((type === '0' || type === '\0') && want.has(name)) { fs.writeFileSync(path.join(tmp, path.basename(name)), tar.subarray(off, off + size)); found++; }
      off += Math.ceil(size / 512) * 512;
    }
    if (found !== want.size) throw new Error('The Python download was incomplete.');
    fs.rmSync(pyDir(), { recursive: true, force: true });
    fs.renameSync(tmp, pyDir());
  }
  onStatus('Checking that Python runs…');
  const t = await runPython({ code: 'import sys\nprint(sys.version.split()[0])' });
  if (!t.ok) throw new Error(`Python did not start: …${String(t.output || t.text).trim().slice(-350)}`);        // the end says what is wrong, the start quotes the code
  const readme = path.join(state.folder, 'README.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, 'This is the Oakbloom workspace. Files the AI writes and runs are kept here.\r\nThe programs it runs can only see this folder.\r\n');
  return status();
}

// ---------- paths inside the workspace ----------
// The folder of this answer: the project's (2.195), else Workspace.
const folder = () => { const f = dirs.here(); return f && state.projects ? path.join(state.projects, f) : state.folder; };
function wsPath(p) {
  // 2.195: a name from the chat's list of files says which project's folder it is in (never what a model writes: it has one folder).
  const its = state.projects && dirs.split(p), at = dirs.here();
  if (its && (!at || at === its.folder)) p = its.rel;
  const root = its && !at ? path.join(state.projects, its.folder) : folder();
  let rel = String(p || '').trim().replace(/\\/g, '/');
  rel = rel.replace(/^~\/Workspace\/?/i, '').replace(/^\/?workspace\/?/i, '').replace(/^\.\//, '');
  rel = dirs.ownPath(rel, root);
  if (!rel || rel.endsWith('/')) throw new Error('give a file name, for example "hello.py"');
  if (/^[a-z]:/i.test(rel) || rel.startsWith('/')) throw new Error('use a path inside the workspace, for example "data/report.csv"');
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('the path must stay inside the workspace');
  // A link inside the workspace must not lead out of it.
  if (its && !fs.existsSync(root)) throw new Error('That file is not there any more.');
  let dir = path.dirname(full);
  while (!fs.existsSync(dir) && dir.length > root.length) dir = path.dirname(dir);
  const real = fs.realpathSync(dir), base = fs.realpathSync(root);
  const outside = p => p !== base && !p.startsWith(base + path.sep);
  if (outside(real)) throw new Error('the path must stay inside the workspace');
  // 2.180.1: the file itself may be a link too, also one to a file that does not exist yet.
  let link = false; try { link = fs.lstatSync(full).isSymbolicLink(); } catch { /* a new file */ }
  if (link) { let to = null; try { to = fs.realpathSync(full); } catch { /* leads nowhere */ } if (!to || outside(to)) throw new Error('the path must stay inside the workspace'); }
  return full;
}
const relOf = full => path.relative(folder(), full).split(path.sep).join('/');
function clip(s) { return s.length > OUT_CAP ? `${s.slice(0, OUT_CAP / 4)}\n…(${s.length - OUT_CAP} characters cut)…\n${s.slice(-OUT_CAP * 3 / 4)}` : s; }

// 2.204: a program that opens "Documents/Oakbloom/Workspace/x.xlsx" from inside that folder: the name it needs (seen: it then made those folders).
const deeper = out => { const m = /no such file or directory(?:: |, \w+ )['"]([^'"\n]+)['"]/i.exec(out) || /access to this API[\s\S]*?resource: '([^'\n]+)'/i.exec(out), n = m && dirs.ownPath(m[1], folder()); if (!n) return ''; if (n !== m[1]) return n;
  const near = findByName(folder(), path.basename(m[1])).filter(x => x !== m[1]); return near.length === 1 ? near[0] : ''; };   // "/attached/sales.csv" (seen)

// ---------- running ----------
function runNode(args, { input, timeout, signal }) {
  return new Promise(resolve => {
    const env = { SystemRoot: process.env.SystemRoot || '', PATH: '', TEMP: cacheDir(), TMP: cacheDir(), NODE_OPTIONS: '' };
    const child = spawn(process.execPath, args, { cwd: folder(), env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', done = false;
    const add = d => { out += d; if (out.length > OUT_CAP * 6) out = out.slice(0, OUT_CAP) + '\n…\n' + out.slice(-OUT_CAP * 2); };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');   // a letter such as å may lie across two pieces
    child.stdout.on('data', add); child.stderr.on('data', add);
    const finish = code => { if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); resolve({ code, out }); };
    const timer = setTimeout(() => { child.kill(); finish(124); }, timeout);
    const onAbort = () => { child.kill(); finish(130); };
    child.on('error', e => { out += e.message; finish(-1); });
    if (signal) { if (signal.aborted) return onAbort(); signal.addEventListener('abort', onAbort, { once: true }); }
    child.on('close', code => finish(code));
    child.stdin.on('error', () => {});
    child.stdin.end(input == null ? '' : input);
  });
}
const sandbox = (...readOnly) => ['--permission', ...readOnly.map(p => `--allow-fs-read=${p}`), `--allow-fs-read=${folder()}`, `--allow-fs-write=${folder()}`, ...NET_FLAG];

// 2.72: what this workspace can never do (a terminal: git, npm, pip, programs). The Full workspace can, so the model
// says so and the chat shows a card that sets it up. Costs nothing until it happens.
const NEEDS_FULL = '[Oakbloom: this workspace has no terminal: no shell commands, git, npm, pip or subprocess. This job needs the Full workspace ' +
  '(a sealed Linux computer with a terminal). Tell the user in one sentence that it needs the Full workspace and that the button in the chat sets it up; do not try to work around it.]';
const DEAD_END = /subprocess|os\.system|emscripten does not support processes|does not allow node:child_process/;
// Shell commands sent as Python code (run_python with code "git clone …").
const SHELL_LINE = /^\s*!?\s*(git|npm|npx|pnpm|yarn|pip3?|apt(-get)?|sudo|cargo|make|gcc|bash|sh)\s+\S/;
const needsFull = what => ({ ok: false, needsFull: true, text: `Error: ${what}\n${NEEDS_FULL}`, summary: 'needs the Full workspace', sources: [] });

// 2.209: a program that starts pip itself, or "pip install x" sent as code: the package can be had here (seen: a QR code in 160 s, with a card
// for the Full workspace that it did not need).
const PIP = /\bpip3?\b["'\s,]+install\b["'\s,]+((?:-[\w-]+["'\s,]+)*)([A-Za-z][\w.-]*)/;
const pipHint = code => { const m = PIP.exec(String(code || '')); return m && !/-r\b/.test(m[1]) ? `\n[Oakbloom: there is no pip, but the package can be had: import micropip; await micropip.install("${m[2]}") inside the script, before it is imported.]` : ''; };
function result(r, started, t, partsOn, program = '') {
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  // Node's notes about its own experimental flags are not the program's output.
  const out = clip(r.out.replace(/^\[(Loading|Loaded)[^\]]*\]\n/gm, '').replace(/^\(node:\d+\) ExperimentalWarning:.*\n(\(Use `node --trace-warnings.*\n)?/gm, '')).trimEnd();
  const code = r.code === 124 ? 'timed out' : r.code;
  // 2.43: a write to /parts fails with an unclear "Bad file descriptor": say what it means.
  const ro = partsOn && /Errno (8|13|30)\b|Bad file descriptor|Read-only file system/.test(out)
    ? '\n[Oakbloom: the Parts folder (/parts) is read-only here. Write files in the workspace instead.]' : '';
  // 2.49: the usual dead ends get their way out when they happen, instead of rules in every chat.
  const hint = r.code === 0 ? '' : /No module named '?(pygame|tkinter|_tkinter|turtle)/.test(out)
    ? '\n[Oakbloom: programs with their own window cannot run here. Make one self-contained HTML file with JavaScript instead: it is shown in the chat and can be played there.]'
    : /pure Python 3 wheel/.test(out) ? '\n' + NEEDS_FULL
    : /^Could not download the packages this program imports/m.test(out) ? '' : /No module named|ModuleNotFoundError/.test(out) ? '\n[Oakbloom: there is no pip. Install a pure-Python package inside the script: import micropip; await micropip.install("name")]'
    : deeper(out) ? `\n[Oakbloom: the program is in the workspace already. The file's name there: ${deeper(out)}]`
    : DEAD_END.test(out) ? pipHint(program) || '\n' + NEEDS_FULL : '';
  return {
    ok: r.code === 0, needsFull: hint.includes(NEEDS_FULL) || undefined, text: `Exit code: ${code} (${secs} s)\n` + (out ? `Output:\n${out}` : '(no output)') + ro + hint,
    summary: r.code === 0 ? `done in ${secs} s` : r.code === 124 ? `stopped after ${t} s` : r.code === 130 ? 'stopped' : `exit code ${r.code}`,
    output: out.slice(-6000), sources: [],
  };
}

// Files a program makes (a chart saved by matplotlib, a PDF) are shown in the chat: note which ones
// appeared or changed during a run.
const newfiles = require('./newfiles');
function snapshot() {
  const seen = new Map();
  const walk = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (seen.size > 800 || d.name.startsWith('.')) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory() && depth < 3 && !newfiles.SKIP_DIRS.includes(d.name)) walk(full, depth + 1);
      else if (d.isFile() && newfiles.isMade(d.name)) { try { seen.set(relOf(full), fs.statSync(full).mtimeMs); } catch {} }
    }
  };
  if (folder()) walk(folder(), 0);
  return seen;
}
function madeFiles(before) {
  const after = snapshot(), out = [];
  for (const [rel, t] of after) if (before.get(rel) !== t) out.push(rel);
  return newfiles.pick(out);
}

// 2.209: a program that saves under a name another chat has used (seen: its loan-amortization.xlsx written over without a word). A copy is
// kept while the program runs; what it wrote then gets the next free name, and the other chat's file is put back as it was.
// others(rel): is it a file this chat has nothing to do with. Files that the program names always, others up to 64 MB together.
const OWN_COPY = 1024 ** 3, REST = 64 * 1024 ** 2;
function keepOthers(before, others, program) {
  if (typeof others !== 'function') return null;
  const named = f => program.includes(path.basename(f)), kept = new Map(); let dir = null, room = REST;
  for (const rel of [...before.keys()].filter(others).sort((a, b) => named(b) - named(a))) try {
    const full = path.join(folder(), rel), size = fs.statSync(full).size; if (named(rel) ? size > OWN_COPY : size > room) continue; if (!named(rel)) room -= size;
    dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'oakbloom-kept-')); const copy = path.join(dir, String(kept.size)); fs.copyFileSync(full, copy, fs.constants.COPYFILE_FICLONE); kept.set(rel, copy);
  } catch (e) { console.log(`[workspace] no copy of a file: ${e.message}`); }
  return dir && { dir, kept };
}
function putBack(k, before, others) {
  if (!k) return ''; const said = [];
  try {
    for (const [rel, copy] of k.kept) {
      const full = path.join(folder(), rel); let now; try { now = fs.statSync(full); } catch { continue; }      // taken away: that was no slip of a name
      if (now.mtimeMs === before.get(rel) || (now.size === fs.statSync(copy).size && fs.readFileSync(full).equals(fs.readFileSync(copy)))) continue;
      const x = path.parse(rel); let to = null; for (let n = 2; n < 100 && !to; n++) { const t = path.join(x.dir, `${x.name}-${n}${x.ext}`).replace(/\\/g, '/'); if (!fs.existsSync(path.join(folder(), t)) || !others(t)) to = t; }
      if (!to) continue;
      try { fs.renameSync(full, path.join(folder(), to)); fs.copyFileSync(copy, full); before.set(rel, fs.statSync(full).mtimeMs); said.push(`${rel} is a file from another chat and was left as it was; what this program saved is in ${to}`); }
      catch (e) { console.log(`[workspace] ${rel} not put back: ${e.message}`); }
    }
  } finally { fs.rmSync(k.dir, { recursive: true, force: true }); }
  return said.length ? `\nNote: ${said.join('. ')}. Use the new name from here on, and tell the user that name.` : '';
}

async function runPython({ file, code, timeout_seconds, others } = {}, signal) {
  if (!pythonInstalled()) return { ok: false, text: 'Python is not set up yet. Ask the user to open Setup and set up the coding workspace.', summary: 'not set up' };
  const t = Math.min(MAX_TIMEOUT, Math.max(1, parseInt(timeout_seconds, 10) || DEFAULT_TIMEOUT));
  let target = '-', input = null;
  if (file) {
    let full; try { full = wsPath(file); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
    if (!fs.existsSync(full)) return { ok: false, text: `Error: ${file} does not exist. Write it with write_file first.`, summary: 'no such file' };
    target = relOf(full);
  } else if (code) input = String(code);
  else return { ok: false, text: 'Error: give "file" (a .py file in the workspace) or "code".', summary: 'nothing to run' };
  if (input != null && /^\s*!?\s*pip3?\s+install\b/.test(input) && !/\n\s*!?\s*(?!pip)\S/.test(input.trim()) && pipHint(input)) return { ok: false, text: 'Error: that is a shell command, not Python.' + pipHint(input), summary: 'no pip here', sources: [] };
  if (input != null && SHELL_LINE.test(input)) return needsFull('that is a shell command, not Python.');
  fs.mkdirSync(cacheDir(), { recursive: true });
  // 2.203: a program that wants an Office package which is not here yet waits for it (the model otherwise fetched it by hand, each time).
  let program = input; if (program == null) try { program = fs.readFileSync(path.resolve(folder(), target), 'utf8'); } catch { program = ''; }
  if (/^\s*(?:from|import)\s[^#\n]*\b(openpyxl|docx|pptx|xlsxwriter|pypdf|pandas)\b/m.test(program) && missingPackages().some(p => p.url)) {
    let late; await Promise.race([fetchOffice().catch(e => console.log(`[workspace] Office packages: ${e.message}`)), new Promise(ok => { late = setTimeout(ok, 60000); if (signal) signal.addEventListener('abort', ok, { once: true }); })]); clearTimeout(late);
  }
  const started = Date.now();
  const before = snapshot(), kept = keepOthers(before, others, program);
  // 2.43: the Parts folder is mounted read-only at /parts (Node lets the runner read it, never write it).
  const parts = state.parts && fs.existsSync(state.parts) ? [`--allow-fs-read=${state.parts}`] : [];
  const r = await runNode([...sandbox(pyDir(), RUNNER, TEXTLANG, DRAWN), ...parts, `--allow-fs-write=${cacheDir()}`, `--allow-fs-read=${cacheDir()}`, RUNNER, pyDir(), folder(), cacheDir(), target, ...(parts.length ? [state.parts] : [])],
    { input, timeout: (t + 15) * 1000, signal });     // + time for Python to start and load packages
  const back = putBack(kept, before, others), done = result(r, started, t, parts.length > 0, program);
  return { ...done, text: done.text + back, files: madeFiles(before) };
}

async function runJavascript({ file, timeout_seconds, others } = {}, signal) {
  const t = Math.min(MAX_TIMEOUT, Math.max(1, parseInt(timeout_seconds, 10) || DEFAULT_TIMEOUT));
  let full; try { full = wsPath(file); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  if (!fs.existsSync(full)) return { ok: false, text: `Error: ${file} does not exist. Write it with write_file first.`, summary: 'no such file' };
  const started = Date.now();
  let program = ''; try { program = fs.readFileSync(full, 'utf8'); } catch { /* it says so itself */ }
  const before = snapshot(), kept = keepOthers(before, others, program);
  const r = await runNode([...sandbox(PRELOAD), '--import', require('node:url').pathToFileURL(PRELOAD).href, full], { timeout: t * 1000, signal });
  const back = putBack(kept, before, others), done = result(r, started, t);
  return { ...done, text: done.text + back, files: madeFiles(before) };
}

function writeFile({ path: p, content }) {
  let full; try { full = wsPath(p); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  const text = String(content == null ? '' : content);
  if (text.length > 2_000_000) return { ok: false, text: 'Error: the file is too large (max 2 MB).', summary: 'too large' };
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  const lines = text ? text.split('\n').length : 0;
  // 2.49: said when it applies, instead of in every chat's instructions.
  const shown = /\.(html?|svg)$/i.test(full) ? ' It is shown in the chat.' + (preview.browserPath() ? ' Check it with look_at_page before you answer.' : '') : '';
  return { ok: true, text: `Wrote ${relOf(full)} (${lines} lines, ${text.length} characters).${shown}`, summary: `${lines} lines`, file: relOf(full), sources: [] };
}
// 2.22: binary files the Core makes for the model (Word and Excel documents).
function writeBytes(p, buf) {
  fs.mkdirSync(folder(), { recursive: true });
  const full = wsPath(p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
  return relOf(full);
}
// The bytes of a picture for a document (office.js).
function readBytes(p) {
  const full = wsPath(p); if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error(`there is no picture ${p} in the workspace`);
  return fs.readFileSync(full);
}
function readFile({ path: p }) {
  let full; try { full = wsPath(p); } catch (e) {
    try { full = partsPath(p); } catch { return { ok: false, text: `Error: ${e.message} (or give the full path of a file in the Parts folder, ${state.parts || 'Documents\\Oakbloom\\Parts'})`, summary: e.message }; }
  }
  // 2.44: a short path that is not in the workspace may be one a connector saved in the Parts folder (seen: scanruler-work/bores.json).
  if ((!fs.existsSync(full) || !fs.statSync(full).isFile()) && state.parts && !path.isAbsolute(String(p)) && !/^\/parts(\/|$)/i.test(String(p))) {
    try { const alt = partsPath('/parts/' + String(p).replace(/\\/g, '/').replace(/^\.\//, '')); if (fs.existsSync(alt) && fs.statSync(alt).isFile()) full = alt; } catch {}
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    const near = state.parts ? findByName(state.parts, path.basename(String(p))) : [];
    return { ok: false, text: `Could not read ${p}: no such file in the workspace or the Parts folder.` +
      (near.length ? ` Files with that name in the Parts folder: ${near.map(n => '/parts/' + n).join(', ')}` : ''), summary: 'not found' };
  }
  const buf = fs.readFileSync(full).subarray(0, 400000), { text, encoding } = textfile.decode(buf);
  if (buf.includes(0) && !encoding.startsWith('utf16')) return { ok: false, text: `${p} is not a text file.${/\.(png|jpe?g|webp|gif)$/i.test(p) ? ' look_at_page shows it.' : ''}`, summary: 'not a text file' };
  return { ok: true, text: clip(text), summary: `${text.split('\n').length} lines`, sources: [] };
}
function editFile({ path: p, old_text, new_text }) {
  let full; try { full = wsPath(p); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
  if (!fs.existsSync(full)) return { ok: false, text: `Error: ${p} does not exist. Create it with write_file.`, summary: 'no such file' };
  const was = textfile.decode(fs.readFileSync(full));
  const r = edit.apply(was.text, old_text, new_text, relOf(full));
  if (r.error) return { ok: false, text: `Error: ${r.error}`, summary: 'not changed' };
  fs.writeFileSync(full, textfile.encode(r.text, was.encoding));
  return { ok: true, text: `Changed ${relOf(full)} at line ${r.line} (${r.removed} line${r.removed === 1 ? '' : 's'} replaced by ${r.added}).`, summary: edit.summary(r), file: relOf(full), sources: [] };
}
function listFiles() {
  const rows = [];
  const walk = (dir, depth) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (rows.length >= 300) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { rows.push(`${relOf(full)}/`); if (depth < 4) walk(full, depth + 1); }
      else rows.push(`${relOf(full)} (${fs.statSync(full).size} bytes)`);
    }
  };
  try { walk(folder(), 0); } catch (e) { return { ok: false, text: `Could not list the workspace: ${e.message}`, summary: 'failed' }; }
  return { ok: true, text: rows.length ? rows.join('\n') + (rows.length >= 300 ? '\n…' : '') : '(the workspace is empty)', summary: `${rows.length} entries`, sources: [] };
}

const preview = require('./preview');
const edit = require('./edit');
const DEFS = [
  { type: 'function', function: { name: 'run_python', description: 'Run Python 3.14 (Pyodide) in the workspace folder: "file" (a .py file you wrote) or a short "code". ' +
    'numpy, pandas, matplotlib (save charts with savefig), scipy and pillow load on import; other pure-Python packages: `import micropip; await micropip.install("name")`. ' +
    'No terminal, pip, subprocess or input(). The Oakbloom Parts folder is at /parts, read-only.',
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'e.g. "primes.py"' }, code: { type: 'string', description: 'Code to run directly (short checks)' }, timeout_seconds: { type: 'integer', description: `Default ${DEFAULT_TIMEOUT}, max ${MAX_TIMEOUT}` } } } } },
  { type: 'function', function: { name: 'run_javascript', description: 'Run a JavaScript file from the workspace with Node.js. It can read and write workspace files and use fetch, not start programs or install npm packages.',
    parameters: { type: 'object', properties: { file: { type: 'string', description: 'e.g. "app.js" or "tool.mjs"' }, timeout_seconds: { type: 'integer' } }, required: ['file'] } } },
  { type: 'function', function: { name: 'write_file', description: 'Create or replace a text file in the workspace (folders are created as needed).',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'e.g. "report/summary.md"' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'read_file', description: 'Read a text file from the workspace, or (read-only) a file in the Oakbloom Parts folder by its full path.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'list_files', description: 'List the files and folders in the workspace.', parameters: { type: 'object', properties: {} } } },
];
function definitions() { const d = [...DEFS.slice(0, 3), edit.DEF, ...DEFS.slice(3)]; return preview.browserPath() ? [...d, preview.DEF] : d; }
function label(name, a) {
  if (name === 'run_python') return a.file ? `Running: ${String(a.file).slice(0, 90)}` : `Running Python: ${String(a.code || '').split('\n')[0].slice(0, 80)}`;
  if (name === 'run_javascript') return `Running: ${String(a.file || '').slice(0, 90)}`;
  if (name === 'write_file') return `Writing: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'edit_file') return `Editing: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'read_file') return `Reading file: ${String(a.path || '').slice(0, 90)}`;
  if (name === 'list_files') return 'Looking at the workspace files';
  if (name === 'look_at_page') return require('./preview').label(a);
  return null;
}
async function execute(name, args, signal) { return dirs.marked(await run(name, args, signal)); }
async function run(name, args, signal) {
  try { if (folder()) fs.mkdirSync(folder(), { recursive: true }); } catch {}   // the user may have deleted the folder; without it every path fails
  if (name === 'run_command') return needsFull('there is no run_command here.');
  if (name === 'run_python') return runPython(args, signal);
  if (name === 'run_javascript') return runJavascript(args, signal);
  if (name === 'write_file') return writeFile(args);
  if (name === 'edit_file') return editFile(args);
  if (name === 'read_file') return readFile(args);
  if (name === 'list_files') return listFiles();
  if (name === 'look_at_page') {
    let full; try { full = wsPath(args.file); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message }; }
    if (!fs.existsSync(full)) return { ok: false, text: `Error: ${args.file} does not exist.`, summary: 'no such file' };
    return preview.lookTool(args, full, signal);
  }
  return null;
}
function openFolder() {
  if (process.platform === 'linux') return require('./platform').openPath(folder());   // 2.75: GNOME Files
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('explorer.exe', [folder()], () => resolve(true));   // not windowsHide: Explorer would open hidden
  });
}

// File names in the workspace (top level and one folder down), for the model's instructions.
function listNames() {
  const out = [];
  try {
    for (const e of fs.readdirSync(folder(), { withFileTypes: true })) {
      if (e.name === 'README.txt') continue;
      if (e.isDirectory()) { for (const f of fs.readdirSync(path.join(folder(), e.name)).slice(0, 20)) out.push(`${e.name}/${f}`); }
      else out.push(e.name);
    }
  } catch { return null; }
  return out.sort();
}
function fileExists(p) { try { return fs.existsSync(wsPath(p)); } catch { return null; } }

module.exports = { fetchPackages, packageStatus, setParts, partsPath, writeBytes, readBytes, listNames, fileExists, configure, status, setup, definitions, label, execute, openFolder, runPython, runJavascript, wsPath, PYODIDE, state };
