// Oakbloom Core - connectors (2.37): programs that offer tools through the Model Context Protocol (MCP), such as
// SolidCraft's `solidcraft-cli mcp`. The user adds them in Setup → Tools & programs (name, program, arguments); the model
// gets their tools, and Oakbloom asks the user in the chat before each action unless they chose otherwise.
// Only the stdio transport: Oakbloom starts the program itself and talks to it over its standard input and output
// (one JSON-RPC message per line). Nothing is downloaded or installed here; a connector is a program the user
// already has. It runs with the user's rights, outside Oakbloom's workspace, which Setup says plainly.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { cut, cadShort } = require('./plainsteps');

const PROTOCOL = '2025-06-18';
const START_MS = 30000;           // starting and the first handshake (a CAD kernel can take a while)
const NPX_START_MS = 3 * 60 * 1000;   // the same for an npx package, which is downloaded on first use
const CALL_MS = 5 * 60 * 1000;    // one tool call
// 2.130: a CadQuery step may take longer. The race bracket's build from its three sides took 367 s on the test PC and was thrown
// away at 300 s, just before it was done; a changed size builds the whole part again. The user can always press Stop.
const CAD_MS = 20 * 60 * 1000;
const isCadQuery = conn => /(^|[\\/])oak_cq\.py(?=$|["\s])/i.test([].concat((conn && conn.args) || []).join(' '));
const callMs = conn => (isCadQuery(conn) ? (Number(process.env.OAK_CAD_MS) || CAD_MS) : CALL_MS);
const CAD_ENDED = 'the CAD program broke off in the middle of this step, before it was done. Most often the step needed more memory than Oakbloom lets its CAD work take (so that the computer stays usable). The same step will most likely break off again; it can work when other programs are closed first, or with a simpler part';
// 2.202: Oakbloom's own CadQuery program does one step at a time and cannot be interrupted in one. After a time limit
// or Stop the step went on in the background and the next step waited behind it (a 20 minute build that was given up
// could hold the next one for as long again). If the given-up step has not answered this long after, the program is
// ended; it starts again with the next step. Only Oakbloom's own program: another connector may hold the user's work.
const LATE_MS = Number(process.env.OAK_CAD_LATE_MS) || 3000;
// 2.47: what one connector's tools may take of every request, as text. Measured on a test PC: two CAD connectors sent
// about 15,800 tokens of tool text in every request, half of a 32k model's memory, and most of it was the descriptions of
// arguments. The model now gets each tool in short form (name, what it does, argument names and types); the full text is
// read with tool_help when a tool is first used.
const IDLE_MS = Number(process.env.OAK_CONNECTOR_IDLE_MS) || 10 * 60 * 1000;   // 2.48: an unused program stops after this long
// 2.101: while the chat that works with it is open in a window, a program is given longer: the user is looking at the
// result and may ask for a change, and what is open in the program and not saved would be gone.
const OPEN_IDLE_MS = Number(process.env.OAK_CONNECTOR_OPEN_IDLE_MS) || 60 * 60 * 1000;
const CONNECTOR_CHARS = 6000;
const RESULT_CHARS = 400000;      // kept of one call; 2.46: the model gets the start and the end, and reads the rest with read_result
const DESC_CHARS = 600;           // each tool's description, to save the model's context
// 2.101: a program with more tools than fit even in the shortest form is not cut any more (until 2.100 everything past the
// 60th tool was dropped without a word, and what was left had 60-character descriptions). The model gets the names of
// all its tools, finds the ones a step needs with search_tools and runs them with call_tool; the tool list itself never
// changes during a chat. "Fits" follows the model in use: ROOM_SHARE of its context for one program's tools (never
// less than CONNECTOR_CHARS), so a model with more room simply gets every tool directly.
const ROOM_SHARE = 0.03, ROOM_CPT = 3;   // a fixed 3 characters a token: the learned figure moves, and the tool list must not
const CATALOG_SENTENCE = 60;
const roomChars = nCtx => Math.max(CONNECTOR_CHARS, Math.floor((Number(nCtx) || 0) * ROOM_CPT * ROOM_SHARE));

// "My CAD" -> "my_cad"; tool names become "<slug>__<tool>" (the engine wants [A-Za-z0-9_-], at most 64).
function slug(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'connector'; }
const toolName = (s, t) => `${s}__${String(t).replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 64);

// A command line typed in Setup -> arguments, with "quoted parts" kept together (Windows paths have spaces).
function splitArgs(s) {
  const out = []; let cur = '', q = false, any = false;
  for (const ch of String(s || '')) {
    if (ch === '"') { q = !q; any = true; continue; }
    if (!q && /\s/.test(ch)) { if (any || cur) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (any || cur) out.push(cur);
  return out;
}

// Finds the program. npx/npm run with Oakbloom's own signed node.exe (no cmd.exe: Node refuses .cmd files without a
// shell, and a shell would read the arguments again). Other names are looked up in PATH like Windows does.
function resolveCommand(command, args) {
  const c = String(command || '').trim();
  if (!c) throw new Error('no program given');
  if (/^(npx|npm)(\.cmd)?$/i.test(c)) {
    const which = /^npx/i.test(c) ? 'npx-cli.js' : 'npm-cli.js';
    const cands = [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', which),
      path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', which)];
    const js = cands.find(p => fs.existsSync(p));
    if (!js) throw new Error(`${c} is not included with Oakbloom's Node.js on this computer`);
    return { file: process.execPath, args: [js, ...args], npx: true };
  }
  if (/^node(\.exe)?$/i.test(c)) return { file: process.execPath, args };
  if (path.isAbsolute(c) || /[\\/]/.test(c)) {
    if (!fs.existsSync(c)) throw new Error(`${c} was not found`);
    if (/\.(cmd|bat)$/i.test(c)) throw new Error('.cmd and .bat files cannot be started as connectors; give the program itself (an .exe)');
    return { file: c, args };
  }
  const exts = process.platform === 'win32' ? ['.exe', '.com', ''] : [''];
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const e of exts) {
      const p = path.join(dir, /\.\w+$/.test(c) ? c : c + e);
      try { if (fs.statSync(p).isFile()) return { file: p, args }; } catch {}
    }
  }
  throw new Error(`"${c}" was not found. Install it, or give the full path to the program`);
}

// What the connector gets in its environment: everything but Oakbloom's own key and settings.
function childEnv(extra, own) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^OAK_/i.test(k)) env[k] = v;
  // 2.212: Oakbloom's own CAD program gets its memory settings (cad/oak_limit.py, cad/oak_watch.py); no other connector does.
  if (own) {
    for (const k of ['OAK_CAD_MEM_GB', 'OAK_CAD_STILL_S']) if (process.env[k]) env[k] = process.env[k];
    if (/\bcadmem\b/.test(process.env.OAK_OFF || '')) env.OAK_OFF = 'cadmem';
    const scan = require('./addons').dirOf('scan-to-cad'); if (scan) env.OAK_SCAN_DIR = path.join(scan, 'cad');   // 2.214: the add-on's part of it (oak_cq.py, scan_dir)
  }
  // 2.41: Python tools print UTF-8 (a Windows console code page can't print every character and stops them).
  if (!env.PYTHONIOENCODING) env.PYTHONIOENCODING = 'utf-8';
  // npx packages run their own scripts with "node": Oakbloom's node.exe goes first in PATH (it may not be in PATH at all).
  const pk = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  env[pk] = [path.dirname(process.execPath), env[pk]].filter(Boolean).join(path.delimiter);
  for (const [k, v] of Object.entries(extra || {})) if (/^[A-Z0-9_]{1,60}$/i.test(k) && !/^OAK_/i.test(k)) env[k] = String(v);
  return env;
}

// One running connector program.
function client(conn, log) {
  let proc = null, buf = '', nextId = 1, ready = null, tools = [], info = null, err = '';
  const waiting = new Map();
  const late = new Map();   // steps given up (time limit, Stop) that the program has not answered yet
  const gaveUp = id => {
    if (!isCadQuery(conn) || !proc) return;
    const me = proc;
    late.set(id, setTimeout(() => { late.delete(id); if (proc === me) { log(`[connector] ${conn.name}: a step that was given up is still running: the program is ended and starts again with the next step`); stop(true); } }, LATE_MS));
  };
  const failAll = e => { for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(e); } waiting.clear(); };

  function send(msg) { if (proc && proc.stdin.writable) proc.stdin.write(JSON.stringify(msg) + '\n'); }
  function request(method, params, ms = CALL_MS, signal) {
    return new Promise((resolve, reject) => {
      if (!proc) return reject(new Error('the connector is not running'));
      const id = nextId++;
      const timer = setTimeout(() => { waiting.delete(id); send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'timeout' } }); gaveUp(id); reject(new Error(`no answer within ${Math.round(ms / 1000)} s`)); }, ms);
      const onAbort = () => { if (!waiting.has(id)) return; clearTimeout(timer); waiting.delete(id); send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'stopped by the user' } }); gaveUp(id); reject(new Error('stopped')); };
      if (signal) { if (signal.aborted) { clearTimeout(timer); return reject(new Error('stopped')); } signal.addEventListener('abort', onAbort, { once: true }); }
      waiting.set(id, { resolve: v => { if (signal) signal.removeEventListener('abort', onAbort); resolve(v); }, reject: e => { if (signal) signal.removeEventListener('abort', onAbort); reject(e); }, timer });
      send({ jsonrpc: '2.0', id, method, params });
    });
  }
  function onLine(line) {
    let m; try { m = JSON.parse(line); } catch { return; }   // a program that prints other text to stdout: skipped
    if (m.id != null && late.has(m.id)) { clearTimeout(late.get(m.id)); late.delete(m.id); return; }
    if (m.id != null && waiting.has(m.id) && (m.result !== undefined || m.error)) {
      const w = waiting.get(m.id); waiting.delete(m.id); clearTimeout(w.timer);
      if (m.error) w.reject(new Error(m.error.message || 'the connector reported an error')); else w.resolve(m.result);
      return;
    }
    // Requests from the program (ping, roots, sampling...): ping is answered; the rest are politely refused.
    if (m.id != null && m.method) {
      if (m.method === 'ping') send({ jsonrpc: '2.0', id: m.id, result: {} });
      else if (m.method === 'roots/list') send({ jsonrpc: '2.0', id: m.id, result: { roots: [] } });
      else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Oakbloom does not offer this' } });
      return;
    }
    if (m.method === 'notifications/tools/list_changed') listTools().catch(() => {});
  }
  async function listTools(ms = START_MS) {
    const all = []; let cursor;
    for (let i = 0; i < 10; i++) {
      const r = await request('tools/list', cursor ? { cursor } : {}, ms);
      all.push(...(r.tools || []));
      if (!r.nextCursor) break; cursor = r.nextCursor;
    }
    tools = all.filter(t => t && typeof t.name === 'string');
    return tools;
  }
  function start() {
    if (ready) return ready;
    ready = (async () => {
      const r = resolveCommand(conn.command, Array.isArray(conn.args) ? conn.args : splitArgs(conn.args));
      err = '';
      // 2.37: run in the Parts folder unless the connector says otherwise, so relative paths such as "plate.step" land there.
      const cwd = conn.cwd && fs.existsSync(conn.cwd) ? conn.cwd : conn.defaultCwd ? (fs.mkdirSync(conn.defaultCwd, { recursive: true }), conn.defaultCwd) : undefined;
      const own = require('./preview').connectorProfile(r.args); if (own) r.args = own.args;   // 2.221
      // Linux (2.75): its own process group, so a hard stop also ends what the program started.
      proc = spawn(r.file, r.args, { cwd, env: childEnv(conn.env, isCadQuery(conn)), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false, detached: process.platform === 'linux' });
      log(`[connector] ${conn.name}: started ${path.basename(r.file)} ${r.args.join(' ').slice(0, 200)}`);
      const me = proc;
      // Its browser may close a little after it.
      if (own) me.on('close', () => setTimeout(() => fs.rm(own.dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 }, () => {}), 2000).unref());
      proc.stdin.on('error', () => {});            // it ended while something was being sent: 'exit' tells
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onLine(l); } });
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', d => { err = (err + d).slice(-4000); });
      const gone = new Promise((_, reject) => {
        me.on('error', e => reject(new Error(`could not start: ${e.message}`)));
        me.on('exit', code => reject(new Error(`the program ended (exit code ${code})${err.trim() ? ': ' + err.trim().split('\n').slice(-3).join(' ').slice(0, 300) : ''}`)));
      });
      gone.catch(() => {});
      me.on('exit', code => {
        log(`[connector] ${conn.name}: ended (exit code ${code})`);
        // 2.212: Oakbloom's own CAD program ended in the middle of a step: the kernel ran out of the memory it may take (it then
        // ends itself, or stands still until oak_watch.py ends it).
        const midStep = isCadQuery(conn) && info && waiting.size > 0;
        if (midStep && err.trim()) log(`[connector] ${conn.name}: ${err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`);
        if (proc === me) { proc = null; ready = null; buf = ''; failAll(new Error(midStep ? CAD_ENDED : `the connector stopped (exit code ${code})`)); }
      });
      me.on('error', () => { if (proc === me) { proc = null; ready = null; } });
      const startMs = r.npx ? NPX_START_MS : START_MS;   // npx downloads the package on its first run
      const hello = request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Oakbloom', version: conn.appVersion || '' } }, startMs);
      info = await Promise.race([hello, gone]);
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      await Promise.race([listTools(startMs), gone]);
      log(`[connector] ${conn.name}: ${tools.length} tools (${(info.serverInfo && info.serverInfo.name) || 'unnamed'} ${(info.serverInfo && info.serverInfo.version) || ''})`);
      return tools;
    })().catch(async e => {
      // 2.110: a program that Windows stopped gives only a code: say what it may be.
      if (/^(could not start|the program ended)/.test(e.message) && !/ENOENT/.test(e.message)) e.message += await require('./appcontrol').hint(conn.name);
      throw e;
    });
    ready.catch(() => { stop(); });
    return ready;
  }
  // hard: (2.40, before its files are updated or removed) end the program and everything it started, and wait
  // until it is gone, so Windows lets go of its files.
  function stop(hard = false) {
    const p = proc; proc = null; ready = null; buf = '';
    for (const t of late.values()) clearTimeout(t); late.clear();
    failAll(new Error('the connector was stopped'));
    if (!p) return Promise.resolve();
    const gone = p.exitCode != null || p.signalCode != null ? Promise.resolve() : new Promise(ok => p.once('exit', ok));
    try { p.stdin.end(); } catch {}
    const kill = () => {
      if (hard && process.platform === 'linux' && p.pid) require('./platform').killTree(p.pid);   // 2.75: started in its own group
      else if (hard && process.platform === 'win32' && p.pid) execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else { try { p.kill(); } catch {} }
    };
    setTimeout(kill, hard ? 0 : 1500).unref();   // hard: at once, while the program can still name what it started
    return hard ? Promise.race([gone, new Promise(ok => setTimeout(ok, 5000))]).then(() => new Promise(ok => setTimeout(ok, 300))) : Promise.resolve();
  }
  return {
    conn, start, stop,
    running: () => !!proc,
    tools: () => tools,
    server: () => (info && info.serverInfo) || null,
    instructions: () => (info && typeof info.instructions === 'string' ? info.instructions : ''),
    call: async (name, args, signal) => { await start(); return request('tools/call', { name, arguments: args || {} }, callMs(conn), signal); },
  };
}

// The JSON value at the start of a text that may go on with other lines ("{…}\nNote: …").
function leadingJson(text) {
  const t = String(text).trimStart();
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') { if (--depth === 0) return t.slice(0, i + 1); }
  }
  return t;
}

// Finds a program such as solidcraft-cli.exe: PATH, the usual install folders, then (a few levels deep)
// Downloads, Documents and Desktop, where portable builds are often unpacked. First match wins.
function findProgram(exe) {
  const name = path.basename(String(exe || ''));
  if (!/^[\w.-]+\.exe$/i.test(name)) return null;
  for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) { const p = path.join(dir, name); if (fs.existsSync(p)) return p; }
  const home = require('node:os').homedir();
  const roots = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
    path.join(home, 'Downloads'), path.join(home, 'Documents'), path.join(home, 'Desktop')].filter(Boolean);
  let seen = 0;
  const walk = (dir, depth) => {
    if (depth < 0 || seen > 4000) return null;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    seen++;
    for (const e of ents) if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return path.join(dir, e.name);
    for (const e of ents) {
      if (!e.isDirectory() || /^(\.|node_modules$|\$RECYCLE|AppData$|Windows$)/i.test(e.name)) continue;
      const hit = walk(path.join(dir, e.name), depth - 1); if (hit) return hit;
    }
    return null;
  };
  for (const r of roots) { const hit = walk(r, /Program/i.test(r) ? 2 : 5); if (hit) return hit; }
  return null;
}

// Windows file dialog for an .exe (Setup → Tools & programs → Browse…).
function pickProgram() {
  if (process.env.OAK_TEST_PICK_PROGRAM) return Promise.resolve(process.env.OAK_TEST_PICK_PROGRAM);
  if (process.platform === 'linux') return require('./platform').zenityPick({ title: 'Pick the connector program' });   // 2.75
  if (process.platform !== 'win32') return Promise.reject(new Error('Browse works on Windows only.'));
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = 'Minimized' }; " +
    "$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = 'Pick the connector program (for SolidCraft: solidcraft-cli.exe)'; $d.Filter = 'Programs (*.exe)|*.exe'; " +
    "if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Out.Write($d.FileName) }; $f.Dispose()";
  return new Promise((resolve, reject) => require('node:child_process').execFile(ps, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 10 * 60 * 1000, encoding: 'utf8' },
    (err, out) => (err && !out ? reject(new Error('The file picker could not open.')) : resolve(String(out || '').trim()))));
}

// 2.102: a tool that hands out the program's own guidance, safe to read in Setup's Test: named as guidance (the same
// names the tool loop keeps whole, 2.101), no required arguments, and either marked as only looking or named get_/read_/list_/show_.
const GUIDE_NAME = /(^|[_.-])(guid(e|es|ance)|instructions?|reference|manual|docs?|documentation|how_?to|workflows?|best_?practices|usage|skills?)([_.-]|$)/i;
function guideTool(t) {
  const n = String((t && t.name) || ''), sch = (t && t.inputSchema) || {};
  if (!GUIDE_NAME.test(n) || (Array.isArray(sch.required) && sch.required.length)) return false;
  return !!(t.annotations && t.annotations.readOnlyHint) || /^(get|read|list|show)[_.-]/i.test(n);
}

// MCP result -> what Oakbloom's tool loop expects ({ ok, text, summary, image? }).
function toResult(r) {
  const parts = [], images = [];
  for (const c of (r && r.content) || []) {
    if (c.type === 'text') parts.push(String(c.text || ''));
    else if (c.type === 'image' && c.data) images.push(c);
    else if (c.type === 'resource' && c.resource) parts.push(c.resource.text != null ? String(c.resource.text) : `[file ${c.resource.uri || ''} (${c.resource.mimeType || 'binary'})]`);
    else if (c.type === 'resource_link') parts.push(`[file ${c.uri || ''}${c.name ? ' ' + c.name : ''}]`);
    else if (c.type === 'audio') parts.push('[a sound the connector returned; it cannot be played here]');
  }
  if (!parts.length && r && r.structuredContent) parts.push(JSON.stringify(r.structuredContent, null, 1));
  let text = parts.join('\n').trim() || (images.length ? '' : '(no output)');
  // 2.38: pairing links and tokens stay out of the chat and the model's context (ScanRuler's open result has one).
  text = text.replace(/(#agent=\d+:)[A-Za-z0-9_~.-]{8,}/g, '$1[hidden]')
    .replace(/((?:"|\b)(?:token|api[_-]?key|secret|password)(?:"|\b)\s*[:=]\s*"?)[^\s",}]{8,}/gi, '$1[hidden]');
  if (text.length > RESULT_CHARS) text = text.slice(0, RESULT_CHARS) + `\n[the result went on for ${text.length - RESULT_CHARS} more characters, which were not kept]`;
  const out = { ok: !(r && r.isError), text: (r && r.isError ? 'Error from the connector: ' : '') + text, summary: '', sources: [] };
  const png = images.find(i => /png|jpe?g|webp/i.test(i.mimeType || 'image/png'));
  if (png) { out.image = Buffer.from(png.data, 'base64'); out.text += (out.text ? '\n' : '') + 'The screenshot follows.'; }
  let first = text.split('\n').find(l => l.trim()) || '';
  // JSON results: a short readable line instead of a lone "{" (2.37, seen with SolidCraft).
  if (/^\s*[\[{]/.test(text)) {   // also one-line JSON (ScanRuler)
    try {
      const j = JSON.parse(leadingJson(text));   // SolidCraft adds a note line after the JSON
      const pick = j && typeof j === 'object' && !Array.isArray(j) ? ['message', 'summary', 'status', 'result'].map(k => j[k]).find(v => typeof v === 'string' && v.trim()) : null;
      first = pick || (Array.isArray(j) ? `${j.length} items` : Object.entries(j || {}).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => (k === 'done' && typeof v === 'number' ? `${v} ${v === 1 ? 'step' : 'steps'} done` : `${k}: ${v}`)).join(', ') || 'done');
    } catch { first = text; }
  }
  out.summary = out.ok ? (png && !first ? 'picture' : cut(first, 90)) : cut(first.replace(/^Error from the connector:\s*/, ''), 120);
  if (!out.ok) out.output = text.slice(0, 2000);
  return out;
}

// 2.208: a picture that a program saved during this very step (a render): the model gets to see it. It had only the words
// "executed successfully" and described a picture it had never seen. Files named in the call or its answer, and new ones in the Parts folder.
const PICTURE = /\.(png|jpe?g)$/i, PICTURE_MAX = 12e6;
function savedPicture(args, text, since, dir) {
  const files = new Set(), words = [];
  const walk = v => { if (typeof v === 'string') words.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(args); words.push(String(text || ''));
  for (const w of words) for (const m of w.slice(0, 60000).matchAll(/(?:[a-z]:[\\/]|\/)[^"'`\r\n<>|*?]{0,300}?\.(?:png|jpe?g)\b/gi)) {
    const f = m[0].replace(/\\\\/g, '\\');
    if (path.isAbsolute(f) && !/^[\\/]{2}/.test(f)) files.add(f);     // never a network address
  }
  if (dir) try { for (const n of fs.readdirSync(dir)) if (PICTURE.test(n)) files.add(path.join(dir, n)); } catch { /* no such folder yet */ }
  let best = null;
  for (const f of files) try { const s = fs.statSync(f); if (s.isFile() && s.size > 0 && s.size <= PICTURE_MAX && s.mtimeMs >= since && (!best || s.mtimeMs > best.at)) best = { file: f, at: s.mtimeMs }; } catch { /* not there */ }
  if (!best) return null;
  try { const data = fs.readFileSync(best.file); return (data[0] === 0x89 && data[1] === 0x50) || (data[0] === 0xff && data[1] === 0xd8) ? { name: path.basename(best.file), data } : null; } catch { return null; }
}

// Readable step line: "SolidCraft: execute solid.extrude".
function labelFor(conn, tool, args) {
  const a = args || {};
  const cad = cadShort(tool, a); if (cad) return `${conn.name}: ${cad}`;   // 2.202: was "CadQuery: batch"
  if (tool === 'call_command' && typeof a.id === 'string' && a.id) return `${conn.name}: ${cut(a.id.replace(/[._]+/g, ' '), 60)}`;   // 2.135: was "CadQuery: call command"
  const detail = typeof a.command === 'string' ? a.command : typeof a.name === 'string' ? a.name : typeof a.path === 'string' ? a.path : '';
  return `${conn.name}: ${tool.replace(/_/g, ' ')}${detail ? ' ' + cut(detail, 60) : ''}`;
}

// Tool parameters as the engine wants them (an object schema), without fields that confuse small models' templates.
function cleanSchema(s) {
  const o = s && typeof s === 'object' ? JSON.parse(JSON.stringify(s)) : {};
  delete o.$schema;
  if (o.type !== 'object') return { type: 'object', properties: {} };
  if (!o.properties) o.properties = {};
  return o;
}

// 2.47: the short form of a tool. Descriptions are cut to their first sentence(s), argument descriptions to descChars
// (0 = none), and nested arguments below `depth` levels are left as a bare type. Names, types, choices and which are
// required always stay, so the engine can still check a call's shape.
const LEVELS = [{ desc: 300, arg: 120, depth: 3 }, { desc: 220, arg: 70, depth: 2 }, { desc: 160, arg: 40, depth: 2 }, { desc: 120, arg: 0, depth: 2 }, { desc: 90, arg: 0, depth: 1 }, { desc: 60, arg: 0, depth: 0 }];
function shortText(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(': '));
  return (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…').trim();
}
function slimSchema(s, lv, level = 0) {
  if (!s || typeof s !== 'object') return {};
  const o = {};
  if (s.type) o.type = s.type;
  if (Array.isArray(s.enum)) o.enum = s.enum.slice(0, 12);
  if (!o.type && Array.isArray(s.anyOf)) { const types = [...new Set(s.anyOf.map(x => x && x.type).filter(Boolean))]; if (types.length) o.type = types.length === 1 ? types[0] : types; }
  if (level > 0 && lv.arg && s.description) o.description = shortText(s.description, lv.arg);
  if (s.type === 'object' && s.properties && level <= lv.depth) {
    o.properties = {};
    for (const [k, v] of Object.entries(s.properties)) o.properties[k] = slimSchema(v, lv, level + 1);
    if (Array.isArray(s.required) && s.required.length) o.required = s.required;
  }
  if (s.type === 'array' && s.items && level <= lv.depth) o.items = slimSchema(s.items, lv, level + 1);
  return o;
}
function shortDef(d, lv) {
  const m = /^(\[[^\]]*\]\s*)?([\s\S]*)$/.exec(d.function.description || '');
  const p = slimSchema(d.function.parameters, lv);
  return { type: 'function', function: { name: d.function.name, description: (m[1] || '') + shortText(m[2], lv.desc), parameters: p.type === 'object' ? { properties: {}, ...p } : { type: 'object', properties: {} } } };
}
// One connector's tools in the most detailed short form that fits CONNECTOR_CHARS (the shortest form if none fits).
function shortDefs(defs, limit = CONNECTOR_CHARS) {
  let out = defs;
  for (const lv of LEVELS) { out = defs.map(d => shortDef(d, lv)); if (JSON.stringify(out).length <= limit) break; }
  return out;
}

// 2.101: the form one program's tools are sent in. { defs } when some short form fits (word for word what 2.47 sent
// whenever that fits CONNECTOR_CHARS); { big: true } when even the shortest form does not fit the model's room.
function fitDefs(defs, limit = CONNECTOR_CHARS) {
  const fits = (lim) => { for (let i = 0; i < LEVELS.length; i++) { const out = defs.map(d => shortDef(d, LEVELS[i])); if (JSON.stringify(out).length <= lim) return out; } return null; };
  const out = fits(CONNECTOR_CHARS) || (limit > CONNECTOR_CHARS ? fits(limit) : null);
  return out || !defs.length ? { defs: out || [] } : { big: true };
}
// The names of a big program's tools for the instructions: with the start of each description when that fits, else bare.
function catalogText(tools, limit = CONNECTOR_CHARS) {
  const first = t => { const d = String(t.description || t.title || '').replace(/\s+/g, ' ').trim(); const f = (/^.*?[.!?](\s|$)/.exec(d) || [d])[0].trim(); return f.length > CATALOG_SENTENCE ? f.slice(0, CATALOG_SENTENCE).replace(/\s+\S*$/, '') + '…' : f; };
  const rich = tools.map(t => { const f = first(t); return f ? `${t.name}: ${f}` : t.name; }).join('\n');
  if (rich.length <= limit) return rich;
  const bare = tools.map(t => t.name).join(', ');
  if (bare.length <= limit) return bare;
  const cut = bare.slice(0, limit).replace(/,[^,]*$/, '');
  return `${cut}, and ${tools.length - cut.split(', ').length} more (search_tools finds them too)`;
}
// 2.101: did the user ask for this program in the chat ("use ScanRuler to…", "open it in QuickSurface", "med ScanRuler")?
// The name as whole words after a word like use / with / in (any case; "Scan Ruler" and "scan-ruler" count too). A name
// only mentioned in passing does not count: it would switch a program on, and Oakbloom's own scan build off, by accident.
const ASK_WORDS = 'use|using|with|via|through|in|inside|into|open|run|start|anv[aä]nd|anv[aä]nda|anv[aä]nder|med|genom|i|[oö]ppna|k[oö]r|starta';
function namedIn(text, name) {
  const n = String(name || '').trim();
  if (n.replace(/[^a-z0-9]/gi, '').length < 3) return false;
  const pat = n.split(/[\s_-]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*');
  return new RegExp(`(^|[^a-z0-9åäö])(${ASK_WORDS})\\s+((the|my|programmet|program)\\s+)?${pat}([^a-z0-9]|$)`, 'i').test(String(text || ''));
}
const SEARCH_TOOLS = { type: 'function', function: { name: 'search_tools', description: 'Find tools of a connected program by what they do or by name. Gives the best matches with their arguments.',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'Words for what you want to do, or tool names' } }, required: ['query'] } } };
const CALL_TOOL = { type: 'function', function: { name: 'call_tool', description: 'Run one tool of a connected program that is listed by name in your instructions.',
  parameters: { type: 'object', properties: { name: { type: 'string', description: 'The tool\'s name' }, args: { type: 'object', description: 'Its arguments' } }, required: ['name'] } } };

// All connectors: started when a chat first needs them, then kept running so a design stays open between answers.
const useProgramDef = names => ({ type: 'function', function: { name: 'use_program', description: 'Switch on a connected program for this chat, when the task needs it. Its tools appear in your next step.',
  parameters: { type: 'object', properties: { name: { type: 'string', enum: names } }, required: ['name'] } } });
function make({ getConnectors, log = () => {}, appVersion = '', partsDir = '', pages = null, livePageOf = () => null, dropArgsOf = () => [], designsOf = () => [], prepare = null, ready = null, onChange = null, openChats = () => new Set(), designOf = () => null }) {
  const clients = new Map();   // id -> client
  const allowedIn = new Map(); // chatId -> Set of connector ids the user allowed for the whole chat
  const pending = new Map();   // `${chatId}:${callId}` -> resolve
  const enabled = () => (getConnectors() || []).filter(c => c && c.enabled !== false && c.command);

  function get(conn) {
    let c = clients.get(conn.id);
    const same = c && c.conn.command === conn.command && JSON.stringify(c.conn.args) === JSON.stringify(conn.args) && c.conn.cwd === conn.cwd && c.conn.name === conn.name && JSON.stringify(c.conn.env || {}) === JSON.stringify(conn.env || {});
    if (c && !same) { stopClient(conn.id, c); c = null; }
    if (!c) { c = client({ ...conn, appVersion, defaultCwd: partsDir }, log); clients.set(conn.id, c); }
    c.conn.ask = conn.ask; c.conn.notes = conn.notes; c.conn.readOnly = conn.readOnly; c.conn.window = conn.window || 0; c.conn.keepTools = conn.keepTools || null;
    return c;
  }
  // 2.44: a connector's hidden page (ScanRuler) closes with it.
  function stopClient(id, c, hard) { if (pages) pages.close(id); return c.stop(hard); }
  // Settings changed: connectors that were removed or switched off stop.
  function sync() {
    const ids = new Set(enabled().map(c => c.id));
    for (const [id, c] of clients) if (!ids.has(id)) { stopClient(id, c); clients.delete(id); }
  }
  function setPartsDir(dir) { stopAll(); partsDir = dir; }                 // 2.162: the Oakbloom folder was moved
  function stopAll() { for (const [id, c] of clients) stopClient(id, c); clients.clear(); busy.clear(); }
  // 2.40: ends the given connectors (and what they started) and waits, before their tool's files change.
  async function stopHard(ids) {
    const want = new Set(ids), waits = [];
    for (const [id, c] of clients) if (want.has(id)) { waits.push(stopClient(id, c, true)); clients.delete(id); }
    await Promise.all(waits);
  }

  // 2.44: a connector that works through a web page (ScanRuler) gets that page in Oakbloom's hidden browser, paired
  // with the connector's server, before its first tool runs. Its own "open in your browser" tool does the same.
  const opening = new Map();
  function ensurePage(c, lp, signal) {
    const id = c.conn.id;
    const page = pages && pages.get(id);
    if (page && page.ready) return Promise.resolve({ ok: true });
    if (!opening.has(id)) opening.set(id, (async () => {
      const connected = t => /connected["']?\s*[:=]\s*true/i.test(t) || /\bis connected\b/i.test(t);
      // The raw answer: toResult hides pairing tokens from the model, but the page needs the link with its token.
      const status = async () => { try { const r = await c.call(lp.statusTool, {}, signal); return ((r && r.content) || []).filter(x => x.type === 'text').map(x => x.text).join('\n'); } catch (e) { return ''; } };
      let text = await status();
      const links = String(text).match(/https?:\/\/[^\s"'<>\\)\]]+/g) || [];
      const link = links.find(u => u.startsWith(lp.origin) && /[#?&]/.test(u)) || lp.url;
      const p = await pages.open(id, { name: c.conn.name, url: link, origin: lp.origin, permissions: lp.permissions });
      for (let i = 0; i < (lp.waitSeconds || 20) * 2 && !connected(text); i++) {
        if (signal && signal.aborted) break;
        await new Promise(r => setTimeout(r, 500));
        text = await status();
      }
      if (connected(text)) { p.ready = true; log(`[page] ${c.conn.name}: connected`); return { ok: true }; }
      return { ok: false, needsUser: true, summary: `waiting for your OK in ${c.conn.name}`,
        text: `${c.conn.name}'s page is open in Oakbloom but has not connected yet. The first time, ${c.conn.name} asks the user to accept a note about their data. ` +
          `Ask the user to click "${c.conn.name}" at the top of the chat, accept the note there, and then ask you again. Do not try other ways to open it.`, sources: [] };
    })().catch(e => ({ ok: false, text: `Error: ${c.conn.name}'s page could not be opened: ${e.message} Do not try ${c.conn.name} again in this answer: go on with what you have (for a scan: the sizes from find_features) and tell the user at the end that ${c.conn.name} could not be used.`, summary: cut(e.message, 120), sources: [] }))
      .finally(() => opening.delete(id)));
    return opening.get(id);
  }

  // 2.48: a program runs only while a chat uses it. It starts when a chat first needs it, and stops (with its hidden page)
  // after IDLE_MS unused, or when an answer starts in a chat that does not use it. busy: answers running with it now.
  const joined = new Map();    // chatId -> Set of connector ids the model switched on with use_program
  const lastUsed = new Map();  // connector id -> ms
  const busy = new Map();      // connector id -> number of running answers that use it
  const starts = new Map();    // connector id -> how many times it was started
  const seenStart = new Map(); // `${chatId}:${id}` -> the start this chat last worked with
  const lastChat = new Map();  // connector id -> the chat that last ran one of its tools
  const touch = id => lastUsed.set(id, Date.now());
  const plainTools = new Map(); // 2.68: connector id -> the tool names of its hidden copy (the model gets only these from the user's window)
  const idleStop = (keep = new Set()) => {
    for (const [id, c] of clients) {
      if (keep.has(id) || (busy.get(id) || 0) > 0 || !c.running()) continue;
      log(`[connector] ${c.conn.name}: stopped (not in use)`); stopClient(id, c); clients.delete(id);
    }
  };
  const sweep = setInterval(() => {
    const now = Date.now();
    let open; try { open = openChats(); } catch { open = new Set(); }
    idleStop(new Set([...clients.keys()].filter(id => { const idle = now - (lastUsed.get(id) || 0); return idle < IDLE_MS || (idle < OPEN_IDLE_MS && open.has(String(lastChat.get(id)))); })));
  }, Math.min(60000, IDLE_MS)); sweep.unref();
  // 2.68: prepare(conn, running) may give the connector other arguments before it starts (SolidCraft: the user's open
  // window or the hidden copy). A program that an answer is working with now keeps the way it was started.
  async function prepared(conn) {
    if (!prepare) return conn;
    const old = clients.get(conn.id);
    if (old && old.running() && (busy.get(conn.id) || 0) > 0) return { ...conn, command: old.conn.command, args: old.conn.args, window: old.conn.window };
    try { return (await prepare(conn)) || conn; } catch (e) { log(`[connector] ${conn.name}: ${e.message}`); return conn; }
  }
  async function startOne(conn, emit, failed) {
    conn = await prepared(conn);
    const c = get(conn);
    const was = c.running();
    if (!was && emit) emit({ type: 'status', text: `Starting ${conn.name}…` });
    busy.set(conn.id, (busy.get(conn.id) || 0) + 1);   // 2.180.1: while it starts it is in use; a slow start could be stopped as "not in use" halfway
    try { await c.start(); if (!conn.window) plainTools.set(conn.id, c.tools().map(t => t.name)); if (!was) { starts.set(conn.id, (starts.get(conn.id) || 0) + 1); lastChat.delete(conn.id); } touch(conn.id); return c; }   // a program just started is nobody's yet
    catch (e) { failed.push({ name: conn.name, error: e.message }); log(`[connector] ${conn.name}: ${e.message}`); return null; }
    finally { busy.set(conn.id, Math.max(0, (busy.get(conn.id) || 0) - 1)); }
  }

  // The connectors for one answer. uses(conn) says whether this chat works with that program already (a 3D file in a chat
  // for a CAD program, or its tools were used here before); the others are only named, and join with use_program.
  // Ones that fail to start are left out (and named in `failed`). Call done() when the answer has ended.
  // 2.68: the user's own SolidCraft window. A chat's own tab, made the first time the chat works there.
  const hasProp = (tool, k) => !!(tool && tool.inputSchema && tool.inputSchema.properties && tool.inputSchema.properties[k]);
  const textOf = raw => ((raw && raw.content) || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
  async function tabFor(c, chatId, signal) {
    if (!c.tabs) c.tabs = new Map();
    if (c.tabs.has(chatId)) return { ok: true, id: c.tabs.get(chatId) };
    const names = c.tools().map(t => t.name);
    const name = `Oakbloom: ${chatTitles.get(chatId) || new Date().toTimeString().slice(0, 5)}`;   // the chat's title, so the user tells the tabs apart
    const raw = names.includes('new_design') ? await callWaiting(c, 'new_design', { name, new_tab: true }, signal)
      : await callWaiting(c, 'call_command', { id: 'file.new', params: { name, new_tab: true } }, signal);
    const t = textOf(raw);
    const hit = /"document_id"\s*:\s*(?:"([^"]{1,200})"|(\d{1,15}))/.exec(t) || [];
    const id = hit[1] || hit[2];
    if (!raw || raw.isError || !id) return { ok: false, text: `Error: ${c.conn.name} could not open a tab of its own in the user's ${c.conn.name} window: ${t.slice(0, 200) || 'no answer'}`, summary: 'no tab of its own', sources: [] };
    c.tabs.set(chatId, hit[2] ? Number(id) : id);
    log(`[connector] ${c.conn.name}: chat ${String(chatId).slice(0, 8)} works in its own tab (${id}) of the user's window`);
    return { ok: true, id: c.tabs.get(chatId) };
  }
  // A new empty tab for this chat; the chat's previous tab (only ever Oakbloom's own) closes. document.close only
  // closes the design named by document_id (its guard), so no other tab can be closed by mistake.
  async function newTab(c, chatId, signal) {
    const before = c.tabs && c.tabs.get(chatId);
    if (c.tabs) c.tabs.delete(chatId);
    const t = await tabFor(c, chatId, signal);
    if (t.ok && before != null && before !== t.id) {
      const r = await callWaiting(c, 'call_command', { id: 'document.close', params: { document_id: String(before), discard: true, then_activate: String(t.id) }, document: before }, signal).catch(e => ({ isError: true, content: [{ type: 'text', text: e.message }] }));
      if (r && r.isError) log(`[connector] ${c.conn.name}: the chat's old tab (${before}) stayed open: ${textOf(r).slice(0, 120)}`);
    }
    return t;
  }
  // Bridged to the app, a long command answers "still running:" and goes on; its result comes from the pending tool.
  async function callWaiting(c, name, args, signal) {
    let raw = await c.call(name, args, signal);
    for (let i = 0; i < 20 && raw && raw.isError && /^\s*still running:/i.test(textOf(raw)) && c.tools().some(t => t.name === 'pending'); i++) {
      if (signal && signal.aborted) break;
      raw = await c.call('pending', {}, signal);
      if (raw && !raw.isError && /"done"\s*:\s*false/.test(textOf(raw))) raw = { isError: true, content: [{ type: 'text', text: 'still running: waiting' }] };
    }
    return raw;
  }
  const chatTitles = new Map();   // 2.68: chatId -> its title, for the name of its tab in the user's window
  const costSeen = new Map();
  async function forChat(chatId, emit, { uses: usesAny = () => true, what = () => '', also = () => '', used = [], title = '', said = '', nCtx = 0 } = {}) {
    if (title) chatTitles.set(chatId, String(title).replace(/\s+/g, ' ').trim().slice(0, 40));
    sync();
    const list = enabled();
    if (!list.length) return null;
    if (!joined.has(chatId)) joined.set(chatId, new Set());
    const mine = joined.get(chatId);
    // 2.101: a program the user named in this chat is switched on right away, and it is the one that does the job:
    // the other programs are then not switched on by a 3D file alone (they still join when the model asks, or once used).
    const namedIds = new Set(list.filter(c => namedIn(said, c.name)).map(c => c.id));
    const uses = c => namedIds.size ? namedIds.has(c.id) : usesAny(c);
    const limit = roomChars(nCtx), hidden = new Set(), catalogs = new Map();
    const lazyOff = /(^|,)\s*lazy\s*(,|$)/.test(process.env.OAK_OFF || '');   // tests only, see agent.js
    const active = c => lazyOff || mine.has(c.id) || !!uses(c) || namedIds.has(c.id) || used.some(n => String(n).startsWith(slug(c.name) + '__') || String(n).toLowerCase() === 'use_program:' + c.name.toLowerCase());
    // Programs this chat does not use stop now, unless another answer is working with them.
    idleStop(new Set(list.filter(active).map(c => c.id)));
    const started = [], failed = [], held = [];
    const map = new Map();   // model's tool name -> { c, tool }
    let defs = [], full = [], version = 0;
    const hold = c => { held.push(c.conn.id); busy.set(c.conn.id, (busy.get(c.conn.id) || 0) + 1); };
    const build = () => {
      map.clear(); defs = []; full = []; hidden.clear(); catalogs.clear();
      for (const c of started) {
        const s = slug(c.conn.name), own = [], drop = dropArgsOf(c.conn) || [];
        for (const t of c.tools()) {
          // 2.68: in the user's own window SolidCraft offers more tools (window pictures, its app); the model keeps its usual list.
          const keep = c.conn.window && (plainTools.get(c.conn.id) || c.conn.keepTools);
          if (Array.isArray(keep) && !keep.includes(t.name)) continue;
          const n = toolName(s, t.name);
          if (map.has(n)) continue;
          map.set(n, { c, tool: t });
          const d = { type: 'function', function: { name: n, description: `[${c.conn.name}] ${String(t.description || t.title || t.name).replace(/\s+/g, ' ').slice(0, DESC_CHARS)}`, parameters: cleanSchema(t.inputSchema) } };
          for (const k of drop) { delete d.function.parameters.properties[k]; if (Array.isArray(d.function.parameters.required)) d.function.parameters.required = d.function.parameters.required.filter(x => x !== k); }
          full.push(d); own.push(d);
        }
        const fit = lazyOff ? { defs: own } : fitDefs(own, limit);
        if (fit.big) {
          // The tools stay reachable (map, full) and are not declared: their names go into the instructions.
          for (const d of own) hidden.add(d.function.name);
          catalogs.set(c.conn.id, { count: own.length, text: catalogText(own.map(d => ({ name: d.function.name.slice(s.length + 2), description: d.function.description.replace(/^\[[^\]]*\]\s*/, '') })), limit) });
        }
        const short = fit.big ? [] : fit.defs;
        // Logged when it changes (a new version of the program): how much its tool list costs in every request.
        const cost = fit.big ? `${own.length} tools, more than fit the model's room (${limit} characters): ${catalogs.get(c.conn.id).text.length} characters of names sent with each request, found with search_tools and run with call_tool (full text ${JSON.stringify(own).length})`
          : `${own.length} tools, ${JSON.stringify(short).length} characters sent with each request (full text ${JSON.stringify(own).length}, read with tool_help)`;
        if (costSeen.get(c.conn.id) !== cost) { costSeen.set(c.conn.id, cost); log(`[connector] ${c.conn.name}: ${cost}`); }
        defs.push(...short);
      }
      if (hidden.size) defs.push(SEARCH_TOOLS, CALL_TOOL);
      const asleep = dormant();
      if (asleep.length) defs.push(useProgramDef(asleep.map(c => c.name)));
      version++;
    };
    const dormant = () => list.filter(c => !started.some(x => x.conn.id === c.id) && !failed.some(f => f.name === c.name));
    for (const c of await Promise.all(list.filter(active).map(conn => startOne(conn, emit, failed)))) if (c) { started.push(c); hold(c); }
    build();
    // Told to the model once when a program was restarted since this chat last worked with it.
    const restartNote = c => {
      const k = `${chatId}:${c.conn.id}`, now = starts.get(c.conn.id) || 0, before = seenStart.get(k);
      seenStart.set(k, now);
      return before != null && before !== now ? `\n[Oakbloom note: ${c.conn.name} was stopped while it was not in use and has been started again. What was open in it and not saved or exported is gone: open the saved file again, or build it again.]` : '';
    };
    return {
      get DEFS() { return defs; }, failed,
      get version() { return version; },
      done() { for (const id of held.splice(0)) { busy.set(id, Math.max(0, (busy.get(id) || 0) - 1)); touch(id); } },
      // 2.47: DEFS is the short form sent with every request; fullDefs is what tool_help reads from.
      fullDefs: () => full,
      names: () => started.map(c => c.conn.name),
      // 2.68: programs that work in the user's own open window in this answer (for the chat's note).
      windows: () => started.filter(c => c.conn.window).map(c => ({ name: c.conn.name, version: (c.server() || {}).version || '' })),
      // 2.101: the tools that are reachable but not declared (a big program's), and whether the user named a tool's program.
      hidden: () => [...hidden],
      named: n => { const m = map.get(n); return !!m && namedIds.has(m.c.conn.id); },
      namedAny: () => namedIds.size > 0,
      askedFor: () => list.filter(c => namedIds.has(c.id)).map(c => c.name),
      notes: () => [...started.map(c => ({ name: c.conn.name, instructions: c.instructions().slice(0, 1500), guide: String(c.conn.notes || '').slice(0, 5000) + also(c.conn), partsDir, scan: !!usesAny(c.conn) && (!namedIds.size || namedIds.has(c.conn.id)), slug: slug(c.conn.name), catalog: catalogs.get(c.conn.id) || null })),
        ...dormant().map(c => ({ name: c.name, dormant: true, what: String(what(c) || '').slice(0, 80) }))],
      has: n => map.has(n) || (n === 'use_program' && dormant().length > 0) || ((n === 'search_tools' || n === 'call_tool') && hidden.size > 0),
      label: (n, args) => { if (n === 'search_tools') return `Searching the tools: ${cut(args && args.query, 50)}`; if (n === 'use_program') return `Switching on ${cut((args && args.name) || 'a program', 40)}`; const m = map.get(n); return m ? labelFor(m.c.conn, m.tool.name, args) : null; },
      // Does this call need the user's yes first?
      // 2.203: a tool that only looks, by its own word or ours: what it saw before still holds after it.
      looksOnly(n) { const m = map.get(n); return !!m && (!!(m.tool.annotations && m.tool.annotations.readOnlyHint === true) || (Array.isArray(m.c.conn.readOnly) && m.c.conn.readOnly.includes(m.tool.name))); },
      needsApproval(n) {
        const m = map.get(n); if (!m) return false;
        const ask = m.c.conn.ask || 'changes';
        if (ask === 'never') return false;
        if ((allowedIn.get(chatId) || new Set()).has(m.c.conn.id)) return false;
        if (ask === 'changes' && m.tool.annotations && m.tool.annotations.readOnlyHint === true) return false;
        if (ask === 'changes' && Array.isArray(m.c.conn.readOnly) && m.c.conn.readOnly.includes(m.tool.name)) return false;   // 2.41: known look-only tools
        return true;
      },
      // Waits for the user's answer in the chat ('once', 'chat', 'deny' or 'stopped').
      approve: (n, callId, signal) => waitApproval(chatId, callId, (map.get(n) || { c: { conn: {} } }).c.conn.id, signal),
      // 2.140: the program file of an enabled connector whose program's name, without its ending, fits (Oakbloom's own scan build asks for
      // SolidCraft's, to have its feature list built by SolidCraft itself). null when there is none.
      program: re => { for (const c of enabled()) { try { const r = resolveCommand(c.command, []); if (re.test(path.parse(r.file).name)) return r.file; } catch {} } return null; },
      connectorOf: n => { const m = map.get(n); return m ? { id: m.c.conn.id, name: m.c.conn.name, tool: m.tool.name } : null; },
      async execute(n, args, signal) {
        if (n === 'use_program') {
          const key = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const conn = dormant().find(c => key(c.name) === key(args && args.name));
          if (!conn) return { ok: false, text: `There is no switched-off program called ${String((args && args.name) || '').slice(0, 40)}. ${dormant().length ? 'You can switch on: ' + dormant().map(c => c.name).join(', ') + '.' : 'Every connected program is already on.'}`, summary: 'not found', sources: [] };
          const c = await startOne(conn, null, failed);
          if (!c) return { ok: false, text: `Error: ${conn.name} could not start: ${(failed[failed.length - 1] || {}).error || 'unknown error'}`, summary: 'could not start', sources: [] };
          mine.add(conn.id); started.push(c); hold(c); build(); restartNote(c);
          if (catalogs.has(conn.id)) return { ok: true, text: `${conn.name} is on for this chat. It has ${catalogs.get(conn.id).count} tools; their names are in your instructions from your next step. Find the ones you need with search_tools and run them with call_tool.`, summary: 'switched on', sources: [] };
          return { ok: true, text: `${conn.name} is on for this chat. Its tools: ${c.tools().map(t => toolName(slug(conn.name), t.name)).join(', ')}. They are in your tool list from your next step, with the steps for working with ${conn.name} in your instructions.`, summary: 'switched on', sources: [] };
        }
        const m = map.get(n);
        if (!m) return { ok: false, text: `Error: there is no connector tool called ${n}.`, summary: 'unknown tool', sources: [] };
        const lp = pages && livePageOf(m.c.conn);
        if (lp && m.tool.name !== lp.statusTool) {
          const r = await ensurePage(m.c, lp, signal);
          if (!r.ok) return r;
          if (m.tool.name === lp.openTool) return { ok: true, text: `${m.c.conn.name} is open in Oakbloom (in a hidden page the user can show at the top of the chat) and connected. Go on with your next step.`, summary: 'open and connected', sources: [] };
        }
        // 2.48: one chat's work in a program is not another chat's. When another chat used this program last (and no answer
        // there is working with it now), it is started fresh, so this chat does not measure or change that chat's design.
        const cid = m.c.conn.id, last = lastChat.get(cid);
        // 2.68: in the user's own window each chat has a tab of its own instead (below), so nothing is restarted.
        if (!m.c.conn.window && last && last !== chatId && (busy.get(cid) || 0) <= 1 && m.c.running()) {
          log(`[connector] ${m.c.conn.name}: started fresh for another chat`);
          const old = m.c, conn = list.find(x => x.id === cid) || old.conn;
          await stopClient(cid, old, true); clients.delete(cid);
          const c = await startOne(conn, null, failed);
          if (!c) return { ok: false, text: `Error: ${conn.name} could not start again: ${(failed[failed.length - 1] || {}).error || 'unknown error'}`, summary: 'could not start', sources: [] };
          const at = started.indexOf(old); if (at >= 0) started[at] = c;
          for (const v of map.values()) if (v.c === old) { v.c = c; v.tool = c.tools().find(t => t.name === v.tool.name) || v.tool; }
        }
        lastChat.set(cid, chatId);
        const open = ready ? await ready(m.c.conn, signal) : {};   // 2.206: a program that must be open is opened first
        if (open.error) return { ok: false, text: `Error: ${open.error}`, summary: cut(open.error, 120), sources: [] };
        for (const k of dropArgsOf(m.c.conn) || []) if (args && typeof args === 'object' && k in args) { args = { ...args }; delete args[k]; }
        touch(cid);
        const fresh = seenStart.get(`${chatId}:${cid}`) !== (starts.get(cid) || 0);
        let note = restartNote(m.c);
        // 2.130: CadQuery was started since this chat last worked with it (Oakbloom restarted, the program idle, another chat):
        // the part Oakbloom built in this chat is opened again, so that its sizes can be changed. (Test round 2130: "no named
        // value hole_1_d", and the model began to draw the part anew.) Not before Oakbloom's own next build.
        // 2.215: it is told of the chat's other built parts too (also before a build of Oakbloom's own, which lets go of the open one itself).
        if (fresh && isCadQuery(m.c.conn)) {
          const own = /^(scan\.|design\.use$)/.test(String((args && args.id) || '')), design = own ? null : designOf(chatId), earlier = designsOf(chatId);
          const r = (design || earlier.length) && await m.c.call('call_command', { id: 'design.use', params: { design, ...(earlier.length ? { earlier } : {}) } }, signal).catch(() => null);
          if (design && r && !r.isError) { note = ''; log(`[connector] ${m.c.conn.name}: ${path.basename(design)} opened again for its chat`); }
        }
        if (open.note) note += `\n[Oakbloom note: ${open.note}]`;
        const since = Date.now() - 20;
        try {
          let raw;
          if (m.c.conn.window) {
            // 2.68: the user's own SolidCraft window. This chat works in a tab of its own, named on every call, so the
            // user's tabs are never changed, even when the user clicks another tab meanwhile.
            // Starting over (file.new) would replace whichever tab is active in the user's window and throw away its
            // unsaved work (seen on the test PC, 0.67.1). Here it is always a new tab of this chat's own, and its old one closes.
            const isNew = n => n === 'file.new';
            const steps = m.tool.name === 'batch' && args && Array.isArray(args.commands) ? args.commands : null;
            if ((m.tool.name === 'call_command' && args && isNew(args.id)) || m.tool.name === 'new_design' || (steps && steps.length && isNew(steps[0] && steps[0].command))) {
              const fresh = await newTab(m.c, chatId, signal);
              if (!fresh.ok) return fresh;
              if (!steps || steps.length === 1) return { ok: true, text: JSON.stringify({ document_id: fresh.id, note: 'A new empty design, in this chat\'s own tab of the user\'s window.' }), summary: 'new design', sources: [] };
              args = { ...args, commands: steps.slice(1) };
            }
            if (steps && steps.slice(1).some(x => x && isNew(x.command))) return { ok: false, text: 'Error: in the user\'s SolidCraft window, start a new design with call_command file.new on its own (or as the first step), not in the middle of a batch.', summary: 'file.new inside a batch', sources: [] };
            const tab = await tabFor(m.c, chatId, signal);
            if (!tab.ok) return tab;
            const withTab = a => (hasProp(m.tool, 'document') ? { ...(a || {}), document: tab.id } : a);
            raw = await callWaiting(m.c, m.tool.name, withTab(args), signal);
            if (raw && raw.isError && /tab .*closed|closed .*tab|no (open )?(design|tab|document)/i.test(textOf(raw))) {
              m.c.tabs.delete(chatId);   // the user closed this chat's tab: a new one, and the model is told
              const again = await tabFor(m.c, chatId, signal);
              if (!again.ok) return again;
              raw = await callWaiting(m.c, m.tool.name, hasProp(m.tool, 'document') ? { ...(args || {}), document: again.id } : args, signal);
              const r = toResult(raw); if (r && typeof r.text === 'string') r.text += `\n[Oakbloom note: the ${m.c.conn.name} tab of this chat was closed, so a new empty one was opened. Build the part again there.]`; return r;
            }
          } else raw = await m.c.call(m.tool.name, args, signal);
          const r = toResult(raw); if (note && r && typeof r.text === 'string') r.text += note;
          const pic = r && r.ok !== false && !r.image && savedPicture(args, r.text, since, partsDir);
          if (pic) { r.image = pic.data; r.text += `\nThe picture saved as ${pic.name} is shown to you. The screenshot follows.`; }
          if (onChange && r && r.ok !== false && !(m.tool.annotations && m.tool.annotations.readOnlyHint) && !(Array.isArray(m.c.conn.readOnly) && m.c.conn.readOnly.includes(m.tool.name))) onChange(m.c, chatId);
          return r;
        }
        catch (e) { return { ok: false, text: `Error: ${m.c.conn.name} could not do this: ${e.message}`, summary: cut(e.message, 120), sources: [] }; }
      },
    };
  }

  // The user's answer in the chat: 'once', 'chat' (allow this connector for the rest of the chat) or 'deny'.
  function waitApproval(chatId, callId, connectorId, signal) {
    return new Promise(resolve => {
      const key = `${chatId}:${callId}`;
      const done = choice => { pending.delete(key); signal.removeEventListener('abort', onAbort); if (choice === 'chat') { if (!allowedIn.has(chatId)) allowedIn.set(chatId, new Set()); allowedIn.get(chatId).add(connectorId); } resolve(choice); };
      const onAbort = () => done('stopped');
      pending.set(key, done);
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
  function answer(chatId, callId, choice) {
    const f = pending.get(`${chatId}:${callId}`);
    if (!f) return false;
    f(['once', 'chat', 'deny'].includes(choice) ? choice : 'deny');
    return true;
  }

  // Setup's "Test": start (or restart) it and list its tools.
  async function test(conn) {
    const c = client({ ...conn, appVersion, defaultCwd: partsDir }, log);
    try {
      const tools = await c.start();
      // 2.102: a program can start and list its tools while its own guidance cannot be read (a second copy of the
      // program without its files, a missing setting). The model then works without the program's advice and nobody
      // sees why. Test reads the guidance the way the model would: tools named as guidance that only look and need no arguments.
      const guides = [];
      for (const t of tools.filter(guideTool).slice(0, 3)) {
        try {
          const r = toResult(await c.call(t.name, {}, AbortSignal.timeout(15000)));
          guides.push(r && r.ok === false ? { name: t.name, ok: false, error: String(r.text || r.summary || 'failed').replace(/\s+/g, ' ').slice(0, 240) } : { name: t.name, ok: true });
        } catch (e) {
          // 2.102.1: no answer in time is not a broken setup: many programs answer only once their window or tab is open.
          if (/^stopped$|timed? ?out|abort/i.test(String(e.message || e))) guides.push({ name: t.name, ok: null, waited: true });
          else guides.push({ name: t.name, ok: false, error: String(e.message || e).slice(0, 240) });
        }
      }
      return { ok: true, server: c.server(), guides, tools: tools.map(t => ({ name: t.name, readOnly: !!(t.annotations && t.annotations.readOnlyHint) })) };
    } catch (e) { return { ok: false, error: e.message }; }
    finally { c.stop(); }
  }
  function status() {
    return (getConnectors() || []).map(conn => { const c = clients.get(conn.id); return { id: conn.id, running: !!(c && c.running()), tools: c ? c.tools().length : 0 }; });
  }

  // 2.68: a picture of the design for the side panel (never for the model). Only while the program runs anyway.
  async function picture(id, args, chatId) {
    const c = clients.get(id);
    if (!c || !c.running() || !c.tools().some(t => t.name === 'screenshot')) return null;
    const a = { ...(args || {}) };
    if (c.conn.window) { a.source = 'model'; const tab = c.tabs && c.tabs.get(chatId || lastChat.get(id)); if (tab != null) a.document = tab; }
    const raw = await c.call('screenshot', a);
    const img = ((raw && raw.content) || []).find(x => x.type === 'image' && x.data);
    return img ? { data: img.data, mime: img.mimeType || 'image/png' } : null;
  }
  const lastChatOf = id => lastChat.get(id) || null;
  // 2.143: the Python that has CadQuery, for the 3D viewer (a STEP file is turned into a mesh there). null without CadQuery.
  const cadPython = () => { for (const c of getConnectors() || []) if (c && c.enabled !== false && isCadQuery(c)) { try { return resolveCommand(c.command, []).file; } catch {} } return null; };
  return { setPartsDir, forChat, waitApproval, answer, test, sync, stopAll, stopHard, status, picture, lastChatOf, cadPython };
}

module.exports = { make, client, callMs, shortDefs, shortDef, fitDefs, catalogText, namedIn, roomChars, SEARCH_TOOLS, CALL_TOOL, useProgramDef, CONNECTOR_CHARS, splitArgs, resolveCommand, toResult, savedPicture, slug, cleanSchema, leadingJson, findProgram, pickProgram, guideTool, GUIDE_NAME };
