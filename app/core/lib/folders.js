// Oakbloom Core - the user's own folders (2.25), a first, local step towards Claude's connectors: the user picks
// folders in Setup (e.g. Documents\Projects); the model can list, search and read the files in them, and never
// change or delete anything there. Paths are checked after resolving links, so nothing outside a picked folder
// can be reached; files that usually hold secrets are skipped.
'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { pathKey, WIN } = require('./platform');
const textfile = require('./textfile');

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|cfg|conf|log|py|js|mjs|cjs|ts|tsx|jsx|html?|css|scss|sql|ps1|psm1|sh|bat|cmd|c|h|cpp|hpp|cs|java|kt|go|rs|php|rb|swift|lua|r|m|vb|srt|vtt|tex|rtf|svg)$/i;
const DOC_EXT = /\.(pdf|docx|docm|xlsx|xlsm|pptx|pptm)$/i;
// Never read: keys, certificates, password stores, environment files, browser/profile data.
const SECRET = /(^|[\\/])(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|pfx|p12|kdbx|keychain|ovpn|ppk|crt|cer|jks)|credentials(\.json)?|secrets?\.(json|ya?ml|txt)|\.npmrc|\.pypirc|\.netrc|\.git-credentials|wallet\.dat|Login Data|Cookies)$/i;
const SKIP_DIR = /^(\.git|\.svn|\.hg|node_modules|__pycache__|\.venv|venv|\.cache|\$RECYCLE\.BIN|System Volume Information|AppData)$/i;
const READ_CHARS = 24000, MAX_FILE = 40 * 1024 * 1024, SEARCH_FILES = 4000, SEARCH_BYTES = 2 * 1024 * 1024, SEARCH_MS = 20000;

// 2.180.1: is p the folder itself or in it? (On Linux Notes and notes are two folders.)
const isIn = (p, dir) => { const a = pathKey(p), b = pathKey(dir).replace(/[\\/]+$/, ''); return a === b || a.startsWith(b + path.sep); };

let docs = null;   // lib/docs, for PDF and Office text
function configure(d) { docs = d; }

// Folders that are too broad or belong to Windows/programs: refused when adding.
function refuseReason(p) {
  const r = path.resolve(p);
  const low = r.toLowerCase().replace(/[\\/]+$/, '');
  if (path.parse(r).root.toLowerCase().replace(/[\\/]+$/, '') === low) return 'a whole drive is too much; pick a folder inside it';
  const home = os.homedir().toLowerCase();
  if (low === home) return 'your whole user folder is too much; pick a folder inside it, such as ' + path.join('Documents', 'Projects');
  const bad = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData, process.env.APPDATA, process.env.LOCALAPPDATA, '/etc', '/usr', '/bin', '/proc', '/sys', '/dev', '/boot']
    .filter(Boolean).map(x => x.toLowerCase());
  if (bad.some(b => low === b || low.startsWith(b + path.sep))) return WIN ? 'that is a Windows or program folder' : 'that folder belongs to the system';
  if (low.includes(`${path.sep}.ssh`)) return 'that folder holds keys';
  return null;
}

function make(getFolders) {
  const folders = () => (getFolders() || []).filter(f => f && f.path && fs.existsSync(f.path));

  // "Projects/site/index.html" -> the real path, checked to be inside the picked folder (links resolved).
  async function resolve(p) {
    const list = folders();
    if (!list.length) throw new Error('no folders are connected');
    const clean = String(p || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    let f = list.find(x => clean === x.name || clean.startsWith(x.name + '/'));
    let rest = f ? clean.slice(f.name.length).replace(/^\/+/, '') : null;
    if (!f) {   // a full Windows path inside a picked folder also works
      const abs = path.resolve(String(p || ''));
      f = list.find(x => isIn(abs, x.path));
      if (f) rest = path.relative(f.path, abs);
    }
    if (!f) throw new Error(`"${p}" is not in a connected folder. Paths start with a folder name: ${list.map(x => x.name).join(', ')}`);
    if (String(rest || '').split('/').includes('..')) throw new Error(`${p} leads outside the folder`);
    const base = await fsp.realpath(f.path);
    const full = path.resolve(base, ...String(rest || '').split('/').filter(Boolean));
    let real;
    try { real = await fsp.realpath(full); } catch { throw new Error(`${p} does not exist`); }
    if (!isIn(real, base)) throw new Error(`${p} leads outside the folder`);
    return { folder: f, base, full: real, rel: path.relative(base, real).split(path.sep).join('/'), shown: [f.name, ...path.relative(base, real).split(path.sep).filter(Boolean)].join('/') };
  }

  async function listFolder({ path: p } = {}) {
    if (!p) {
      const list = folders();
      return { ok: true, text: list.length ? `Connected folders (read only):\n${list.map(f => `${f.name}/  (${f.path})`).join('\n')}` : 'No folders are connected.', summary: `${list.length} folders`, sources: [] };
    }
    const r = await resolve(p);
    const st = await fsp.stat(r.full);
    if (!st.isDirectory()) return { ok: false, text: `${r.shown} is a file; read it with read_local_file.`, summary: 'a file', sources: [] };
    let ents = (await fsp.readdir(r.full, { withFileTypes: true })).filter(e => !SKIP_DIR.test(e.name) && !SECRET.test(e.name) && !e.name.startsWith('~$'));
    // Links that lead out of the folder are not shown (and cannot be read).
    const inside = async e => { if (!e.isSymbolicLink()) return true; try { const t = await fsp.realpath(path.join(r.full, e.name)); return isIn(t, r.base); } catch { return false; } };
    ents = (await Promise.all(ents.map(async e => ((await inside(e)) ? e : null)))).filter(Boolean);
    ents.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    const rows = [];
    for (const e of ents.slice(0, 300)) {
      if (e.isDirectory()) { rows.push(`${e.name}/`); continue; }
      let size = '', when = '';
      try { const s = await fsp.stat(path.join(r.full, e.name)); size = s.size < 1024 ? `${s.size} B` : s.size < 1048576 ? `${Math.round(s.size / 1024)} KB` : `${(s.size / 1048576).toFixed(1)} MB`; when = s.mtime.toISOString().slice(0, 10); } catch {}
      rows.push(`${e.name}  (${size}, ${when})`);
    }
    return { ok: true, text: `${r.shown}/ (${ents.length} entries${ents.length > 300 ? ', first 300 shown' : ''}):\n${rows.join('\n') || '(empty)'}`, summary: ents.length === 1 ? '1 entry' : `${ents.length} entries`, sources: [] };
  }

  async function readLocal({ path: p, from } = {}) {
    const r = await resolve(p);
    if (SECRET.test(r.full)) return { ok: false, text: `${r.shown} looks like a file with passwords or keys, so Oakbloom does not read it.`, summary: 'skipped (may hold secrets)', sources: [] };
    const st = await fsp.stat(r.full);
    if (st.isDirectory()) return listFolder({ path: p });
    if (st.size > MAX_FILE) return { ok: false, text: `${r.shown} is too large to read (${Math.round(st.size / 1048576)} MB).`, summary: 'too large', sources: [] };
    let text;
    const name = path.basename(r.full);
    if (DOC_EXT.test(name)) {
      if (!docs) return { ok: false, text: 'Documents cannot be read here.', summary: 'not available', sources: [] };
      try { text = (await docs.extract(name, await fsp.readFile(r.full), { full: true })).text; }
      catch (e) { return { ok: false, text: `Could not read ${r.shown}: ${e.message}`, summary: 'could not read', sources: [] }; }
    } else {
      const buf = await fsp.readFile(r.full);
      const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);
      if (!TEXT_EXT.test(name) && !utf16 && buf.subarray(0, 8000).includes(0)) return { ok: false, text: `${r.shown} is not a text file or document (only text, code, PDF, Word, Excel and PowerPoint files can be read).`, summary: 'not readable', sources: [] };
      text = textfile.decode(buf).text;
    }
    const start = Math.max(0, parseInt(from, 10) || 0);
    const part = text.slice(start, start + READ_CHARS);
    const more = start + READ_CHARS < text.length ? `\n\n[Characters ${start}–${start + part.length} of ${text.length}. Read on with read_local_file and from=${start + part.length}.]` : '';
    return { ok: true, text: `${r.shown} (${st.mtime.toISOString().slice(0, 10)}):\n\n${part}${more}`, summary: `${text.length.toLocaleString('en-GB')} characters${start ? `, from ${start}` : ''}`, sources: [], local: r.shown };
  }

  async function searchFolders({ query, path: p } = {}, signal) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(w => w.length >= 2).slice(0, 6);
    if (!words.length) return { ok: false, text: 'Error: give a few words to search for.', summary: 'no search words', sources: [] };
    const roots = p ? [await resolve(p)] : await Promise.all(folders().map(f => resolve(f.name)));
    const started = Date.now();
    const names = [], hits = [];
    let files = 0, cut = false;
    const walk = async (dir, shown, depth) => {
      if (depth > 12 || cut) return;
      let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (cut || (signal && signal.aborted)) return;
        if (Date.now() - started > SEARCH_MS || files >= SEARCH_FILES) { cut = true; return; }
        if (SKIP_DIR.test(e.name) || e.name.startsWith('~$')) continue;
        const full = path.join(dir, e.name), sh = `${shown}/${e.name}`;
        if (e.isDirectory()) { await walk(full, sh, depth + 1); continue; }
        if (!e.isFile() || SECRET.test(e.name)) continue;
        files++;
        const low = e.name.toLowerCase();
        if (words.every(w => low.includes(w))) names.push(sh);
        if (!TEXT_EXT.test(e.name)) continue;
        try {
          const st = await fsp.stat(full);
          if (st.size > SEARCH_BYTES) continue;
          const t = textfile.decode(await fsp.readFile(full)).text;
          const tl = t.toLowerCase();
          if (!words.every(w => tl.includes(w))) continue;
          const i = tl.indexOf(words[0]);
          const line = t.slice(0, i).split('\n').length;
          hits.push(`${sh} (line ${line}): …${t.slice(Math.max(0, i - 80), i + 160).replace(/\s+/g, ' ').trim()}…`);
        } catch {}
      }
    };
    for (const r of roots) await walk(r.full, r.shown, 0);
    const out = [];
    if (names.length) out.push(`File names that match:\n${names.slice(0, 40).join('\n')}`);
    if (hits.length) out.push(`Text files that contain ${words.map(w => `"${w}"`).join(' and ')}:\n${hits.slice(0, 25).join('\n')}`);
    const note = cut ? `\n(Searched ${files} files, then stopped to keep it quick; search a subfolder with "path" for more.)` : '';
    const textNote = '\n(PDF and Office files are matched by name only; read them with read_local_file.)';
    return { ok: true, text: (out.join('\n\n') || `Nothing matches ${words.map(w => `"${w}"`).join(' and ')} in ${files} files.`) + note + textNote,
      summary: `${names.length + hits.length} ${names.length + hits.length === 1 ? 'match' : 'matches'} in ${files} ${files === 1 ? 'file' : 'files'}`, sources: [] };
  }

  const defs = () => [
    { type: 'function', function: { name: 'list_folder', description: "List the files in one of the user's connected folders (read only). Without a path it lists the connected folders. " +
      `Connected now: ${folders().map(f => `"${f.name}" (${f.path})`).join(', ') || 'none'}.`,
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'A connected folder or a folder inside it, e.g. "Projects/website"' } } } } },
    { type: 'function', function: { name: 'search_folders', description: "Search the user's connected folders for files whose name or text contains words.",
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'A few words' }, path: { type: 'string', description: 'Optional: only this folder, e.g. "Projects/website"' } }, required: ['query'] } } },
    { type: 'function', function: { name: 'read_local_file', description: "Read a file from the user's connected folders: text and code files, PDF, Word, Excel and PowerPoint. Long files come in parts (use from).",
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'e.g. "Projects/notes/plan.md"' }, from: { type: 'integer', description: 'Start at this character (for the next part)' } }, required: ['path'] } } },
  ];

  return {
    get DEFS() { return defs(); }, folders,
    label(name, a) {
      if (name === 'list_folder') return a.path ? `Looking in: ${String(a.path).slice(0, 90)}` : 'Looking at your folders';
      if (name === 'search_folders') return `Searching your folders: ${String(a.query || '').slice(0, 80)}`;
      if (name === 'read_local_file') return `Reading: ${String(a.path || '').slice(0, 90)}`;
      return null;
    },
    async execute(name, args, signal) {
      try {
        if (name === 'list_folder') return await listFolder(args);
        if (name === 'search_folders') return await searchFolders(args, signal);
        if (name === 'read_local_file') return await readLocal(args);
      } catch (e) { return { ok: false, text: `Error: ${e.message}.`, summary: e.message, sources: [] }; }
      return null;
    },
  };
}

// Windows' own folder picker (the Core runs on the same PC). Resolves to the path, or '' when cancelled.
function pickFolder(title = 'Pick a folder that Oakbloom may read (it never changes anything there)', canMake = false) {
  if (process.env.OAK_TEST_PICK) return Promise.resolve(process.env.OAK_TEST_PICK);
  if (process.platform === 'linux') return require('./platform').zenityPick({ title, directory: true });   // 2.75
  if (process.platform !== 'win32') return Promise.reject(new Error('The folder picker works on Windows only.'));
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = 'Minimized' }; " +
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '" + title.replace(/'/g, "''") + `'; $d.ShowNewFolderButton = ${canMake ? '$true' : '$false'}; ` +
    "if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Out.Write($d.SelectedPath) }; $f.Dispose()";
  return new Promise((resolve, reject) => execFile(ps, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 10 * 60 * 1000, encoding: 'utf8' },
    (err, out) => (err && !out ? reject(new Error('The folder picker could not open.')) : resolve(String(out || '').trim()))));
}

// A short unique name for a folder ("Projects", "Projects 2").
function nameFor(p, taken) {
  const base = (path.basename(path.resolve(p)) || 'Folder').replace(/[\\/]/g, ' ').slice(0, 40);
  let n = base, k = 2;
  while (taken.some(t => t.toLowerCase() === n.toLowerCase())) n = `${base} ${k++}`;
  return n;
}

module.exports = { make, configure, pickFolder, refuseReason, nameFor };
