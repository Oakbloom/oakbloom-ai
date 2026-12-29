// 2.188: fewer questions in "This computer" (one yes and one password for a whole install, a reason on every card, installs
// not counted as steps) and pages tried out before they are called done, behind a fence. Linux; the pages need a Chrome.
//   node test-setup/t188_ask_less_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't188-')), HOME = path.join(T, 'home'), BIN = path.join(T, 'bin'), LOG = path.join(T, 'ran');
for (const d of [HOME, BIN, path.join(HOME, 'game'), path.join(HOME, '.ssh')]) fs.mkdirSync(d, { recursive: true });
process.env.HOME = HOME; process.env.PATH = `${BIN}:${process.env.PATH}`; process.env.STAND_IN = T;
const put = (n, t) => { fs.writeFileSync(path.join(BIN, n), '#!/bin/bash\n' + t + '\n', { mode: 0o755 }); };
// A small Fedora: "blender" lacks two libraries, as on a real PC. pkexec counts the passwords.
put('pkexec', `echo password >> ${LOG}; while [ "\${1#-}" != "$1" ]; do [ "$1" = --user ] && shift; shift; done; exec "$@"`);
put('dnf', `case "$*" in
*repoquery*) for a in "$@"; do case "$a" in blender|oidn-libs) echo $a ;; '*nosuch*') echo nosuchlike; echo nosuchlike-devel ;; esac; done ;;
*provides*) echo oneTBB ;;
*install*) echo "dnf $*" >> ${LOG}; [ -n "$DNF_FAILS" ] && { echo "Error: no network"; exit 1; }; for a in "$@"; do touch "$STAND_IN/has-$(basename -- "$a")"; done; echo "Installing:   342 packages"; seq 1 400; echo Complete! ;; esac`);
put('rpm', `case "$1" in -q) shift; [ "$1" = --whatprovides ] && shift; [ -e "$STAND_IN/has-$1" ] ;; -ql) echo /usr/bin/env ;; esac`);
put('ldd', `for l in libtbb.so.12 libopenpgl.so.0; do [ -e "$STAND_IN/has-$l" ] && echo "	$l => /usr/lib64/$l (0x1)" || echo "	$l => not found"; done`);
const lib = path.join(__dirname, '..', 'app', 'core', 'lib');
const installs = require(path.join(lib, 'installs.js')), own = require(path.join(lib, 'ownpages.js')), preview = require(path.join(lib, 'preview.js')), agent = require(path.join(lib, 'agent.js')), { onlyLooks } = require(path.join(lib, 'readonly.js'));
const ran = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch { return ''; } }, fresh = () => { for (const f of fs.readdirSync(T)) if (/^(has-|ran)/.test(f)) fs.rmSync(path.join(T, f)); };
const passwords = () => (ran().match(/^password$/gm) || []).length;

async function chat(computer, script, o = {}) {
  const stored = [{ id: 1, role: 'user', content: o.ask || 'Make it', data: {} }], events = [], sent = []; let id = 1;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const llama = { streamChat: async ({ messages, tools }) => { sent.push({ messages, tools: tools.map(t => t.function.name) }); const n = script.length ? script.shift() : 'Done.';
    return { content: typeof n === 'string' ? n : n[2] || '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + sent.length, name: n[0], arguments: JSON.stringify(n[1]) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const tools = Object.assign(require(path.join(lib, 'tools.js')).makeTools({ web: true, workspace: computer }), { askUser: async () => (o.answer || (() => 'once'))(events[events.length - 1]) });
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm-30B', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: () => null, saveImage: () => ({ id: 'x' }) });
  return { stored, events, sent, cards: events.filter(e => e.type === 'approve'), last: stored[stored.length - 1].content, steps: stored.filter(r => r.role === 'tool') };
}

(async () => {
  // ---- which command is a plain install
  const p = c => { const r = installs.plain(c); return r && [r.names.join(' '), r.rest]; };
  assert.deepStrictEqual(p('sudo dnf install -y blender 2>&1 | tail -5 && blender --version'), ['blender', 'blender --version']);
  assert.deepStrictEqual(p("sudo dnf install -y /usr/lib64/libtbb.so.12 oidn-libs"), ['/usr/lib64/libtbb.so.12 oidn-libs', '']);
  for (const c of ['sudo dnf install -y /usr/lib64/../x', 'sudo dnf install -y /tmp/x', 'dnf install -y x', 'sudo dnf install -y x; rm y', 'sudo dnf install -y x --allowerasing', 'sudo dnf install -y $(x)', 'sudo dnf install -y `x`', 'sudo dnf install -y ./x.rpm', 'sudo dnf install -y https://x/y.rpm', 'sudo dnf remove x', 'sudo dnf install -y x > /etc/y', "sudo dnf install -y 'x y'", 'sudo dnf install -y x || rm y', 'sudo dnf install -y x & rm y']) assert.strictEqual(installs.plain(c), null, c);
  assert(!/blender/.test(installs.SCRIPT) && installs.commandFor({ names: ['blender'] }).endsWith("oakbloom 'blender'"));

  const C = require(path.join(lib, 'computer.js')), pc = C.make({ dataDir: path.join(T, 'data') });
  const forChat = (id, o = {}) => pc.forChat(id, { said: 'make a 3D tetris game with bricks made in Blender', ...o });

  // ---- the card's yes: Oakbloom installs, with the libraries, one password, no more cards; the model starts with the result
  const CMD = 'sudo dnf install -y blender';
  pc.expect('c', CMD);
  let r = await chat(forChat('c'), [['run_command', { command: CMD + ' 2>&1 | tail -5 && env --version', why: 'x' }], 'Blender is ready.']);
  assert.strictEqual(r.cards.length, 0, 'the card was the yes'); assert.strictEqual(passwords(), 1);
  assert(/dnf install -y blender\n/.test(ran()) && /--skip-unavailable \/usr\/lib64\/libopenpgl\.so\.0 \/usr\/lib64\/libtbb\.so\.12/.test(ran()), ran());
  assert(r.steps[0].data.args.command === CMD && /Installed: blender \(342 packages in all\)\. It lacked these libraries, so they were added too: libopenpgl\.so\.0 libtbb\.so\.12\./.test(r.steps[0].content), r.steps[0].content);
  assert(r.steps[0].content.length < 300, 'not the hundreds of lines'); assert(r.sent[0].messages.some(m => m.role === 'tool'), 'nothing was asked of the model before the install');
  assert(/Already installed: blender/.test(r.steps[1].content), 'the same install in other words is not run or asked again');
  // the model's own plain install: one card that says what it is
  fresh(); let w = forChat('d'), q = await w.question('run_command', { command: CMD });
  assert.strictEqual(q.title, 'Install blender?'); assert.strictEqual(q.detail, CMD); assert(/one password/.test(q.note));
  assert(!(await w.execute('run_command', { command: CMD })).ok && !passwords(), 'no yes, no install');
  process.env.DNF_FAILS = '1'; w.allow('run_command', { command: CMD }, q); r = await w.execute('run_command', { command: CMD }); delete process.env.DNF_FAILS;
  assert(!r.ok && /Exit code: 1/.test(r.text) && /no network/.test(r.text), r.text);
  // a name that is nowhere: said at once, nobody is asked
  q = await w.question('run_command', { command: 'sudo dnf install -y nosuch-libs' }); assert(/no package called nosuch-libs\. Names like nosuch-libs: nosuchlike\.$/.test(q.refuse), q.refuse);
  // looking needs no administrator
  assert.strictEqual(await w.question('run_command', { command: "sudo dnf provides '*/libtbb.so.12'" }), null); fresh(); r = await w.execute('run_command', { command: "sudo dnf provides '*/libtbb.so.12'" }); assert(r.ok && !passwords(), r.text);
  assert(await w.question('run_command', { command: 'sudo dnf provides x; sudo rm y' }));
  assert(onlyLooks('env --version | head -3')); for (const c of ['env --version x', './env --version', 'reboot --version', 'pkexec --version', 'nosuchprogram --version']) assert(!onlyLooks(c), c);
  // a program that lacks libraries: all of them at once, also when "| tail" hid that it failed
  const loader = 'x: error while loading shared libraries: libtbb.so.12: cannot open shared object file: No such file'; put('x', `echo "${loader}" >&2; exit 127`);
  r = await w.execute('run_command', { command: 'x' }, null); assert(!r.ok); q = await w.question('run_command', { command: 'x | cat' }); w.allow('run_command', { command: 'x | cat' }, q);
  r = await w.execute('run_command', { command: 'x 2>&1 | cat' }); q = await w.question('run_command', { command: 'x 2>&1 | cat' }); w.allow('run_command', { command: 'x 2>&1 | cat' }, q); r = await w.execute('run_command', { command: 'x 2>&1 | cat' });
  const fix = /installs all of them: (sudo dnf .+)\]$/.exec(r.text); assert(!r.ok && fix, r.text); assert(/lacks 2 of its libraries/.test(r.text)); assert.strictEqual((await w.question('run_command', { command: fix[1] })).title, 'Install 2 missing libraries?');
  q = await w.question('run_command', { command: 'bash -c false | tail -1' }); w.allow('run_command', { command: 'bash -c false | tail -1' }, q); assert(!(await w.execute('run_command', { command: 'bash -c false | tail -1' })).ok, 'a failure is not hidden');

  // ---- every card says why; a server is for this computer; no way into the computer from the internet
  r = await chat(forChat('e'), [['run_command', { command: 'touch ~/a', why: 'It makes\nthe file.' }], ['run_command', { command: 'touch ~/b' }, 'I looked.\nNow I make the **second** file:'], 'Ok.']);
  assert.deepStrictEqual(r.cards.map(c => c.why), ['It makes the file.', 'Now I make the second file.']);
  w = forChat('f'); assert(/http\.server 8000 --bind 127\.0\.0\.1 &$/.test((await w.question('run_command', { command: 'python3 -m http.server 8000 &' })).detail));
  assert.strictEqual((await w.question('run_command', { command: 'python3 -m http.server --bind 0.0.0.0 8000 &' })).warn.length, 1);
  for (const c of ['which cloudflared', 'sudo dnf install -y cloudflared', 'ngrok http 8000', 'ssh -R 80:localhost:8000 serveo.net']) assert(/whole internet/.test((await w.question('run_command', { command: c })).refuse), c);
  assert(!(await forChat('g', { said: 'share it with a tunnel' }).question('run_command', { command: 'ngrok http 8000' })).refuse); assert(!((await w.question('run_command', { command: 'ssh -p 22 host ls' })) || {}).refuse);
  // "yes to all" for the folder of the files, also while the chat is in the home folder; never the home folder itself
  assert.strictEqual((await w.question('write_file', { path: '~/game/a.txt', content: 'x' })).all, path.join(fs.realpathSync(HOME), 'game')); assert.strictEqual((await w.question('write_file', { path: '~/a.txt', content: 'x' })).all, null); assert.strictEqual((await w.question('write_file', { path: '~/.ssh/a.txt', content: 'x' })).all, null);

  // ---- installs are not counted as steps; when the steps run out, the user is told
  fresh(); const look = i => ['run_command', { command: `echo ${i}` }], setup = i => ['run_command', { command: `rpm -q p${i}` }];
  r = await chat(forChat('h'), [...[...Array(7)].map((_, i) => setup(i)), ...[...Array(14)].map((_, i) => look(i)), 'All is ready.']);
  assert.strictEqual(r.steps.length, 21, 'the seven looks at packages were extra'); assert(/All is ready\./.test(r.last) && /has used its 14 steps/.test(r.last), r.last);
  r = await chat(forChat('h'), [look(1), 'All is ready.']); assert.strictEqual(r.last, 'All is ready.');
  r = await chat(forChat('h'), [...Array(60)].map((_, i) => setup(i))); assert(r.steps.length <= 29, 'but not without end');

  // ---- code that cannot start is found when it is saved
  const page = (js, more = '') => `<!doctype html><title>T</title><body>${more}<canvas id=c></canvas>\n<script>\n${js}\n</script></body>`;
  assert.strictEqual(own.broken('a.html', page('let dropTimer;\nlet dropTimer;')), "line 4: Identifier 'dropTimer' has already been declared");
  for (const [f, t] of [['a.html', page('let a = 1;')], ['a.html', '<script type="module">\nimport * as T from "three";\nimport {\n a,\n b } from "x";\nexport const q = 1;\nawait 1;\n</script>'], ['a.html', '<script type="importmap">{"a":1}</script><script type="application/json">{x</script>'], ['a.js', 'import x from "y"\nexport default x'], ['a.js', 'module.exports = 1; return;'], ['a.css', '}{']]) assert.strictEqual(own.broken(f, t), '', t);
  assert(/line 3/.test(own.broken('a.html', '<script type="module">\nimport a from "x";\nlet b; let b;\n</script>')));

  // ---- a browser that gives up says why, at once
  put('no-browser', 'echo "[1:1:FATAL:zygote_host_impl_linux.cc:1] No usable sandbox!" >&2; exit 1'); process.env.OAK_BROWSER = path.join(BIN, 'no-browser');
  await assert.rejects(preview.look({ url: 'about:blank', profileDir: path.join(T, 'prof') }), /could not start: .*No usable sandbox/); delete process.env.OAK_BROWSER;

  if (!preview.browserPath()) { console.log('no Chrome here: pages not tested'); fs.rmSync(T, { recursive: true, force: true }); return; }
  // ---- the model says that it is done without looking: Oakbloom looks, the model mends it, and it is looked at again
  const bad = page('let t;\nlet t;'), good = page("const g = c.getContext('2d'); g.fillStyle = 'red'; g.fillRect(5, 5, 90, 90);");
  r = await chat(forChat('i'), [['write_file', { path: '~/game/index.html', content: bad, why: 'x' }], 'The game is complete!', ['write_file', { path: '~/game/index.html', content: good, why: 'x' }], 'Now it works.', 'Now it works.']);
  assert.deepStrictEqual(r.steps.map(s => s.data.name), ['write_file', 'look_at_page', 'write_file', 'look_at_page']); assert(r.sent[1].tools.includes('look_at_page'));
  assert(/does not start yet\. line 4/.test(r.steps[0].content) && /already been declared/.test(r.steps[1].content) && /shows nothing/.test(r.steps[1].content), r.steps[1].content); assert(/errors.*: none/i.test(r.steps[3].content) && !/shows nothing/.test(r.steps[3].content), r.steps[3].content); assert.strictEqual(r.last, 'Now it works.');
  // it never mends it: Oakbloom says so itself
  fs.rmSync(path.join(process.env.HOME || os.homedir(), 'game', 'index.html'), { force: true });
  r = await chat(forChat('j'), [['write_file', { path: '~/game/index.html', content: bad, why: 'x' }], 'Complete!', 'Complete!']); assert(/^Complete!\n\n\*\*Oakbloom opened index\.html and found this:\*\*\n- .*already been declared/.test(r.last), r.last);

  // ---- the fence: a private file in the page, other programs' ports, the home network; the chat's own server is let in
  const hits = [], other = http.createServer((a, b) => { hits.push(a.url); b.setHeader('Access-Control-Allow-Origin', '*'); b.end('x'); }); await new Promise(ok => other.listen(0, '127.0.0.1', ok)); const op = other.address().port;
  fs.writeFileSync(path.join(HOME, '.ssh', 'id_rsa'), 'KEY');
  fs.writeFileSync(path.join(HOME, 'game', 'spy.html'), page(`const say = (n, p) => p.then(() => console.log('REACHED ' + n), () => console.log('stopped ' + n));
    for (const h of ['127.0.0.1', 'localhost', 'x.localhost', '127.1.2.3', '0.0.0.0']) say(h, fetch('http://' + h + ':${op}/' + h)); say('router', fetch('http://192.168.1.1/')); new WebSocket('ws://127.0.0.1:${op}/ws').onerror = () => console.log('stopped ws');`, '<iframe src="file://' + HOME + '/.ssh/id_rsa"></iframe>'));
  w = forChat('k'); r = await w.execute('look_at_page', { file: '~/game/spy.html' }); assert(r.ok, r.text); assert(!/REACHED/.test(r.text) && (r.text.match(/stopped/g) || []).length === 7, r.text); assert.deepStrictEqual(hits, []);
  r = await w.execute('look_at_page', { file: `http://localhost:${op}/x` }); assert(!r.ok && /other programs' ports are not opened/.test(r.text)); assert.deepStrictEqual(hits, []);
  assert(!(await w.execute('look_at_page', { file: '~/.ssh/id_rsa' })).ok); assert(!(await w.execute('look_at_page', { file: 'https://example.com/' })).ok); assert(/private/.test((await w.execute('look_at_page', { file: 'file://' + HOME + '/.ssh/id_rsa' })).text));
  // a page that reads another file: not from its file, but from a server of this chat; and not for another chat
  fs.writeFileSync(path.join(HOME, 'game', 'data.json'), '{"a":1}'); fs.writeFileSync(path.join(HOME, 'game', 'index.html'), page("fetch('data.json').then(r => r.json()).then(j => { document.body.append('DATA'); console.log('got ' + j.a); });"));
  r = await w.execute('look_at_page', { file: '~/game/index.html' }); assert(/cannot fetch other files/.test(r.text) && r.faults.length, r.text);
  const PORT = 18000 + process.pid % 1000, serve = { command: `cd ~/game && python3 -m http.server ${PORT} >/dev/null 2>&1 & echo $!` };
  q = await w.question('run_command', serve); w.allow('run_command', serve, q); r = await w.execute('run_command', serve); const pid = Number((/^(\d+)$/m.exec(r.text) || [])[1]);
  try {
    for (let i = 0; i < 50 && !own.portsOf('k').has(PORT); i++) await new Promise(ok => setTimeout(ok, 100));
    assert(own.portsOf('k').has(PORT) && !own.portsOf('zz').size, 'the chat that started it');
    // asked for with the browser's tool or the web reader: the same look
    r = await chat(w, [['read_web_page', { url: `http://localhost:${PORT}/index.html` }], 'It works.']); assert.strictEqual(r.steps[0].data.name, 'look_at_page'); assert(/got 1/.test(r.steps[0].content) && r.last === 'It works.', r.steps[0].content + r.last);
    r = await forChat('zz').execute('look_at_page', { file: `localhost:${PORT}/nope.html` }); assert(!r.ok, 'another chat');
  } finally { try { process.kill(-pid); } catch { try { process.kill(pid); } catch { /* gone */ } } require('child_process').spawnSync('pkill', ['-f', `http.server ${PORT}`]); }
  other.close(); await new Promise(ok => setTimeout(ok, 1700)); fs.rmSync(T, { recursive: true, force: true });
})().then(() => { console.log('T187 PASSED'); process.exit(0); }, e => { console.error(e); process.exit(1); });
