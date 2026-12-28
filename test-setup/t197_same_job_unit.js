// 2.197: a picture saved again under the same name reaches the model, and in "This computer" one yes to a program on a file covers
// it for the rest of the chat. The steps are those of a chat that made a logo in Blender. Linux.
//   node test-setup/t197_same_job_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't197-'))), HOME = path.join(T, 'home'), P = path.join(HOME, 'Projects', 'Test Project'), BIN = path.join(T, 'bin'), ELSE = path.join(T, 'else');
for (const d of [P, BIN, ELSE]) fs.mkdirSync(d, { recursive: true });
process.env.HOME = HOME; process.env.PATH = `${BIN}:${process.env.PATH}`; console.log = (l => (...a) => /^\[(speed|tools)\]/.test(a[0]) || l(...a))(console.log);
// A stand-in for Blender: every run draws another picture.
fs.writeFileSync(path.join(BIN, 'blender'), '#!/bin/bash\necho "Blender 5"; date +%N > logo.png; touch logo.blend; echo Done\n', { mode: 0o755 });
const lib = path.join(__dirname, '..', 'app', 'core', 'lib'), agent = require(path.join(lib, 'agent.js')), samejob = require(path.join(lib, 'samejob.js'));
const pc = require(path.join(lib, 'computer.js')).make({ dataDir: path.join(T, 'data') }), forChat = id => pc.forChat(id, { said: 'make my logo in blender', base: P, whole: true });

async function chat(computer, script, answer = ev => (ev.all ? 'chat' : 'once')) {
  const stored = [{ id: 1, role: 'user', content: 'Make it', data: {} }], events = [], sent = [], saved = []; let id = 1;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const llama = { streamChat: async ({ messages }) => { sent.push(messages); const n = script.length ? script.shift() : 'Done.';
    return { content: typeof n === 'string' ? n : '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + sent.length, name: n[0], arguments: JSON.stringify(n[1]) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const tools = Object.assign(require(path.join(lib, 'tools.js')).makeTools({ web: true, workspace: computer }), { askUser: async () => answer(events[events.length - 1]) });
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm-30B', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: i => `data:${i.id}`, saveImage: b => { saved.push(String(b)); return { id: `x${saved.length}` }; } });
  return { sent, saved, steps: stored.filter(r => r.role === 'tool'), cards: events.filter(e => e.type === 'approve'), asked: events.filter(e => e.type === 'approve').map(e => e.detail) };
}
const run = command => ['run_command', { command, why: 'x' }], write = (p, content) => ['write_file', { path: p, content, why: 'x' }], read = p => ['read_file', { path: p }];
const S = path.join(P, 'logo.py'), go = tail => run(`cd "${P}" && blender --background --python logo.py 2>&1 | ${tail}`);

(async () => {
  // ---- 2.201: a file's content given as a list and not as text is written as JSON, and the card shows it
  const j = await chat(forChat('json'), [write('list.json', [{ id: 'solid.box', size: [1, 2] }])]); assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(P, 'list.json'), 'utf8')), [{ id: 'solid.box', size: [1, 2] }]); assert(!/object Object/.test(JSON.stringify(j.asked)) && /solid\.box/.test(j.asked[0]), j.asked);

  // ---- the picture: new content under the same name is shown; the very same picture is not sent twice
  fs.writeFileSync(path.join(P, 'r.png'), 'one');
  const again = t => run(`echo ${t} > r.png`), pic = read(path.join(P, 'r.png'));
  let r = await chat(forChat('pic'), [pic, again('two'), pic, pic, 'Ok.']);
  assert.deepStrictEqual(r.saved.map(x => x.trim()), ['one', 'two']);
  const looks = r.steps.filter(s => s.data.name === 'read_file'); assert(!/already did exactly this step/.test(looks[1].content), looks[1].content); assert(/already did exactly this step/.test(looks[2].content));
  assert(JSON.stringify(r.sent[3]).includes('data:x2'), 'the model gets the new one'); assert.strictEqual(r.saved.length, 2);

  // ---- the logo chat, step by step: 15 cards then, 9 now
  const expr = n => `--python-expr "print(${n})" 2>&1 | grep -v "^Blender\\|^Info" | tail -4`, c = forChat('logo');
  r = await chat(c, [write(S, 'import bpy'), go('tail -5'), write(S, 'import bpy #2'), go('tail -5'), run(`cd "${P}" && cp logo.png v2_check.png && ls -la v2_check.png`),
    run(`cd "${P}" && blender --background logo.blend ${expr(1)}`), run(`cd "${P}" && blender --background ${expr(2)}`), write(S, 'import bpy #3'), 'So far.']);
  assert.strictEqual(r.asked.length, 4, r.asked.join('\n')); assert(/^A yes also covers running blender on logo\.py again in this chat, also after the model has changed that file\. A script can do anything/.test(r.cards[1].note), r.cards[1].note);
  assert.strictEqual(r.cards[2].note, 'A yes also covers this same command later in this chat.', 'code in the command itself: only that very command');
  assert(r.steps.every(s => s.data.ok !== false), JSON.stringify(r.steps.map(s => s.content)));
  r = await chat(c, [run(`cd "${P}" && blender --background --python logo.py 2>&1 | tail -3 && cp logo.png v3_check.png`), run(`cd ${ELSE} && blender --background ${expr(3)}`), write(S, 'import bpy #4'),
    run(`cd "${P}" && blender --background --python logo.py 2>&1 | tail -3 && cp -f logo.png v4_check.png`), write(S, 'import bpy #5'), run(`cd "${P}" && blender --background --python logo.py 2>&1 | grep -E "Flower verts|Done|Error" ; ls -la logo.png v4_check.png`), 'Done.']);
  assert.strictEqual(r.asked.length, 1, r.asked.join('\n')); assert(/python-expr/.test(r.asked[0])); assert(fs.existsSync(path.join(P, 'v4_check.png')));

  // ---- what the yes does not cover
  const asks = async (command, o = c) => !!(await o.question('run_command', { command }));
  fs.writeFileSync(path.join(P, 'other.py'), ''); fs.writeFileSync(path.join(HOME, 'a.png'), '1'); const at = `cd "${P}" && `;
  for (const x of ['blender -b -P other.py', 'blender -b -P logo.py -P other.py', 'blender -b -P logo.py --python-expr "print(1)"', 'python3 logo.py', 'blender -b -P logo.py -o ~/out', 'blender -b -P logo.py -- 5', 'blender --background --python logo.py && rm logo.png',
    'blender --background --python logo.py > out.txt', 'blender --background --python logo.py | sh', 'echo x | blender --background --python logo.py', 'blender --background --python $X', 'sudo blender --background --python logo.py', 'BLENDER_USER_SCRIPTS=. blender --background --python logo.py',
    'cp logo.png v4_check.png', 'cp logo.png ~/b.png', 'cp logo.png .hid/x.png', 'cp logo.py l2.py', 'cp logo.png new.py', 'cp ~/.ssh/a.png new.png']) assert(await asks(at + x), x);
  for (const x of ['blender --background --python logo.py', 'timeout 300 blender --background --python logo.py | tail -1', `cd / && blender --background --python "${S}"`, 'cp ~/a.png new.png']) assert(!(await asks(at + x)), x);
  assert(await asks(at + 'blender --background --python logo.py', forChat('another')), 'only in this chat');
  // a script with words behind it: the same words, or a new question
  await chat(c, [run(at + 'python3 other.py a.txt'), 'Ok.']); assert(!(await asks(at + 'python3 other.py a.txt | tail -2'))); assert(await asks(at + 'python3 other.py b.txt'));
  // a no covers nothing
  const no = forChat('no'); await chat(no, [go('tail -5'), 'Ok.'], () => 'deny'); assert(await asks(at + 'blender --background --python logo.py', no));

  // ---- the changed script can do something new: asked once more, and the card says what
  r = await chat(c, [write(S, 'import shutil\nshutil.rmtree("x")'), go('tail -5'), write(S, 'import shutil\nshutil.rmtree("y")'), go('tail -2'), 'Ok.']);
  assert.strictEqual(r.cards.length, 1); assert(/logo\.py changed without a question.* It can now delete files\./.test(r.cards[0].note), r.cards[0].note);

  // ---- "all file changes in this folder" goes on when the chat is in another folder, and stays with its own folder
  await chat(c, [run(`cd ${ELSE}`), 'Ok.']); const asksFile = async f => !!(await c.question('write_file', { path: f, content: 'z' }));
  assert(!(await asksFile(path.join(P, 'n.txt')))); for (const f of [path.join(ELSE, 'n.txt'), path.join(HOME, 'n.txt'), path.join(P, '.env'), path.join(P, '.git', 'config'), 'n.txt']) assert(await asksFile(f), f);
  fs.symlinkSync(ELSE, path.join(P, 'link')); assert(await asksFile(path.join(P, 'link', 'n.txt')), 'a link out of the folder');

  // ---- Windows' own words
  const win = require(path.join(lib, 'readonlywin.js')), w = t => samejob.read(t, P, win);
  let x = w('python logo.py | Select-Object -Last 5'); assert(x.whole && x.runs.length === 1 && x.runs[0].key === w('python.exe logo.py').runs[0].key);
  assert(!w('python logo.py; Remove-Item a').whole); assert.strictEqual(w('python -c "print(1)"').runs.length, 0); assert.strictEqual(w("'a' | python logo.py").runs.length, 0);
  fs.rmSync(T, { recursive: true, force: true });
})().then(() => { console.log('T197 PASSED'); process.exit(0); }, e => { console.error(e); process.exit(1); });
