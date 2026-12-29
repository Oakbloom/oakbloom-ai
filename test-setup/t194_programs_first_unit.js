// 2.194: a program the user wants used is offered before the model does a step (lib/appnames.js, lib/programs.js), and an answer
// has more steps while its job gets somewhere, fewer words when it goes in circles (lib/headway.js).
//   node test-setup/t194_programs_first_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const lib = path.join(__dirname, '..', 'app', 'core', 'lib'), L = n => require(path.join(lib, n + '.js'));
const { askedFor, menu } = L('appnames'), { make } = L('programs'), agent = L('agent'), headway = L('headway');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't194-')), put = (d, n, t) => { fs.mkdirSync(path.join(T, d), { recursive: true }); fs.writeFileSync(path.join(T, d, n), t); };
const desk = (name, exec, more = '') => `[Desktop Entry]\nType=Application\nName=${name}\nName[sv]=X\nComment=About ${name}\nExec=${exec}\n${more}\n[Desktop Action new]\nName=New window\nExec=other\n`;
put('menu', 'blender.desktop', desk('Blender', 'blender %f')); put('menu', 'gimp.desktop', desk('GNU Image Manipulation Program', 'gimp-3.0 %U')); put('menu', 'org.gnome.Maps.desktop', desk('Maps', 'gapplication launch org.gnome.Maps'));
put('menu', 'firefox.desktop', desk('Firefox', 'firefox', 'Categories=Network;WebBrowser;')); put('menu', 'hidden.desktop', desk('Hidden', 'hidden', 'NoDisplay=true'));
put('menu', 'org.kde.krita.desktop', desk('Krita', '/usr/bin/flatpak run --branch=stable --command=krita org.kde.krita', '')); put('win/Blender', 'Blender 5.3.lnk', ''); put('win', 'Uninstall Foo.lnk', '');

(async () => {
  const m = menu([path.join(T, 'menu')], false);
  assert.deepStrictEqual([...m.keys()].sort(), ['blender', 'gimp', 'gimp30', 'gnuimagemanipulationprogram', 'krita']); assert.strictEqual(m.get('krita').start, 'flatpak run org.kde.krita');
  assert(menu([path.join(T, 'win')], true).has('blender') && !menu([path.join(T, 'win')], true).has('uninstallfoo'));

  // ---- wanted, or only written about
  const yes = ['make a 3d model of the oakbloom AI logo in blender', 'Make a chair in Blender', 'can you make a 3d logo with blender?', 'Use Blender to make a red cube', 'please draw a tree using Blender.', 'I want you to make a castle in Blender',
    'Gör en 3D-logga i Blender', 'Kan du göra en stol med Blender?', 'Hi! Could you render this in the Blender app, with a dark background?', 'Make a video about cars, in Blender', 'open the file in blender'];
  const no = ['how do I turn a cube in Blender?', "what's new in Blender?", 'if i ask oakbloom to make a 3d logo in blender will it need a setting on?', 'I work in Blender every day', 'Make a page about working in Blender', 'make a file that I can open in Blender',
    'Make an STL to import in Blender', 'make it in three.js, not in Blender', 'write a tutorial on modelling in Blender', 'Can I render in Blender?', 'make a page like in Blender', 'explain nodes in Blender', 'make a cube without using Blender', 'make a smoothie with a blender',
    'hur gör man en kub i Blender?', 'make a page about Blender', 'x '.repeat(900) + ' make it in Blender', '```\nuse Blender\n```', 'Skriv en text om att rita i Blender', 'Make a model compatible with Blender'];
  for (const t of yes) assert(askedFor(t).has('blender'), 'should ask: ' + t); for (const t of no) assert(!askedFor(t).has('blender'), 'should not ask: ' + t.slice(0, 80));

  const calls = [], p = make({ win: false, has: n => n === 'dnf', dirs: [path.join(T, 'menu')], exec: async (cmd, a) => { calls.push([cmd, ...a].join(' ')); if (cmd !== 'dnf') return { code: 1, out: '' };
    return { code: 0, out: a.includes('application()') ? 'kicad\ngrass\nblender\n' : a.includes('kicad') ? 'kicad|80000000|Electronic design\n' : a.includes('grass') ? 'grass|1|Maps\n' : '' }; } });
  const about = (last, o = {}) => ({ said: last, last, offered: [], connected: [], ...o });
  let r = await p.early(about('make a 3d logo in blender')); assert(r.install.installed && r.install.name === 'Blender' && r.install.start === 'blender'); assert.deepStrictEqual(r.install.keys, ['blender']);
  assert.strictEqual((await p.early(about('Make a poster in Gimp'))).install.start, 'gimp-3.0');
  r = await p.early(about('Draw the board in KiCad')); assert.strictEqual(r.install.command, 'sudo dnf install -y kicad'); assert(!r.install.installed);
  assert.strictEqual(calls.filter(c => /application\(\)/.test(c)).length, 1, 'the list is read once');
  for (const t of ['draw a cat in grass', 'Make a page in Swedish', 'Make a trip plan with Maps', 'Make a page in Firefox', 'make a page with a red button']) assert.strictEqual(await p.early(about(t)), null, t);
  assert.strictEqual(await p.early(about('make a cube in blender', { connected: ['Blender MCP'] })), null, 'a connected program does it itself');
  assert(/call find_tool with "Blender"/.test(await p.note(about('a blender model of a chair please')))); assert(/if the user means the program Grass/.test(await p.note(about('draw a cat in grass')))); assert.strictEqual(await p.note(about('draw a cat')), '');
  assert.strictEqual(await p.note(about('a blender model', { offered: ['blender'] })), '', 'said no before');
  for (const a of [{ command: 'pip install --user bpy==5.0 numpy' }, { command: 'sudo apt-get install -y blender' }, { code: 'import bpy\nbpy.ops.x()' }]) assert.strictEqual((await p.copying(a, about('a blender model'))).install.name, 'Blender', JSON.stringify(a));
  assert.strictEqual(await p.copying({ command: 'pip install bpy' }, about('make a chair')), null, 'not a name the user wrote'); assert.strictEqual(await p.copying({ command: 'pip install numpy' }, about('a blender model')), null);

  // ---- the answer: the card, two sentences, and the model was never asked
  const def = n => ({ type: 'function', function: { name: n, description: n, parameters: { type: 'object', properties: {} } } });
  async function chat(said, exec, script, more = {}) {
    const stored = [{ id: 1, role: 'user', content: said, data: {} }], events = [], sent = []; let id = 1;
    const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
    const llama = { streamChat: async ({ messages }) => { sent.push(messages); const n = typeof script === 'function' ? script(sent.length) : script.shift() || 'Ok.';
      return { content: typeof n === 'string' ? n : '', thinking: '', toolCalls: typeof n === 'string' ? [] : [{ id: 'c' + sent.length, name: n[0], arguments: JSON.stringify(n[1]) }], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
    const ran = [], names = ['find_tool', 'use_workspace', 'run_command', 'write_file', 'look_at_page'], tools = { definitions: () => names.map(def), label: n => n, execute: async (n, a) => { ran.push([n, a]); return { ok: true, sources: [], text: 'ok', summary: 'ok', ...exec(n, a, ran.length) }; }, ...more };
    await agent.run({ llama, store, tools, chatId: 'c' + Math.random(), model: 'm-30B', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: () => null });
    return { stored, events, sent, ran, last: stored[stored.length - 1].content };
  }
  const hooks = said => ({ early: () => p.early(about(said)), atWork: () => p.note(about(said)), copying: a => p.copying(a, about(said)) });
  let said = 'make a 3d model of the logo in blender', c = await chat(said, () => ({}), [], hooks(said));
  assert.strictEqual(c.sent.length, 0); assert.strictEqual(c.ran.length, 0); assert(c.events.some(e => e.type === 'step' && e.install && e.install.installed)); assert(/^Blender is on this computer, but/.test(c.last)); assert(c.events.some(e => e.type === 'done'));
  // no card, but the workspace says where the program is; and no copy is built there
  said = 'a blender model of a chair'; c = await chat(said, () => ({}), [['use_workspace', {}], ['run_command', { command: 'pip install bpy' }], 'Press the button.'], hooks(said));
  assert(/call find_tool with "Blender"/.test(c.stored[2].content)); assert.deepStrictEqual(c.ran.map(x => x[0]), ['use_workspace']); assert(/^This step was not run\. Blender is on/.test(c.stored[4].content)); assert.strictEqual(c.last, 'Press the button.');

  // ---- steps
  const cmd = command => ['run_command', { command }], write = (f, n) => ['write_file', { path: f, content: String(n) }], bad = t => ({ ok: false, text: `Exit code: 1\nOutput:\n${t}` });
  // the bad chat: installs, looks, failures that differ, a script that never ran: 14 steps, as before
  let list = ['pip install numpy', 'ls -la', 'python3 a.py', 'which x', 'apt-get install libxi6', 'python3 b.py', 'find / -name libXi.so', 'python3 c.py', 'pip install other', 'python3 d.py', 'ls', 'python3 e.py'];
  c = await chat('go', (n, a) => (n === 'run_command' && /python3|apt/.test(a.command) ? bad(`cannot find lib ${a.command}`) : {}), n => (n <= 12 ? cmd(list[n - 1]) : n <= 14 ? write(`s${n}.py`, n) : 'So far.'));
  assert.strictEqual(c.ran.length, 14); assert(/has used its 14 steps and the last ones brought it no further/.test(c.last), c.last);
  // write, run, write, run: goes on, and ends when it is done
  c = await chat('go', () => ({}), n => (n > 24 ? 'All done.' : n % 2 ? write('a.py', n) : cmd('python3 a.py'))); assert.strictEqual(c.ran.length, 24); assert.strictEqual(c.last, 'All done.');
  // without end: 38 steps
  c = await chat('go', () => ({}), n => (n % 2 ? write('a.py', n) : cmd('python3 a.py'))); assert(c.ran.length === 38 && /has used its 38 steps, so/.test(c.last), c.ran.length + c.last);
  // the same error over and over
  c = await chat('go', n => (n === 'run_command' ? bad('Traceback\nImportError: libXi.so.6 line 3') : {}), n => (n % 2 ? write('a.py', n) : cmd(`python3 a.py ${n}`)));
  assert.strictEqual(c.ran.length, 10); assert(/same error came back 5 times/.test(c.last), c.last);
  // an error that is mended in between does not count towards it
  c = await chat('go', (n, a, i) => (n === 'run_command' && i % 6 === 2 ? bad('SyntaxError: x') : {}), n => (n > 36 ? 'Done.' : n % 2 ? write('a.py', n) : cmd('python3 a.py'))); assert.strictEqual(c.last, 'Done.');
  // 2.204: a look that is done a third time is held back, whatever reason it gives and however long it took; three such in all end the work
  const look = (command, n) => ['run_command', { command, why: `reason ${n}` }], took = n => ({ text: `Exit code: 0 (0.${n} s)\nOutput:\na.txt` });
  c = await chat('go', (n, a, i) => took(i), n => (n > 3 ? 'Here it is.' : look('ls -la', n))); assert.strictEqual(c.ran.length, 2); assert.strictEqual(c.last, 'Here it is.'); assert(c.stored.some(m => /^Not run again/.test(m.content)));
  c = await chat('go', (n, a, i) => took(i), n => look(n % 2 ? 'ls -la' : 'find . -name x', n)); assert.strictEqual(c.ran.length, 4, String(c.ran.length)); assert(/the same step was asked for again and again/.test(c.last), c.last);
  // not when something was changed in between, the answer differs, or the command may be waiting for something
  c = await chat('go', (n, a, i) => took(1), n => (n > 9 ? 'Done.' : n % 2 ? look('ls -la', n) : write(`f${n}.txt`, n))); assert.strictEqual(c.ran.length, 9); assert.strictEqual(c.last, 'Done.');
  c = await chat('go', (n, a, i) => ({ text: `Exit code: 0 (0.1 s)\nOutput:\n${i} files` }), n => (n > 5 ? 'Done.' : look('ls -la', n))); assert.strictEqual(c.ran.length, 5);
  c = await chat('go', () => took(1), n => (n > 5 ? 'Done.' : look('sleep 5; ls -la', n))); assert.strictEqual(c.ran.length, 5);
  // pieces of the step in a file's text and name are gone before Oakbloom's own tools get it (they were only looked for in a program's tools)
  const page = '<!doctype html>\n<p>Hi</p>\n</html>\n';
  c = await chat('go', () => ({}), n => (n > 2 ? 'Done.' : n === 1 ? ['write_file', { path: '~/x/snake.html",why:', content: page + '```,path: "~/x/snake.html",why: "The game"' }] : ['write_file', { path: 'b.html', content: page }]));
  assert.strictEqual(c.ran[0][1].path, '~/x/snake.html'); assert.strictEqual(c.ran[0][1].content, page); assert.deepStrictEqual(c.ran[1][1], { path: 'b.html', content: page });
  // a calendar file is mended on its way to the disk, and the model is told
  c = await chat('go', () => ({}), n => (n > 1 ? 'Done.' : ['write_file', { path: 'a.ics', content: 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTAMP:1\nBEGIN:VALARM\nTRIGGER:-PT1D\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR\n' }]));
  assert.match(c.ran[0][1].content, /TRIGGER:-P1D\n/); assert(c.stored.some(m => /Oakbloom put right in the calendar file: /.test(m.content)));
  // a build that is run again, with another answer, is a change too
  c = await chat('go', (n, a, i) => (/python/.test(a.command) ? { text: `built ${i}` } : took(1)), n => (n > 9 ? 'Done.' : n % 2 ? look('ls -la', n) : cmd('python3 build.py'))); assert.strictEqual(c.ran.length, 9); assert.strictEqual(c.last, 'Done.');
  // searching the web is as before
  const h = headway.make(); for (let i = 1; i <= 14; i++) h.round(i, [{ name: 'web_search', args: {}, ok: true, text: String(i) }]); assert.strictEqual(h.more(14, 14), 0);
  fs.rmSync(T, { recursive: true, force: true });
})().then(() => console.log('T194 PASSED'), e => { console.error(e); process.exit(1); });
