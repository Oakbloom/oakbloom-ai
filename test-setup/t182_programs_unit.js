// 2.182: a program the user names that is not on the computer (lib/programs.js): looked up in dnf, Flathub or winget, offered
// on a card, installed in "This computer" with one yes. With stand-ins for the package lists; REAL=1 asks this computer's own.
//   node test-setup/t182_programs_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const lib = path.join(__dirname, '..', 'app', 'core', 'lib');
const { make, wingetRows } = require(path.join(lib, 'programs.js'));
const agent = require(path.join(lib, 'agent.js'));

const DNF = { blender: '121256446|3D modeling, animation, rendering', 'obs-studio': '5363682|Open Broadcaster Software Studio', kicad: '80000000|Electronic design', modeling: '1|a word that is a package too' };
const there = new Set(['kicad']);
function linux(calls = []) {
  return { calls, p: make({ win: false, has: () => false, exec: async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'dnf') return { code: 0, out: args.includes('-C') ? '' : args.filter(a => DNF[a]).map(a => `${a}|${DNF[a]}`).join('\n') + '\n' };
    if (cmd === 'rpm') return { code: there.has(args[1]) ? 0 : 1, out: '' };
    if (args[0] === 'search') return { code: 0, out: /spotify/i.test(args[2]) ? 'Spot\tdev.x.Spot\tother\tflathub\nSpotify\tcom.spotify.Client\tOnline music\tflathub\n' : 'No matches found\n' };
    return { code: 1, out: '' };
  } }) };
}
// As winget 1.11 writes it on a real Windows (its header in Swedish here, one id cut short).
const WINGET = '\r   - \r                                                            \rNamn             Id                                Version    Matchning\r\n--------------------------------------------------------------------------\r\n' +
  'blender          BlenderFoundation.Blender.LTS.4.2 4.2.16     \r\nblender          BlenderFoundation.Blender         5.3.1      \r\nblender          BlenderFoundation.Blender.LTS.4.… 4.5.10     \r\nBlender Launcher VictorIX.BlenderLauncher          2.8.3      Tag: blender\r\n';
const about = (said, last = said, offered = []) => ({ said, last, offered });

async function chat(tools, script) {
  const stored = [{ id: 1, role: 'user', content: 'Make a chair in Blender', data: {} }], events = [], asks = []; let id = 1;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const llama = { streamChat: async ({ messages }) => { asks.push(messages); const n = script.shift() || 'Ok.';
    return { content: typeof n === 'string' ? n : '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + asks.length, name: n[0], arguments: JSON.stringify(n[1]) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null });
  return { stored, events, asks };
}

(async () => {
  let l = linux(), r = await l.p.offer('blender 3d modeling', about('Make a chair in Blender'));
  assert.strictEqual(r.install.command, 'sudo dnf install -y blender'); assert.strictEqual(r.install.name, 'Blender'); assert.strictEqual(r.install.size, '116 MB, plus what it needs'); assert(!r.install.installed && /not installed/.test(r.text));
  assert(l.calls[0].includes(' -C ') && l.calls.every(c => !/chair|modeling/.test(c)), 'nothing but the program name: ' + l.calls);
  // only what the user named, and not everyday words
  assert.strictEqual(await l.p.offer('modeling', about('Make a chair')), null); assert.strictEqual(await l.p.offer('python', about('use python')), null);
  // a tool for the program (an MCP connector) is another wish
  assert.strictEqual(await l.p.offer('blender', about('find an MCP connector for Blender')), null);
  // offered before: again only when they name it again
  assert.strictEqual(await l.p.offer('blender', about('Make a chair in Blender\nGo on without it.', 'Go on without it.', ['blender'])), null);
  assert(await l.p.offer('blender', about('x Blender\ninstall Blender then', 'install Blender then', ['blender'])));
  // short names, names of two words, one that is there already, one from Flathub, one nobody has
  assert.strictEqual((await l.p.offer('obs', about('record it with OBS'))).install.command, 'sudo dnf install -y obs-studio');
  assert.strictEqual((await l.p.offer('kicad', about('draw it in KiCad'))).install.installed, true);
  r = (await l.p.offer('spotify', about('open Spotify'))).install; assert.deepStrictEqual([r.command, r.start, r.name], ['flatpak install -y flathub com.spotify.Client', 'flatpak run com.spotify.Client', 'Spotify']);
  assert.strictEqual(await l.p.offer('zzz', about('use zzz')), null);
  // winget, in another language, with cut names and its turning line
  assert.deepStrictEqual(wingetRows(WINGET).map(x => x.id), ['BlenderFoundation.Blender.LTS.4.2', 'BlenderFoundation.Blender', 'VictorIX.BlenderLauncher']);
  const w = make({ win: true, has: () => false, exec: async (c, a) => (a[0] === 'search' ? { code: 0, out: WINGET } : { code: 1, out: '' }) });
  r = (await w.offer('blender', about('use blender'))).install; assert(r.command.startsWith('winget install --id BlenderFoundation.Blender -e ') && r.name === 'Blender' && /5\.3\.1/.test(r.what), r.command);
  assert(/winget install --id BlenderFoundation\.Blender/.test(await w.hint({ command: 'blender --version' }, "blender : The term 'blender' is not recognized\n    + FullyQualifiedErrorId : CommandNotFoundException")));
  // which program a failed step was about
  const m = l.p.missing;
  assert.deepStrictEqual(m({ command: 'blender -b' }, 'bash: line 1: blender: command not found'), ['blender']); assert.deepStrictEqual(m({ command: 'which blender' }, '(no output)'), ['blender']);
  assert.deepStrictEqual(m({ code: 'import subprocess\nsubprocess.run(["blender","-b"])' }, 'emscripten does not support processes'), ['blender']); assert.deepStrictEqual(m({ command: 'ls /nope' }, "ls: cannot access '/nope': No such file or directory"), []);
  // on the computer itself: the failed step says how it is installed
  assert(/sudo dnf install -y blender\n/.test(await l.p.hint({ command: 'blender' }, 'bash: line 1: blender: command not found'))); assert.strictEqual(await l.p.hint({ command: 'false' }, ''), '');

  // the answer ends with the offer, whichever way the model ran into it
  const def = n => ({ type: 'function', function: { name: n, description: n, parameters: { type: 'object', properties: {} } } });
  for (const how of ['find_tool', 'run_command']) {
    const ran = [], tools = { definitions: () => [def('find_tool'), def('run_command')], label: n => n, missing: (a, out) => l.p.offer(m(a, out).join(' , '), about('Make a chair in Blender')),
      execute: async (n, a) => { ran.push(n); return n === 'find_tool' ? l.p.offer(a.query, about('Make a chair in Blender')) : { ok: false, needsFull: true, text: 'Exit code: 127\nOutput:\nbash: line 1: blender: command not found', summary: 'exit code 127', sources: [] }; } };
    const c = await chat(tools, [[how, how === 'find_tool' ? { query: 'blender' } : { command: 'blender -b' }], ['run_command', { command: 'python chair.py' }], 'Blender is not installed. Press the button.']);
    assert.deepStrictEqual(ran, [how], 'no other way is tried after the offer');
    const t = c.stored.find(x => x.role === 'tool'); assert.strictEqual(t.data.install.command, 'sudo dnf install -y blender'); assert(!t.data.needsFull);
    assert(c.events.some(e => e.type === 'step' && e.install)); assert(/Blender is not installed and that the button/.test(c.asks[1][c.asks[1].length - 1].content));
    assert(/Press the button/.test(c.stored[c.stored.length - 1].content));
  }

  // the yes on the card counts for exactly that command, once, in that chat
  const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 't182-'))), pc = require(path.join(lib, 'computer.js')).make({ dataDir: T, hint: async () => '\n[HINT]' });
  const cmd = process.platform === 'win32' ? 'New-Item yes182.txt' : 'touch yes182.txt', term = { cwd: T, run: async () => ({ code: 1, out: 'x', secs: 0.1 }) };
  const a = pc.forChat('a', { terminal: term }), b = pc.forChat('b', { terminal: term });
  pc.expect('a', cmd);
  assert(await b.question('run_command', { command: cmd }), 'another chat asks'); assert(await a.question('run_command', { command: cmd + ' more' }), 'another command asks'); assert(await a.question('run_command', { command: cmd, admin: true }) || process.platform !== 'win32', 'as administrator asks');
  assert.strictEqual(await a.question('run_command', { command: cmd }), null);
  assert(/\[HINT\]/.test((await a.execute('run_command', { command: cmd })).text)); assert(await a.question('run_command', { command: cmd }), 'the second time asks'); assert(/not allowed/.test((await a.execute('run_command', { command: cmd })).summary));
  pc.expect('a', cmd); pc.expect('a', null); assert(await a.question('run_command', { command: cmd }), 'a next message ends it');
  fs.rmSync(T, { recursive: true, force: true });

  const list = process.platform === 'win32' ? 'winget' : 'dnf', isThere = !require('child_process').spawnSync(list, ['--version'], { shell: true }).status;
  if (process.env.REAL && !isThere) console.log(`real: not tested, there is no ${list} here`);
  else if (process.env.REAL) {
    const real = make({ log: console.log }), t = Date.now(); r = await real.offer('blender', about('use Blender')); console.log('real:', JSON.stringify(r && r.install), `${Date.now() - t} ms`);
    assert(r && /blender/i.test(r.install.command));
    assert.strictEqual(await real.offer('nosuchprogram182', about('use nosuchprogram182')), null);
  }
  console.log('programs: all passed');
})().catch(e => { console.error(e); process.exit(1); });
