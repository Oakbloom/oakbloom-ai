// 2.190, "This computer": one yes covers the same command later in the chat, looking at the page is not a step and the last
// change is looked at even when the steps ran out, the limit is not blamed on the user, and the page that is checked is the
// built one, not its template. Linux; the pages need a Chrome.   node test-setup/t190_same_command_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't190-')), HOME = path.join(T, 'home'), GAME = path.join(HOME, 'game');
fs.mkdirSync(GAME, { recursive: true }); process.env.HOME = HOME;
const lib = path.join(__dirname, '..', 'app', 'core', 'lib'), agent = require(path.join(lib, 'agent.js')), preview = require(path.join(lib, 'preview.js'));
const pc = require(path.join(lib, 'computer.js')).make({ dataDir: path.join(T, 'data') }), forChat = (id, o = {}) => pc.forChat(id, { said: 'make a tetris game', ...o });

async function chat(computer, script, answer = () => 'once') {
  const stored = [{ id: 1, role: 'user', content: 'Make it', data: {} }], events = [], sent = []; let id = 1;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const llama = { streamChat: async ({ messages }) => { sent.push(messages); const n = script.length ? script.shift() : 'Done.';
    return { content: typeof n === 'string' ? n : '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + sent.length, name: n[0], arguments: JSON.stringify(n[1]) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const tools = Object.assign(require(path.join(lib, 'tools.js')).makeTools({ web: true, workspace: computer }), { askUser: async () => answer(events[events.length - 1]) });
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm-30B', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: () => null, saveImage: () => ({ id: 'x' }) });
  const steps = stored.filter(r => r.role === 'tool');
  return { sent, steps, names: steps.map(s => s.data.name), cards: events.filter(e => e.type === 'approve'), last: stored[stored.length - 1].content };
}
const run = command => ['run_command', { command, why: 'x' }], write = (p, content) => ['write_file', { path: p, content, why: 'x' }], look = file => ['look_at_page', { file }];
const page = js => `<!doctype html><title>A small game</title>\n<body style="background:#123"><canvas id="board"></canvas>\n<script>\nconst g = board.getContext('2d'); g.fillStyle = 'red';\n${js}\ng.fillRect(5, 5, 90, 90);\n</script></body>`;

(async () => {
  // ---- the same command in the same folder: one card, also when it is written with "cd"; anything else is asked about
  fs.writeFileSync(path.join(GAME, 'embed.py'), 'print(1)');
  let r = await chat(forChat('a'), [run('cd ~/game && python3 embed.py'), run('cd ~/game && python3 embed.py'), run('python3 embed.py'), run('python3 embed.py x'), 'Ok.']);
  assert.deepStrictEqual(r.cards.map(c => c.detail), ['cd ~/game && python3 embed.py', 'python3 embed.py x']); assert.strictEqual(r.steps.length, 4); assert(/A yes also covers running python3 on embed\.py again/.test(r.cards[0].note));
  assert.strictEqual((await chat(forChat('a'), [run('cd ~/game && python3 embed.py'), 'Ok.'])).cards.length, 0, 'in the next answer too');
  assert.strictEqual((await chat(forChat('b'), [run('cd ~/game && python3 embed.py'), 'Ok.'])).cards.length, 1, 'not in another chat');
  assert.strictEqual((await chat(forChat('b'), [run('cd ~ && python3 embed.py'), 'Ok.'])).cards.length, 1, 'not in another folder');
  r = await chat(forChat('b2'), [run('touch x'), 'Ok.', ], () => 'deny'); assert.strictEqual((await chat(forChat('b2'), [run('touch x'), 'Ok.'])).cards.length, 1, 'a no is no yes');
  // administrator rights and risks: every time
  for (const c of ['sudo -n true', 'rm -rf ~/game/nothing']) { const w = forChat('c'), q = await w.question('run_command', { command: c }); assert(!q.key && !/covers/.test(q.note || ''), c); w.allow('run_command', { command: c }, q); assert(await forChat('c').question('run_command', { command: c }), c); }

  // ---- the script itself changed: covered from 2.197 (t197). Another script beside it changed: on a card of its own it was seen;
  // with "all file changes" it was not, so one more question
  const py = n => write('~/game/bricks.py', `print(${n})`), go = run('cd ~/game && python3 embed.py'), know = f => ['read_file', { path: `~/game/${f}` }];   // 2.204: a file of another chat is read before it is written over
  assert.strictEqual((await chat(forChat('d'), [know('bricks.py'), go, py(2), go, 'Ok.'])).cards.filter(c => c.tool === 'run_command').length, 1);
  const all = ev => (ev.all ? 'chat' : 'once');
  r = await chat(forChat('e'), [know('bricks.py'), py(3), go, py(4), go, go, py(5), go, 'Ok.'], all); let c = r.cards.filter(x => x.tool === 'run_command');
  assert.strictEqual(c.length, 3); assert(!c[0].each && c[1].each && /allowed this command before\. Since then bricks\.py changed without a question/.test(c[1].note), c[1].note);
  r = await chat(forChat('f'), [know('bricks.py'), py(6), go, py(7), go, py(8), go, 'Ok.'], ev => (ev.all || ev.each ? 'chat' : 'once')); assert.strictEqual(r.cards.filter(x => x.tool === 'run_command').length, 2, 'every time in this chat');
  r = await chat(forChat('g'), [write('~/game/n.txt', '1'), go, write('~/game/a.html', page('')), write('~/game/a.js', '1'), go, 'Ok.', 'Ok.'], all); assert.strictEqual(r.cards.filter(x => x.tool === 'run_command').length, 1, 'data and pages are not what python runs');
  fs.rmSync(path.join(GAME, 'a.html'), { force: true });

  // ---- the end of the steps is Oakbloom's doing, not the user's
  const echo = [...Array(14)].map((_, i) => run(`echo ${i}`)); r = await chat(forChat('h'), [...echo, 'So far.']);
  const end = r.sent[r.sent.length - 1].slice(-1)[0].content; assert(/^\[Automatic message from Oakbloom, not from the user\] The step limit of this answer is reached\./.test(end), end); assert(/has used its 14 steps/.test(r.last));

  assert.strictEqual(preview.keyInfo('KeyX').key, 'x'); assert.strictEqual(preview.keyInfo('Digit3').key, '3'); assert.strictEqual(preview.keyInfo('KeyXY'), null);

  if (!preview.browserPath()) { console.log('no Chrome here: pages not tested'); fs.rmSync(T, { recursive: true, force: true }); return; }
  // ---- the job gets somewhere, so it goes on after 14 steps (2.194), and the last change is looked at before the answer; a look costs none
  const good = page('let a = 1;'), bad = page('missing();'), few = n => echo.slice(0, n);
  r = await chat(forChat('i'), [...few(12), write('~/game/index.html', page('let b;')), look('~/game/index.html'), write('~/game/index.html', bad), write('~/game/index.html', good), 'All fixed.', 'All fixed.']);
  assert.deepStrictEqual(r.names.slice(12), ['write_file', 'look_at_page', 'write_file', 'write_file', 'look_at_page'], r.names.join()); assert.strictEqual(r.last, 'All fixed.');
  // and not without end: what is still wrong is said, and so is the limit
  fs.rmSync(path.join(GAME, 'index.html'), { force: true }); let n = 0; r = await chat(forChat('j'), [...Array(60)].map(() => write('~/game/index.html', page(`missing(${n++});`)))); assert(r.steps.length <= 21, String(r.steps.length)); assert(/found this:[^]*missing is not defined/.test(r.last) && /has used its 17 steps/.test(r.last), r.last);

  // ---- a template with a gap for the data, and a script that fills it: the built page is the one that counts
  const tpl = extra => page(`const bricks = atob('__BRICKS_B64__');\n${extra}`);
  fs.rmSync(path.join(GAME, 'index.html')); fs.writeFileSync(path.join(GAME, 'embed.py'), "open('index.html','w').write(open('game_template.html').read().replace('__BRICKS_B64__','QUJD'))");
  r = await chat(forChat('k'), [write('~/game/game_template.html', tpl('')), go, 'The game is ready.', 'The game is ready.']);
  assert.deepStrictEqual(r.names, ['write_file', 'run_command', 'look_at_page']); assert(/index\.html$/.test(r.steps[2].data.args.file) && r.last === 'The game is ready.', r.last);
  // changed but not built again: said, and after the build the new page is opened. Also in the next answer.
  fs.rmSync(path.join(GAME, 'game_template.html')); r = await chat(forChat('k'), [write('~/game/game_template.html', tpl('document.title = "new";')), 'Fixed.', go, 'Fixed.', 'Fixed.']);
  assert.deepStrictEqual(r.names, ['write_file', 'look_at_page', 'run_command', 'look_at_page']); assert(/game_template\.html was changed after index\.html was built/.test(r.steps[1].content) && !/was changed after/.test(r.steps[3].content), r.steps[1].content); assert.strictEqual(r.last, 'Fixed.'); assert.strictEqual(r.cards.filter(x => x.tool === 'run_command').length, 0);
  // the fault of the chat on the test PC: all steps used, the last one built the page
  fs.rmSync(path.join(GAME, 'game_template.html'), { force: true }); r = await chat(forChat('l'), [...few(12), write('~/game/game_template.html', tpl('let z = 1;')), go, 'Ready.', 'Ready.']); assert(/index\.html$/.test(r.steps[14].data.args.file) && !/found this/.test(r.last) && /^Ready\./.test(r.last), r.last);
  // another page made by a command does not take the place of the one being worked on
  fs.rmSync(path.join(GAME, 'index.html'), { force: true }); r = await chat(forChat('m'), [write('~/game/index.html', good), run('echo "<p>other</p>" > ~/game/other.html'), 'Ready.', 'Ready.']); assert(/index\.html$/.test(r.steps[2].data.args.file), r.steps[2].data.args.file);
  fs.rmSync(T, { recursive: true, force: true });
})().then(() => { console.log('T190 PASSED'); process.exit(0); }, e => { console.error(e); process.exit(1); });
