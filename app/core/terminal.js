// Oakbloom AI in the terminal (2.174 Linux, 2.176 Windows): the "oakbloom" command. It talks to the same Oakbloom Core as the window
// (and starts it when it does not run), in a chat of the kind "This computer": what the model wants to run is run here, in
// this terminal and this folder, as you, after your yes. So "sudo" asks for your password itself, on this terminal, and it
// also works when the desktop does not start. No packages.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const platform = require('./lib/platform');
const WIN = platform.WIN;
const { WRAP, visible } = require('./lib/computer');
const { makeText: termText } = require('./lib/termtext');

const ROOT = process.env.OAK_ROOT || (WIN ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Oakbloom2') : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'oakbloom'));
const PORT = Number(process.env.OAK_PORT) || 3090;
// ---------- the screen ----------
const out = process.stdout, tty = !!out.isTTY, color = tty && !process.env.NO_COLOR;
const plain = process.env.TERM === 'linux';                                       // the text console has few signs
const old = WIN && !process.env.WT_SESSION && !process.env.TERM_PROGRAM;           // Windows' older console: its letters have no flowers
const SIGN = plain ? { step: '*', ok: 'ok', bad: 'x', warn: '!' } : { step: '●', ok: '✓', bad: '✗', warn: '⚠' };
// The sign that something goes on: a small flower that opens and closes.
const BLOOM = plain ? ['.', 'o', 'O', 'o'] : old ? ['·', '•', '●', '•'] : ['·', '✢', '✤', '✿', '❀', '✿', '✤', '✢'];
// Oakbloom's green, one that can be read on a light and on a dark terminal, as far as this terminal has it.
const GREEN = /truecolor|24bit/.test(process.env.COLORTERM || '') || process.env.WT_SESSION ? '38;2;63;143;102' : /256/.test(process.env.TERM || '') ? '38;5;29' : 32;
const paint = (n, s) => (color ? `\x1b[${n}m${s}\x1b[0m` : s);
const dim = s => paint(2, s), bold = s => paint(1, s), green = s => paint(GREEN, s), red = s => paint(31, s), yellow = s => paint(33, s);
// Text from the model, from commands and from web pages never controls the terminal: no escape codes, nothing hidden.
const safe = s => String(s == null ? '' : s).replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|.)?/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '');
let atStart = true, statusOn = false, step = 0, now = null;                                // now: what the grey line says, since when
function clearStatus() { if (now) { clearInterval(now.tick); now = null; } if (statusOn) { out.write('\r\x1b[2K\x1b[?25h'); statusOn = false; } }
out.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });               // `oakbloom log | head`: the reader has what it wanted
process.on('exit', () => { if (statusOn) out.write('\r\x1b[2K\x1b[?25h'); });                // the cursor is hidden only while the line moves
function status(t) {
  if (!tty || !atStart || (now && now.t === t)) return;
  clearStatus(); if (!t) return;
  const s = { t, at: Date.now() }; now = s;
  const draw = () => {
    const n = Math.round((Date.now() - s.at) / 1000), text = safe(t).trim().replace(/\n/g, ' ') + (n >= 3 ? ` ${span(n)}` : '') + (n >= 8 && answering ? ' · Ctrl+C stops' : '');
    const sign = color ? green(BLOOM[step++ % BLOOM.length]) : BLOOM[0];
    out.write((statusOn ? '\r' : '\x1b[?25l') + `${sign} ${dim(text.slice(0, Math.max(10, (out.columns || 80) - 3)))}\x1b[K`); statusOn = true;
  };
  draw(); s.tick = setInterval(draw, color ? 160 : 1000); s.tick.unref();
}
// The same line with another text, such as a download's progress: no seconds are counted there.
function show(t) { if (!tty || !atStart) return; clearStatus(); out.write(dim(safe(t).slice(0, Math.max(10, (out.columns || 80) - 1)))); statusOn = true; }
function write(s) { if (!s) return; clearStatus(); out.write(s); atStart = s.endsWith('\n'); }
// What a command writes, behind a thin line, so it stands apart from what the model says.
const EDGE = plain ? '|' : '│', LAST = plain ? '`' : '└';
function output(d) {
  let first = atStart;
  write(safe(d).replace(/[^\n]*\n|[^\n]+$/g, l => { const s = (first ? dim(`  ${EDGE} `) : '') + dim(l.replace('\n', '')) + (l.endsWith('\n') ? '\n' : ''); first = l.endsWith('\n'); return s; }));
}
function line(s = '') { if (!atStart) write('\n'); write(s + '\n'); }

// ---------- the help (2.199) ----------
// Two of them: in a chat what can be typed there, outside it the commands. Commands in green, what they do beside them, and
// what does not fit goes on under itself. A row is [command, what it does], or a text of its own.
const CHAT_HELP = [
  ['In this chat',
    ['/new', 'start a new chat'],
    ['/chats', 'go back to an earlier chat'],
    ['/model', 'see the models and choose another one'],
    ['/think less', 'think less before it answers; also more, off or default'],
    ['/log', 'show what was changed on this computer'],
    ['/exit', 'leave (or Ctrl+D)']],
  ['Keys',
    ['y  n', 'yes or no, when it asks before a change'],
    ['a', 'allow all file changes in this folder, or this command every time, in this chat'],
    ['Ctrl+C', 'stop the answer, or the command that is running']],
  ['Good to know',
    'What only looks runs at once. What changes something is shown first and waits for your yes.',
    'Name a file and it is read: documents and pictures too.',
    'What the AGENTS.md (or CLAUDE.md) of this folder says is followed.'],
  ['', 'Commands outside the chat, such as programs and update: oakbloom --help'],
];
const HELP = [
  ['Chat',
    ['oakbloom', 'start a new chat'],
    ['oakbloom "my wifi is slow"', 'start with a question'],
    ['oakbloom -c', 'go on with the last chat, after a restart for example'],
    ['oakbloom -r', 'choose an earlier chat to go on with'],
    ['oakbloom -p "a question"', 'only the answer, for scripts; it changes nothing'],
    ['some-command | oakbloom "what does this mean?"', 'ask about what a command says']],
  ['Set up',
    ['oakbloom setup', 'get the engine and a model that fits this computer'],
    ['oakbloom model', 'see the models and choose another one'],
    ['oakbloom programs', 'see the programs the model can use (MCP)'],
    ['oakbloom programs add NAME COMMAND', 'add one; remove NAME takes it away']],
  ['Oakbloom itself',
    ['oakbloom log', 'show what was changed on this computer'],
    ['oakbloom window', 'open the window, or add it when only the terminal part is installed'],
    ['oakbloom picture', 'save a picture of Oakbloom\'s open window and say where it is'],
    ['oakbloom update', 'get the newest Oakbloom'],
    ['oakbloom stop', 'stop Oakbloom and free its memory'],
    ['oakbloom uninstall', 'remove Oakbloom; it asks what else should go']],
  ['', 'In a chat, /help shows what you can type there.'],
];
function wrap(t, w) {
  const rows = ['']; for (const x of t.split(' ')) { const r = rows[rows.length - 1]; if (r && r.length + 1 + x.length > w) rows.push(x); else rows[rows.length - 1] = r ? `${r} ${x}` : x; }
  return rows;
}
function help(parts) {
  const wide = Math.min(out.columns || 100, 100) - 1, col = Math.min(28, 2 + Math.max(...parts.flatMap(p => p.slice(1)).map(r => (Array.isArray(r) && r[0].length <= 26 ? r[0].length : 0))));
  parts.forEach(([title, ...rows], i) => {
    if (i) line(); if (title) line(bold(title));
    for (const r of rows) {
      if (!Array.isArray(r)) { wrap(r, wide - 2).forEach(t => line(`  ${title ? t : dim(t)}`)); continue; }
      const long = r[0].length > col - 2, text = wrap(r[1], Math.max(20, wide - 2 - col));        // a long command has its text on the next line
      if (long) line(`  ${green(r[0])}`);
      text.forEach((t, n) => line(`  ${n || long ? ' '.repeat(col) : green(r[0]) + ' '.repeat(col - r[0].length)}${t}`));
    }
  });
}

// ---------- the tab's name (2.199) ----------
// "Oakbloom" and the folder, while a chat is open; what stood there comes back afterwards, where the terminal can do that.
// (On Linux the starter in ~/.local/bin stays in front, since Ptyxis shows the command line of any other program after it.)
function nameTab() {
  if (!tty || plain) return;
  const t = `Oakbloom - ${safe(process.cwd().replace(os.homedir(), '~')).replace(/\s+/g, ' ')}`;
  if (WIN) { const was = process.title; process.title = t; process.on('exit', () => { process.title = was; }); return; }
  out.write(`\x1b[22;0t\x1b]0;${t}\x07`); process.on('exit', () => out.write('\x1b]0;\x07\x1b[23;0t'));
}

// The model's Markdown as it comes (lib/termtext.js, 2.201).
const makeText = () => { const t = termText({ write, columns: () => (tty ? out.columns || 80 : 0), color, green: GREEN, plain, wait: status }); return { add: s => t.add(safe(s)), end: t.end }; };

// ---------- the Core ----------
const key = () => { try { return fs.readFileSync(process.env.OAK_KEY_FILE || path.join(ROOT, 'core.key'), 'utf8').trim(); } catch { return ''; } };
function request(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { 'X-Oak-Key': key(), ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, resolve);
    req.on('error', reject); req.end(data);
  });
}
const textOf = res => new Promise((ok, no) => { let s = ''; res.setEncoding('utf8').on('data', d => { s += d; }).on('end', () => ok(s)).on('error', no); });
async function json(method, p, body) {
  const res = await request(method, p, body), t = await textOf(res);
  let j = {}; try { j = JSON.parse(t); } catch { /* said below */ }
  if (res.statusCode >= 400) throw new Error(j.error || `Oakbloom answered with ${res.statusCode}`);
  return j;
}
const up = async () => { try { await json('GET', '/api/settings'); return true; } catch { return false; } };
async function connect() {
  if (await up()) return;
  const start = path.join(ROOT, 'app', WIN ? 'start.ps1' : 'start.sh');
  if (!fs.existsSync(start)) throw new Error('Oakbloom is not installed here. Start it once from its folder' + (WIN ? '.' : ': sh linux/start.sh'));
  status('Starting Oakbloom…');
  // Windows: what start.ps1 says goes to a file. Through a pipe this would wait for the Core it starts, which holds the other end.
  const said = path.join(os.tmpdir(), `oakbloom-start-${process.pid}.txt`), fd = WIN ? fs.openSync(said, 'w') : 'pipe';
  const r = WIN ? spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', start, '-Quiet', '-NoWindow', '-NoFailBox', '-Port', String(PORT)], { windowsHide: true, stdio: ['ignore', 'ignore', fd] })
    : spawnSync('sh', [start, '--quiet', '--no-window', '--no-dialog', '--port', String(PORT)], { encoding: 'utf8', stdio: ['ignore', 'ignore', fd] });
  let why = r.stderr; if (WIN) { fs.closeSync(fd); try { why = fs.readFileSync(said, 'utf8'); fs.rmSync(said, { force: true }); } catch { /* the Core holds it */ } }
  if (r.status !== 0 || !(await up())) throw new Error(safe(why).trim() || 'Oakbloom did not start.');
  clearStatus();
}
// Says "still here", so Oakbloom does not stop while this terminal is open.
let present = null;
async function stay() { try { const r = await request('GET', '/api/presence'); present = r; r.resume(); r.on('close', () => { if (present === r) present = null; }); r.on('error', () => {}); } catch { /* the next question says it */ } }

// ---------- the keyboard ----------
// Closed while an answer is written and while a command runs, so that sudo gets the password and nothing else does.
let keys = process.stdin.isTTY ? process.stdin : null;
const history = [];
function ask(prompt) {
  return new Promise(resolve => {
    clearStatus();
    const rl = readline.createInterface({ input: keys, output: out, terminal: true, history: [...history], historySize: 200 });
    const got = []; let timer = null;
    const gone = () => { out.write('\n'); done(null); };                            // only this one is removed: Node's own takes the keyboard back
    const done = v => { clearTimeout(timer); rl.removeListener('close', gone); rl.close(); keys.pause(); atStart = true; resolve(v); };
    rl.on('line', l => { got.push(l); clearTimeout(timer); timer = setTimeout(() => { const t = got.join('\n'); if (t.trim()) history.unshift(got[0]); done(t); }, 40); });   // pasted lines come together
    rl.on('SIGINT', () => { if (rl.line) { out.write('^C\n'); done(''); } else { out.write('\n'); done(null); } });
    rl.on('close', gone);
    rl.setPrompt(prompt); rl.prompt();
  });
}
// One key: y or n. What was typed before the question stood there does not count.
let asking = null;
// Windows: the keyboard stays open, key by key, for the whole answer (a console that is switched to and fro loses keys).
// Commands have a console of their own there, so nothing else needs it. Ctrl+C then comes as a key.
let whole = false;
const ctrlC = d => { if (!asking && String(d).includes('\x03')) process.emit('SIGINT'); };
function openKeys() { if (!WIN || !keys || whole) return; whole = true; keys.setRawMode(true); keys.resume(); keys.on('data', ctrlC); }
function closeKeys() { if (!whole) return; whole = false; keys.removeListener('data', ctrlC); keys.pause(); keys.setRawMode(false); }
function yesNo(prompt, all) {
  return new Promise(resolve => {
    let open = false;
    if (!whole) { keys.setRawMode(true); keys.resume(); }
    const done = v => { asking = null; keys.removeListener('data', on); if (!whole) { keys.setRawMode(false); keys.pause(); } out.write((v === 'all' ? 'a' : v ? 'y' : 'n') + '\n'); atStart = true; resolve(v); };
    const on = d => {
      const s = String(d);
      if (s.includes('\x03')) { if (!open) { open = true; out.write(prompt); } done(false); return void stopAnswer(); }
      if (!open || s.length !== 1) return;                                       // pasted text is no answer
      if (all && /[aA]/.test(s)) done('all'); else if (/[yYjJ]/.test(s)) done(true); else if (/[nN\r\n\x1b]/.test(s)) done(false);
    };
    asking = { cancel: () => done(false) };
    keys.on('data', on);
    setTimeout(() => { if (asking) { open = true; clearStatus(); out.write(prompt); } }, 150);
  });
}

// ---------- running a command here ----------
let job = null;
// On Windows the command has a console of its own, so Ctrl+C here does not reach it: it is ended (see lib/computerwin.js).
function runWindows(ev) {
  let text = '';
  const r = require('./lib/computerwin').run({ command: ev.command, cwd: ev.cwd, admin: ev.admin, onAsk: t => status(t), onText: d => {
    text += d; if (text.length > 400000) text = text.slice(0, 20000) + '\n…\n' + text.slice(-200000);
    if (!ev.looks) output(d.replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
  } });
  const timer = setTimeout(() => r.end('stopped at the time limit'), ev.secs * 1000);
  job = { id: ev.id, end: r.end, hit: () => r.end('stopped by the user with Ctrl+C') };
  return r.done.then(x => { clearTimeout(timer); job = null; clearStatus(); if (!atStart) write('\n'); return { id: ev.id, code: x.code, out: text, why: x.why, cwd: x.cwd }; });
}
function runHere(ev) {
  if (WIN) return runWindows(ev);
  return new Promise(resolve => {
    const at = path.join(os.tmpdir(), `oakbloom-pwd-${crypto.randomBytes(8).toString('hex')}`);
    const env = { ...process.env, OAKBLOOM_CHAT: chat || '', OAK_CWD: ev.cwd, OAK_PWD: at, LC_ALL: 'C.UTF-8', NO_COLOR: '1', PAGER: 'cat', SYSTEMD_PAGER: 'cat', GIT_PAGER: 'cat' };
    for (const k of ['OAK_KEY_FILE', 'OAK_ROOT', 'OAK_PORT', 'OAK_TOKEN']) delete env[k];
    // In this terminal's own group: Ctrl+C reaches it, and sudo can ask here.
    const c = spawn('bash', ['-c', WRAP, 'oakbloom', ev.command], { cwd: fs.existsSync(ev.cwd) ? ev.cwd : os.homedir(), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '', why = '', over = false;
    const CAP = 400000;
    const take = d => { text += d; if (text.length > CAP) text = text.slice(0, 20000) + '\n…\n' + text.slice(-CAP / 2); if (!ev.looks) output(d.replace(/\r(?!\n)/g, '\n')); };
    c.stdout.setEncoding('utf8').on('data', take); c.stderr.setEncoding('utf8').on('data', take);
    const finish = code => {
      if (over) return; over = true; clearTimeout(timer); job = null; if (!atStart) write('\n');
      let cwd = ev.cwd; try { cwd = fs.readFileSync(at, 'utf8').trim() || cwd; fs.rmSync(at, { force: true }); } catch { /* it was stopped */ }
      resolve({ id: ev.id, code, out: text, why, cwd });
    };
    const end = reason => {
      why = reason; const all = platform.children(c.pid);
      for (const p of [...all.reverse(), c.pid]) { try { process.kill(p, 'SIGTERM'); } catch { /* the administrator's, or gone */ } }
      setTimeout(() => { for (const p of [...all, c.pid]) { try { process.kill(p, 'SIGKILL'); } catch { /* as above */ } } if (all.some(platform.alive)) why += ', but the part with administrator rights goes on until it is finished'; finish(124); }, 1500);
    };
    const timer = setTimeout(() => end('stopped at the time limit'), ev.secs * 1000);
    job = { id: ev.id, end, hit: () => { why = why || 'stopped by the user with Ctrl+C'; } };
    c.on('error', e => { text += e.message; finish(-1); });
    c.on('exit', (code, sig) => setTimeout(() => finish(code === null ? 128 + (os.constants.signals[sig] || 0) : code), 150));
  });
}

// ---------- an answer ----------
let chat = null, answering = false, hits = 0, stopAsked = false;
function stopAnswer() { if (!answering || stopAsked) return; stopAsked = true; json('POST', `/api/chats/${chat}/stop`, {}).catch(() => {}); }
process.on('SIGINT', () => {
  if (job && !hits++) return job.hit();                                             // the command got it too
  if (answering) return stopAnswer();
  clearStatus(); process.exit(130);
});

async function approve(ev) {
  const top = plain ? '+' : '╭', low = plain ? '`' : '╰', row = t => line(`${yellow(EDGE)} ${t}`);
  line();
  line(`${yellow(top)} ${bold(yellow(safe(ev.title || (ev.connector ? `Allow ${ev.connector} to do this?` : 'Allow this?'))))}`);
  if (!ev.computer) { row(safe(ev.label || ev.tool)); const a = ev.details || JSON.stringify(ev.args || {}, null, 1), rows = a.length > 2 ? a.split('\n') : []; rows.slice(0, 200).forEach(r => row(visible(r))); if (rows.length > 200) row(`… and ${rows.length - 200} more lines, not shown here`); }   // one of the user's added programs
  if (ev.why) row(`Why: ${visible(ev.why)}`);
  if (ev.file) row(bold(ev.file));
  const rows = String(ev.detail || '').split('\n').map(visible);
  const show = r => row(ev.diff && r[0] === '-' ? red(r) : ev.diff && r[0] === '+' ? green(r) : r);
  // A command is always shown whole; a long new file only its start and end.
  if (!ev.file || rows.length <= 60) rows.forEach(show);
  else { rows.slice(0, 45).forEach(show); row(dim(`… ${rows.length - 55} more lines …`)); rows.slice(-10).forEach(show); }
  if (ev.note) row(dim(safe(ev.note)));
  for (const w of ev.warn || []) row(yellow(`${SIGN.warn} ${w}`));
  if (!keys) { line(`${yellow(low)} ${red('Not done: there is no keyboard here to say yes on.')}`); return 'deny'; }
  if (ev.all) row(dim(`a = yes to every file change in ${safe(ev.all)}, in this chat`));
  if (ev.each) row(dim('a = yes to this command every time in this chat, also when the scripts it runs change'));
  const more = !!(ev.all || ev.each), v = await yesNo(`${yellow(low)} Allow it? ${more ? '[y/n/a]' : '[y/n]'} `, more);
  return v === 'all' ? 'chat' : v ? 'once' : 'deny';
}

// ---------- the start screen ----------
// Oakbloom's logo, two points of it in each letter: the flower, and in it the oak, which is left open where the terminal
// has too few colours for it.
const LOGO = `
...###...
##.###.##
###ooo###
.##ooo##.
.###o###.
.##...##.`.trim().split('\n');
const RICH = String(GREEN).startsWith('38;2'), CREAM = '246;241;226', LEAF = '63;143;102';
function logo(size = 99) {
  const at = (x, y) => (Math.hypot(x - 4, y - 2.5) > size || LOGO[y][x] === '.' ? '' : LOGO[y][x] === '#' ? LEAF : color && RICH ? CREAM : '');
  return LOGO.filter((_, y) => y % 2 === 0).map((l, i) => [...l].map((_, x) => {
    const a = at(x, 2 * i), b = at(x, 2 * i + 1);
    if (!color || !RICH) return green(' ▄▀█'[2 * !!a + !!b]);
    return a && b ? (a === b ? paint(`38;2;${a}`, '█') : paint(`38;2;${a};48;2;${b}`, '▀')) : a ? paint(`38;2;${a}`, '▀') : b ? paint(`38;2;${b}`, '▄') : ' ';
  }).join(''));
}
async function welcome(name) {
  const place = process.cwd().replace(os.homedir(), '~'), hello = `${bold(green('Oakbloom AI'))} ${dim(VERSION())}`, wide = out.columns || 80;
  if (!tty || wide < 68 || (out.rows || 24) < 12) { line(`${hello} ${dim(name)}`); return line(dim(wide < 66 ? 'It asks before it changes anything.\n/help for more, /exit leaves.' : 'It asks before it changes anything. /help for more, /exit leaves.')); }
  const text = [hello, `${name} ${dim('on this computer')}`, dim(place.length > wide - 16 ? `…${place.slice(17 - wide)}` : place)];
  const draw = size => logo(size).map((l, i) => `  ${l}   ${text[i]}\x1b[K\n`).join('');
  line();
  if (color) { out.write('\x1b[?25l'); for (let r = 0.5; r < 4.5; r += 0.8) { out.write(draw(r)); await new Promise(ok => setTimeout(ok, 45)); out.write(`\x1b[${LOGO.length / 2}A\r`); } }   // it opens, in a third of a second
  out.write(draw() + (color ? '\x1b[?25h' : ''));
  line(); line(dim('  It asks before it changes anything. /help for more, /exit leaves.'));
}

let only = false;                                                                 // -p: the answer and nothing else, for scripts
async function answer(content, first) {
  const res = await request('POST', `/api/chats/${chat}/messages`, { content, computer: true, terminal: first ? { cwd: process.cwd() } : {} });
  if (res.statusCode !== 200) { let e; try { e = JSON.parse(await textOf(res)).error; } catch { /* below */ } throw new Error(e || `Oakbloom answered with ${res.statusCode}`); }
  answering = true; stopAsked = false; hits = 0; openKeys();
  const text = makeText(), labels = new Map(); let failed = false, inText = false;
  const endText = () => { if (inText) { text.end(); line(); inText = false; } };
  // What a step does is said when it starts. When it is asked about first, the question says it.
  let held = '', steps = 0, stats = null; const began = Date.now(), say = () => { if (held) { const m = /^([^:]{1,30}:) (.+)$/s.exec(safe(held)); line(`${green(SIGN.step)} ${m ? `${bold(m[1])} ${m[2]}` : bold(safe(held))}`); } held = ''; };
  let whole = '';
  const quiet = async ev => {
    if (ev.type === 'text') whole += ev.text;
    else if (ev.type === 'mended') whole = ev.text;
    else if (ev.type === 'discard' || (ev.type === 'step' && ev.status === 'running')) whole = '';      // what is said before a step is not the answer
    else if (ev.type === 'approve') await json('POST', `/api/chats/${chat}/approve`, { call: ev.id, choice: 'deny' });
    else if (ev.type === 'exec') await json('POST', `/api/chats/${chat}/exec`, await runHere(ev));
    else if (ev.type === 'error') { failed = true; process.stderr.write(safe(ev.message) + '\n'); }
  };
  const handle = async ev => {
    if (only) return quiet(ev);
    if (ev.type === 'approve') held = ''; else if (ev.type !== 'step') say();
    if (ev.type === 'text') { if (!inText) { line(); inText = true; } text.add(ev.text); }
    else if (ev.type === 'thinking') { if (!inText) status('Thinking…'); }
    else if (ev.type === 'status') { endText(); status(ev.text); }
    else if (ev.type === 'round') { endText(); status('Thinking…'); }
    else if (ev.type === 'discard') { endText(); line(dim('(starting this part again)')); }
    else if (ev.type === 'mended') {
      // What is on the screen stays there: a translated answer and a line written again are shown in full under it (2.224), a number as before.
      endText(); const whole = ev.numbers.some(n => n.all), lines = ev.numbers.filter(n => n.line), few = ev.numbers.filter(n => !n.line && !n.all);
      if (whole) { line(dim('(the answer in your language:)')); line(); inText = true; text.add(ev.text); endText(); }
      else { if (few.length) line(dim(`(copied wrong above: ${few.map(n => `${n.was} should be ${n.now}`).join(', ')})`)); for (const n of lines) line(dim(`(put right: ${safe(n.line)})`)); }
    }
    else if (ev.type === 'approve') { endText(); const choice = await approve(ev); await json('POST', `/api/chats/${chat}/approve`, { call: ev.id, choice }).catch(() => {}); }
    else if (ev.type === 'exec') { hits = 0; if (ev.looks) status('Running…'); const r = await runHere(ev); await json('POST', `/api/chats/${chat}/exec`, r).catch(() => {}); }
    else if (ev.type === 'step') {
      if (ev.status === 'running') { endText(); if (ev.label && !labels.has(ev.id)) { labels.set(ev.id, ev.label); held = ev.label; } }
      else { say(); steps++; line(`  ${dim(LAST)} ${/^part of it failed/.test(ev.summary) ? yellow(SIGN.warn) : ev.status === 'done' && ev.summary !== 'not allowed by you' ? green(SIGN.ok) : red(SIGN.bad)} ${dim(safe(ev.summary || ev.status))}`); const f = ev.status === 'done' && (ev.saved || (ev.name === 'create_document' && ev.file)); if (f) line(`    ${dim('Saved:')} ${safe(f)}`); }
    }
    else if (ev.type === 'error') { endText(); failed = true; line(red(safe(ev.message))); }
    else if (ev.type === 'stopped') { endText(); line(dim('Stopped.')); }
    else if (ev.type === 'answered') endText();
    else if (ev.type === 'done') stats = ev.stats;
  };
  // One event after the other, but a stop comes through while a command runs or a question waits.
  let queue = Promise.resolve(), buf = '';
  await new Promise((ok, no) => {
    res.setEncoding('utf8');
    res.on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!l.startsWith('data: ')) continue;
        const ev = JSON.parse(l.slice(6));
        if (ev.type === 'exec-stop') { if (job && job.id === ev.id) job.end('stopped'); continue; }
        if (ev.type === 'approved') { if (asking) asking.cancel(); continue; }   // answered in the window, or stopped
        queue = queue.then(() => handle(ev)).catch(e => line(red(e.message)));
      }
    });
    res.on('end', ok); res.on('error', no); res.on('aborted', () => no(new Error('Oakbloom stopped in the middle of the answer.')));
  }).finally(() => queue).finally(() => { endText(); clearStatus(); answering = false; closeKeys(); });
  if (!only && tty && !failed && !stopAsked) line(dim([span((Date.now() - began) / 1000), steps && `${steps} step${steps > 1 ? 's' : ''}`, stats && stats.tokensPerSecond && `${Math.round(stats.tokensPerSecond)} tokens/s`].filter(Boolean).join(' · ')));
  if (only && whole.trim()) out.write(safe(whole).trim() + '\n');
  return !failed;
}

// ---------- the engine, the model, a newer Oakbloom (2.175) ----------
const GB = 1e9, size = b => (b >= 10 * GB ? `${Math.round(b / GB)} GB` : b >= 0.1 * GB ? `${(b / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const memory = b => `${Math.round(b / 1024 ** 3)} GB`;
const span = s => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : s >= 90 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`);
// One of the Core's setup jobs, with its progress on the grey line. Ctrl+C ends this program and the job with it.
async function work(title, p, body) {
  line(`${green(SIGN.step)} ${title}`);
  const res = await request('POST', p, body);
  if (res.statusCode !== 200) { let e; try { e = JSON.parse(await textOf(res)).error; } catch { /* below */ } throw new Error(e || `Oakbloom answered with ${res.statusCode}`); }
  let buf = '', err = '', from = null;
  await new Promise((ok, no) => {
    res.setEncoding('utf8').on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!l.startsWith('data: ')) continue;
        const ev = JSON.parse(l.slice(6));
        if (ev.type === 'status') { from = null; status(`  ${ev.text}`); }
        else if (ev.type === 'progress' && ev.total) {
          if (!from || ev.total !== from.total || ev.done < from.done) from = { at: Date.now(), done: ev.done, total: ev.total };
          const secs = (Date.now() - from.at) / 1000, speed = secs > 4 ? (ev.done - from.done) / secs : 0;
          show(`  ${Math.floor(ev.done / ev.total * 100)} % of ${size(ev.total)}${speed ? `, ${size(speed)}/s, about ${span((ev.total - ev.done) / speed)} left` : ''}`);
        } else if (ev.type === 'error') err = ev.message;
      }
    });
    res.on('end', ok); res.on('error', no); res.on('aborted', () => no(new Error('Oakbloom stopped in the middle of it.')));
  }).finally(clearStatus);
  if (err) throw new Error(`${err}\nType oakbloom setup to go on where it stopped.`);
  line(`  ${green(SIGN.ok)} ${dim('done')}`);
}
// The models this computer has room for, its own choice first.
async function choices() {
  status('Looking at this computer…');
  const s = await json('GET', '/api/setup'); clearStatus();
  const h = s.hardware || {}, all = [s.model, ...(s.alts || [])].filter(Boolean), auto = all.find(m => m.auto) || s.model;
  if (!h.error) line(`This computer: ${h.gpu ? `${safe(h.gpu.vram ? h.gpu.name : h.gpu.name.replace(/^.*\[(.+)\]$/, '$1'))}${h.gpu.vram ? ` (${memory(h.gpu.vram)})` : ''}` : 'no separate graphics card'}, ${memory(h.ram)} memory`);
  // 2.218: an Nvidia card without its driver (lib/nvidia.js): the steps, before a small model is downloaded for want of it.
  if (h.waits && !h.error) {
    line(`${yellow('!')} ${bold(safe(h.waits.title))}. ${safe(h.waits.text)}`);
    h.waits.steps.forEach((x, i) => { line(`  ${i + 1}. ${safe(x.text.replace(/Open Terminal, paste/, 'Paste').replace(/Come back here and press “Check again”/, 'Type oakbloom setup again').replace(/^Open Oakbloom again\. It goes on by itself from here\./, 'Type oakbloom setup again.').replace(/open Terminal, paste/, 'paste').replace('and come back here', 'and type oakbloom setup again').replace(', in Terminal too', ''))}`); if (x.copy) line(`     ${x.copy}`); });
    line('');
  }
  return { s, h, auto, all, fit: all.filter(m => m.fits !== false || m.installed).sort((a, b) => (b === auto) - (a === auto)) };
}
async function pick(c, now) {
  c.fit.forEach((m, i) => {
    line(`  ${bold(String(i + 1))}  ${m.name}  ${dim(m.installed ? 'downloaded' : size(m.bytes))}${m === c.auto ? green('  best for this computer') : ''}${now && m.id === now ? '  in use' : now && (m.uncensored || {}).id === now ? '  in use, uncensored' : ''}`);
    if (m.blurb) line(dim(`     ${m.blurb}`));
  });
  if (!keys) return null;
  for (;;) {
    const a = await ask(`Which one? ${dim(now ? '(Enter: change nothing)' : '(Enter: 1)')} `);
    if (a === null || (now && !a.trim())) return null;
    const m = c.fit[(a.trim() ? Number(a) : 1) - 1];
    if (m) return m;
    line(`Type a number from 1 to ${c.fit.length}.`);
  }
}
// Gets what is missing: the engine, then the model. now: the model in use, when another one is to be chosen.
async function setUp({ yes = false, now = '' } = {}) {
  const c = await choices(), e = c.s.engine || {};
  if (!c.fit.length) throw new Error(`This computer is too small for Oakbloom's models. The smallest one needs ${(c.all.find(m => /E4B/.test(m.name)) || c.auto || {}).needs || 'more memory'}.`);
  const m = yes ? (c.fit.includes(c.auto) ? c.auto : c.fit[0]) : await pick(c, now);
  if (!m) { if (!now) line('Nothing was downloaded. Type oakbloom setup when you want to go on.'); return false; }
  const get = m.installed ? 0 : m.bytes, free = c.h.freeDisk, engineOk = e.installed && (e.verified || e.external);
  if (free && get > free - 2 * GB) throw new Error(`Not enough room on the disk: ${m.name} needs ${size(get)}, and ${size(free)} is free.`);
  if (get || !engineOk) line(dim(`Downloads ${[engineOk ? '' : 'the engine (llama.cpp, from llama.app)', get ? `${m.name} (${size(get)}, from Hugging Face)` : ''].filter(Boolean).join(' and ')}. Ctrl+C stops it; oakbloom setup goes on later.`));
  if (!engineOk) await work('The engine', '/api/setup/install-engine', {});
  if (!m.installed) await work(m.name, '/api/setup/model', { id: m.id });
  await json('PUT', '/api/settings', { use: m.id, welcomed: true });
  line(`${m.name} is ready. ${now ? '' : 'Type oakbloom, or oakbloom "a question".'}`.trim());
  return true;
}
// The newest release, found and downloaded by the Core.
async function update() {
  const st = await json('GET', '/api/update'), mine = st.current || st.version || VERSION(); status('Looking for a newer Oakbloom…');
  const g = (await json('POST', '/api/update/github/check')).last || {}, next = g.version;
  if (g.error) throw new Error(g.error);
  if (!g.newer) return line(next ? `Oakbloom ${mine} is the newest version.` : g.message || 'GitHub has no Oakbloom release yet.');
  status(`Downloading Oakbloom ${next}…`); await json('POST', '/api/update/github/download');
  status(`Updating to Oakbloom ${next}…`);
  const result = path.join(ROOT, 'update', 'result.json'), progress = path.join(ROOT, 'update', 'progress.txt'), began = Date.now();
  await json('POST', '/api/update/apply');
  for (;;) {
    await new Promise(ok => setTimeout(ok, 1000));
    let r = null; try { if (fs.statSync(result).mtimeMs >= began - 1000) r = JSON.parse(fs.readFileSync(result, 'utf8')); } catch { /* not finished, or the new Core has read it */ }
    if (r && !r.ok) throw new Error(r.message || 'The update did not work. Oakbloom is as it was.');
    // The new Core may answer before the updater has seen it, and an update started then makes the updater put the old version back: wait for its "Done".
    let done = false; try { done = fs.statSync(progress).mtimeMs >= began - 1000 && /\bDone\s*$/.test(fs.readFileSync(progress, 'utf8')); } catch { /* not started yet */ }
    if (done && ((r && r.ok) || (VERSION() === next && await up()))) { clearStatus(); return line(`Updated to Oakbloom ${next}.`); }
    if (Date.now() - began > 240000) throw new Error(`The update takes too long. See ${progress}`);
  }
}
// 2.180: a picture of Oakbloom's own window, for whoever helps from this terminal. Made by the window itself (window.js), on
// Windows by picture.ps1. One file, replaced each time. The model has no tool for it and reads nothing about it.
async function picture() {
  const file = path.join(ROOT, 'window-picture.png'), old = path.join(ROOT, 'window-picture-old.png'), bus = `/run/user/${WIN ? '' : process.getuid()}/bus`, env = { ...process.env };
  for (const f of [file, old]) fs.rmSync(f, { force: true });
  if (!WIN && !env.DBUS_SESSION_BUS_ADDRESS && fs.existsSync(bus)) env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${bus}`;   // over ssh, for example
  const r = WIN ? spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'picture.ps1'), '-Root', ROOT, '-File', file], { encoding: 'utf8', windowsHide: true, timeout: 30000 })
    : spawnSync('gdbus', ['call', '--session', '--timeout', '10', '--dest', 'ai.oakbloom.Oakbloom', '--object-path', '/ai/oakbloom/Oakbloom', '--method', 'org.gtk.Actions.Activate', 'picture', '[]', '{}'], { env, encoding: 'utf8' });
  for (let i = 0; r.status === 0 && i < 50 && !fs.existsSync(file) && !fs.existsSync(old); i++) await new Promise(ok => setTimeout(ok, 200));
  if (fs.existsSync(file)) return line(file);
  if (fs.existsSync(old)) return line(`${old}\nThe window is minimized or fully covered, so this is how it looked when it was last seen. It may have changed since.`);
  const why = safe(r.stderr || (r.error && r.error.message) || '').trim();
  if (WIN ? r.status === 3 : /ServiceUnknown|NameHasNoOwner/.test(why)) throw new Error('Oakbloom\'s own window is not open, so there is nothing to take a picture of.');
  throw new Error(`The picture was not made. ${why.split('\n')[0] || `See ${path.join(ROOT, 'logs', 'window.log')}`}`);
}
const VERSION = () => { try { return /^const VERSION = '([^']+)';$/m.exec(fs.readFileSync(path.join(__dirname, 'core.js'), 'utf8'))[1]; } catch { return ''; } };

// An earlier chat of this kind, chosen from the newest ones. Gives false when there is none, or none was chosen.
async function earlier(n = 15) {
  const c = (await json('GET', '/api/chats')).filter(x => x.place === 'computer' && x.id !== chat).sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, n);
  if (!c.length) { line(dim('There is no earlier chat.')); return false; }
  c.forEach((x, i) => line(`  ${bold(String(i + 1).padStart(2))}  ${safe(x.title)}  ${dim(new Date(String(x.updated).replace(' ', 'T') + 'Z').toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }))}`));
  for (;;) {
    const a = keys && await ask(`Which one? ${dim('(Enter: none)')} `);
    if (!a || !a.trim()) return false;
    const x = c[Number(a) - 1];
    if (x) { chat = x.id; line(dim(`Going on with: ${safe(x.title)}`)); return true; }
    line(`Type a number from 1 to ${c.length}.`);
  }
}
async function newChat() { chat = (await json('POST', '/api/chats', {})).id; await json('PATCH', `/api/chats/${chat}`, { computer: true }); }
// The programs that give the model more tools (MCP servers), as in Setup → Tools & programs.
async function programs([what, name, ...cmd]) {
  const list = (await json('GET', '/api/connectors')).connectors, find = () => list.find(c => c.name.toLowerCase() === String(name || '').toLowerCase());
  if (!what) {
    if (!list.length) return line('No programs yet. Add one: oakbloom programs add NAME COMMAND [its options]');
    return list.forEach(c => line(`  ${c.enabled === false ? dim('off') : green(SIGN.ok)} ${bold(safe(c.name))}  ${dim(safe([c.command, ...(c.args || [])].join(' ')))}`));
  }
  if (what === 'add' && name && cmd.length) {
    const c = (await json('POST', '/api/connectors', { name, command: cmd[0], args: cmd.slice(1), cwd: process.cwd() })).connector;
    status(`Starting ${name}…`); const t = await json('POST', '/api/connectors/test', { id: c.id }); clearStatus();
    if (t.ok === false || t.error) { await json('DELETE', `/api/connectors/${c.id}`); throw new Error(`${name} did not start, so it was not added: ${safe(t.error || 'no answer')}`); }
    return line(`${name} is added${(t.tools || []).length ? `, with ${t.tools.length} tools` : ''}. Name it in a question and the model uses it; it asks you before it changes something.`);
  }
  if (what === 'remove' && name && !cmd.length) { const c = find(); if (!c) throw new Error(`There is no program called ${name}.`); await json('DELETE', `/api/connectors/${c.id}`); return line(`${c.name} is removed from the list. The program itself is still on the computer.`); }
  line('oakbloom programs, oakbloom programs add NAME COMMAND [its options], or oakbloom programs remove NAME'); process.exitCode = 2;
}
async function showLog() {
  const c = await json('GET', '/api/computer');
  if (!c.changes) return line('Nothing has been changed on this computer yet.');
  line(safe(fs.readFileSync(c.log, 'utf8')).trim()); line(); line(dim(`This list: ${c.log}`)); line(dim(`Copies of files from before a change: ${c.copies}`));
}

(async () => {
  const args = process.argv.slice(2);
  if (['-h', '--help', 'help'].includes(args[0])) return help(HELP);
  if (['-v', '--version', 'version'].includes(args[0]) && args.length === 1) return line(`Oakbloom ${VERSION()}`);
  if (args[0] === 'stop' && args.length === 1) { if (WIN) spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'app', 'stop.ps1')], { stdio: 'inherit' }); else spawnSync('sh', [path.join(ROOT, 'app', 'stop.sh')], { stdio: 'inherit' }); return; }
  if (args[0] === 'picture' && args.length === 1) return picture();
  let last = false, pick = false;
  for (;;) {
    if (/^(-c|--continue)$/.test(args[0])) last = true; else if (/^(-r|--resume)$/.test(args[0])) pick = true; else if (/^(-p|--print)$/.test(args[0])) only = true; else break;
    args.shift();
  }
  if (/^-./.test(args[0] || '')) { line(`There is no option ${args[0]}.\n`); help(HELP); process.exitCode = 2; return; }
  await connect();
  if (args[0] === 'log' && args.length === 1) return showLog();
  if (args[0] === 'setup' && (args.length === 1 || args[1] === '--yes')) { stay(); return void await setUp({ yes: args[1] === '--yes' }); }
  if (args[0] === 'model' && args.length === 1) { stay(); return void await setUp({ now: (await json('GET', '/api/models')).model }); }
  if (args[0] === 'programs' && (args.length === 1 || /^(add|remove)$/.test(args[1]))) { stay(); return programs(args.slice(1)); }
  if (args[0] === 'update' && args.length === 1) { stay(); return update(); }

  let q = args.join(' ').trim();
  if (!process.stdin.isTTY) {
    let piped = ''; try { piped = fs.readFileSync(0, 'utf8'); } catch { /* nothing */ }
    if (piped.trim()) q = `${q || 'What does this mean?'}\n\n\`\`\`\n${piped.length > 60000 ? piped.slice(0, 20000) + '\n…\n' + piped.slice(-40000) : piped}\n\`\`\``;
    try { keys = new (require('node:tty').ReadStream)(fs.openSync(WIN ? '\\\\.\\CONIN$' : '/dev/tty', WIN ? 'r+' : 'r')); keys.pause(); } catch { keys = null; }   // the yes still comes from the keyboard
    if (!q) return help(HELP);
  }
  if (only) { if (!q) { line('Give the question: oakbloom -p "a question"'); process.exitCode = 2; return; } keys = null; }
  stay();
  let m = await json('GET', '/api/models');
  for (let i = 0; i < 60 && !m.ok && m.starting; i++) { status('Starting the engine…'); await new Promise(ok => setTimeout(ok, 500)); m = await json('GET', '/api/models'); }
  clearStatus();
  if (m.notInstalled || (m.ok && !(m.models || []).some(x => x.id === m.model && !x.missing))) {
    if (!keys) throw new Error('The engine and a model are not here yet. Type oakbloom setup first.');
    line('Oakbloom needs an engine and a model first. They run on this computer.');
    if (!await setUp()) return;
    m = await json('GET', '/api/models');
  }
  if (last) { const c = (await json('GET', '/api/chats')).filter(x => x.place === 'computer').sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0]; if (c) { chat = c.id; line(dim(`Going on with: ${safe(c.title)}`)); } else line(dim('There is no earlier chat to go on with, so this is a new one.')); }
  if (pick && !await earlier()) return;
  if (!chat) await newChat();
  const name = ((m.label && m.label.name) || (/^unsloth\/Qwen4-/.test(m.model || '') ? 'Qwen 4' : String(m.model || '').replace(/^.*\//, '').replace(/-GGUF.*|:.*/i, ''))).slice(0, 60);
  if (keys && !only && process.stdin.isTTY) { nameTab(); await welcome(name); }
  let first = true;
  for (;;) {
    if (!q) {
      if (!keys || !process.stdin.isTTY) break;
      line(); line(dim((plain ? '-' : '─').repeat((out.columns || 80) - 1)));
      const l = await ask(`${bold(green('>'))} `);
      if (l === null) break;
      q = l.trim();
      if (!q) continue;
      if (/^\/(exit|quit|q)$/.test(q)) break;
      if (q === '/new') { await newChat(); first = true; line(dim('A new chat.')); q = ''; continue; }
      if (/^\/(chats|resume)$/.test(q)) { if (await earlier()) first = true; q = ''; continue; }
      const t = /^\/think(?:\s+(\w+))?$/.exec(q);
      if (t) {
        if (/^(less|more|off|default)$/.test(t[1])) { await json('PATCH', `/api/chats/${chat}`, { thinking: t[1] }); line(dim(`Thinking: ${t[1]}.`)); } else line('Type /think less, /think more, /think off or /think default.');
        q = ''; continue;
      }
      if (q === '/model') { try { await setUp({ now: (await json('GET', '/api/models')).model }); } catch (e) { line(red(e.message)); } q = ''; continue; }
      if (q === '/log') { await showLog(); q = ''; continue; }
      if (/^\/(help|\?)$/.test(q)) { line(); help(CHAT_HELP); q = ''; continue; }
      if (/^\/[a-z]+$/.test(q)) { line(`There is no ${q}. /help shows what there is.`); q = ''; continue; }
      line();
    }
    try {
      if (!(await up())) { await connect(); stay(); }                              // stopped or updated meanwhile
      if (!(await answer(q, first))) process.exitCode = 1;
      first = false;
    } catch (e) { line(red(e.message)); process.exitCode = 1; }
    q = '';
    if (keys) process.exitCode = 0;
  }
})().catch(e => { clearStatus(); line(red(e.message)); process.exitCode = 1; }).finally(() => { if (present) present.destroy(); if (keys) keys.pause(); setTimeout(() => process.exit(), 50); });
