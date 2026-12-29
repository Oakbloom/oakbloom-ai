// 2.198: a part wanted in a CAD program that is not on the computer gets the card for CadQuery; "help me install X" gets a card that goes on
// in "This computer"; the model knows which system it runs on.
//   node test-setup/t198_offers_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const lib = path.join(__dirname, '..', 'app', 'core', 'lib'), L = n => require(path.join(lib, n + '.js'));
const { cadWish, installWish } = L('appnames'), { make } = L('programs'), agent = L('agent'), platform = L('platform');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't198-'));
// The messages of the chat that showed the faults, as they were written.
const BOX = 'make a box in SolidCraft, 10x10x50mm with two holes that intesrsect in the middle from x and y, the holes should be 3mm in diameter.', HELP = 'can you help me install solidcraft?';

(async () => {
  // ---- a part wanted in a CAD program
  for (const [t, k] of [[BOX, 'solidcraft'], ['Can you design a bracket in SolidWorks?', 'solidworks'], ['gör en låda i solidcraft 20x20x5 mm', 'solidcraft'], ['Use Fusion 360 to make a gear', 'fusion360'], ['make a box with CadQuery', 'cadquery']]) assert.strictEqual(cadWish(t), k, t);
  for (const t of ['how do I make a box in SolidCraft?', 'make a box I can open in SolidCraft', 'make a drawing of the part in SolidWorks', 'open my part in SolidCraft', 'make a dish in Fusion style', 'make a web page about SolidCraft', 'make a box in PLA', 'write a tutorial on how to make a box in SolidCraft', 'make a box, not in SolidCraft', HELP]) assert.strictEqual(cadWish(t), '', t);

  // ---- an install asked for
  const one = t => [...installWish(t).values()][0];
  for (const [t, n] of [[HELP, 'solidcraft'], ['install SolidCraft', 'SolidCraft'], ['Please install the latest version of Blender for me', 'Blender'], ['I want you to install Visual Studio Code on my computer', 'Visual Studio Code'], ['kan du installera Spotify åt mig?', 'Spotify åt mig'], ['hjälp mig att installera Steam', 'Steam'], ['Install nvidia drivers', 'nvidia drivers']]) if (n !== 'Spotify åt mig') assert.strictEqual(one(t), n, t);
  assert.strictEqual(one('kan du installera Spotify åt mig?'), 'Spotify');
  for (const t of ['how do I install SolidCraft?', 'should I install Blender?', 'install numpy', 'install the pandas package', 'install it', 'pip install flask', 'install @scope/thing', 'install a theme in VS Code', 'install the Full workspace', 'install git', 'install a better model', 'I installed Blender yesterday', 'make an install script for my app', 'write a guide on how to install Blender']) assert.strictEqual(one(t), undefined, t);

  // ---- 2.201: a STEP file wanted, no program named
  for (const t of ['Make a 3D part for me: a plate 60 x 40 x 5 mm with four 4 mm holes 6 mm from the edges. I want a STEP file.', 'can you modle me a cube 20 mm with a 8mm hole thru it, need a step file', 'Rita en platta 60 x 40 mm åt mig som STEP-fil', 'design a bracket and save it as bracket.step']) assert(L('appnames').stepWish(t), t);
  for (const t of ['how do I make a STEP file?', 'convert this step file to STL', 'make a drawing from my STEP file', 'make a step by step plan', 'what is a step file', 'make a picture from the attached part.step', 'write a guide about the step file format', 'make a cake']) assert(!L('appnames').stepWish(t), t);

  // ---- 2.201: Oakbloom's own words follow the user's language, and the buttons' messages are no new wish for a card
  const { swedish, beside, buttons } = L('offertext');
  for (const t of ['Kan du installera Inkscape åt mig?', 'kan du hjalpa mig att installera solidcraft', 'gör en låda i solidcraft 20x20x5 mm', 'installera gimp']) assert(swedish(t), t);
  for (const t of [BOX, HELP, 'install SolidCraft', 'blender', '', 'Kannst du mir helfen?', 'Kan du hjelpe meg med å installere GIMP? Jeg vil tegne', 'instala GIMP en mi computadora', 'translate "jag vill inte" to english for me please']) assert(!swedish(t), t);
  const kinds = [{ id: 'cadquery', name: 'CadQuery', size: 'about 1.3 GB (x)' }, { name: 'SolidCraft', turnOn: true }, { name: 'GIMP', command: 'sudo dnf install -y gimp', only: true }, { name: 'Blender', command: 'sudo dnf install -y blender' }, { name: 'Krita', installed: true, start: 'flatpak run krita' }];
  for (const c of kinds) for (const sv of [false, true]) { const cad = c.id ? 'SolidCraft' : undefined, t = beside(c, cad, sv), b = buttons(c, sv); assert.strictEqual(swedish(t), sv, t); assert(t.includes(c.name) && !/undefined|null/.test(t + b.go + b.no), t + b.go);
    assert.strictEqual(cadWish(b.go) + cadWish(b.no), '', b.go); assert.strictEqual(installWish(b.no).size, 0); assert(!c.command || b.go.endsWith(c.command)); if (c.id || c.installed) assert.strictEqual(installWish(b.go).size, 0, b.go); }

  // ---- which card
  fs.mkdirSync(path.join(T, 'menu')); fs.writeFileSync(path.join(T, 'menu', 'krita.desktop'), '[Desktop Entry]\nType=Application\nName=Krita\nExec=krita\n');
  const calls = [], p = make({ win: false, has: n => n === 'dnf', dirs: [path.join(T, 'menu')], exec: async (cmd, a) => { calls.push([cmd, ...a].join(' ')); if (cmd !== 'dnf') return { code: 1, out: '' };
    return { code: 0, out: a.includes('application()') ? 'freecad\n' : a.includes('freecad') ? 'freecad|90000000|A general purpose 3D CAD modeler\n' : '' }; } });
  const about = (last, o = {}) => ({ said: last, last, offered: [], connected: [], cadOpen: true, ...o });
  assert.deepStrictEqual(await p.early(about(BOX)), { cad: 'SolidCraft' });
  assert(calls.every(c => /application\(\)| -C |^flatpak search/.test(c)), 'only the lists that are already here: ' + calls);
  assert.strictEqual(await p.early(about(BOX, { cadOpen: false })), null, 'added, or offered before'); assert.deepStrictEqual(await p.cad(about(BOX, { cadOpen: false, cadReady: true })), { cad: 'SolidCraft' }, 'CadQuery is there: switched on for the job'); assert.strictEqual(await p.early(about(BOX, { connected: ['SolidCraft'] })), null, 'a connected program does it');
  { const q = make({ win: false, has: n => n === 'solidcraft', dirs: [path.join(T, 'menu')], exec: async () => ({ code: 1, out: '' }) }), r = await q.early(about(BOX)); assert(r.install.installed && r.install.name === 'SolidCraft' && r.install.start === 'solidcraft' && !r.install.command, 'a command without a menu entry'); assert.strictEqual(q.cadMissing('SolidCraft', about(BOX)), ''); }
  // 2.203: a tool for a CAD program that is not here (a search, or a registry tool's name and title)
  for (const [t, want] of [['SolidCraft', 'SolidCraft'], ['solidcraft mcp server', 'SolidCraft'], ['io.github.someone/solidcraft-mcp SolidCraft Tools', 'SolidCraft'], ['CAD tool for Solid Works or Fusion 360', 'SolidWorks'], ['cadquery', ''], ['krita', ''], ['weather', ''], ['', '']]) assert.strictEqual(p.cadMissing(t, about(BOX)), want, t);
  assert.strictEqual(p.cadMissing('solidcraft', about('add the SolidCraft connector')), '', 'they asked for the connector itself');
  assert.strictEqual((await p.early(about('make a box in freecad'))).install.command, 'sudo dnf install -y freecad', 'one the system has is installed instead');
  assert.deepStrictEqual(await p.early(about('make a box with cadquery')), { cad: '' }); assert.deepStrictEqual(await p.early(about('install CadQuery')), { cad: '' });
  let r = await p.early(about(HELP, { said: BOX + '\n' + HELP })); assert(r.install.turnOn && r.install.name === 'SolidCraft' && !r.install.command && !r.install.installed); assert.deepStrictEqual(r.install.keys, ['solidcraft']);
  assert.strictEqual(await p.early(about(HELP, { worked: true })), null, 'may be meant for the workspace this chat works in');
  r = await p.early(about('please install FreeCAD', { worked: true })); assert(r.install.only && r.install.command === 'sudo dnf install -y freecad');
  // 2.202: a no to working in the CAD program that is here
  const no = (last, o) => about(last, { said: `${BOX}\n${last}`, offered: ['solidcraft'], ...o });
  for (const t of ['Go on without it.', 'Fortsätt utan det.']) assert.deepStrictEqual(await p.early(no(t)), { cad: 'SolidCraft', without: true }, t);
  assert.strictEqual(await p.early(no('Go on without it.', { offered: [] })), null, 'the no was to another card'); assert.strictEqual(await p.early(no('Go on without it.', { cadOpen: false })), null);
  assert.deepStrictEqual(await p.cad(no('Go on without it.', { cadOpen: false, cadReady: true })), { cad: 'SolidCraft', without: true });
  { const { beside, swedish } = L('offertext'), c = { id: 'cadquery', name: 'CadQuery', size: 'about 1.3 GB' }; for (const sv of [false, true]) { const t = beside(c, 'SolidCraft', sv, true); assert(swedish(t) === sv && !/not find|hittade/.test(t), t); } }
  let have = (await p.early(about('install Krita'))).install; assert(have.already && have.installed && have.name === 'Krita', 'it is there, and that is said: ' + JSON.stringify(have));
  assert(/already installed/.test(L('offertext').beside(have, undefined, false)) && /redan installerat/.test(L('offertext').beside(have, undefined, true)));
  let q = await p.offer('krita', { said: 'How do I make a hole in Krita?', last: 'How do I make a hole in Krita?' }); assert(q.ok && !q.install && /answer that yourself/.test(q.text), 'a question is answered, no card');
  q = await p.offer('krita', { said: 'Can you draw a cat in Krita?', last: 'Can you draw a cat in Krita?' }); assert(q.install.installed);

  // ---- the answer: the card and Oakbloom's words, and the model was never asked
  async function chat(early) {
    const stored = [{ id: 1, role: 'user', content: 'x', data: {} }], events = []; let id = 1, asked = 0;
    const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
    const llama = { streamChat: async () => { asked++; return { content: 'Ok.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
    const tools = { definitions: () => [{ type: 'function', function: { name: 'find_tool', description: 'x', parameters: { type: 'object', properties: {} } } }], label: n => n, execute: async () => { throw new Error('not run'); }, early: async () => early };
    await agent.run({ llama, store, tools, chatId: 'c' + Math.random(), model: 'm-30B', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: () => null });
    return { asked, events, last: stored[stored.length - 1].content, tool: stored.find(x => x.role === 'tool') };
  }
  let c = await chat({ ok: true, sources: [], summary: 's', text: 't', suggest: { id: 'cadquery', name: 'CadQuery', goOn: true, size: 'about 1.3 GB' }, cad: 'SolidCraft' });
  assert(c.asked === 0 && /^I did not find SolidCraft/.test(c.last) && c.tool.data.suggest.goOn && c.events.some(e => e.type === 'step' && e.suggest));
  c = await chat(await p.early(about(HELP))); assert(c.asked === 0 && /To install Solidcraft|To install SolidCraft/.test(c.last) && c.tool.data.install.turnOn);
  c = await chat({ ok: true, sources: [], summary: 's', text: 't', install: { name: 'FreeCAD', only: true, keys: [], command: 'x' } }); assert(/The button on the card installs it\.$/.test(c.last), c.last);

  // ---- 2.204: after a no to CadQuery the model reads what is possible without it, only there and the same each time
  const said = (answer, id) => agent.toModelMessages([{ role: 'user', content: 'a box' }, { role: 'assistant', content: '', data: { toolCalls: [{ id: 'c', name: 'suggest_tool' }] } }, { role: 'tool', content: 'card', data: { toolCallId: 'c', name: 'suggest_tool', suggest: { id } } }, { role: 'assistant', content: 'The card…' }, { role: 'user', content: answer }]).pop().content;
  assert(/^Go on without it\. \[Oakbloom: no CAD program .* no STEP file/.test(said('Go on without it.', 'cadquery'))); assert.strictEqual(said('Go on without it.', 'other'), 'Go on without it.'); assert.strictEqual(said('Why?', 'cadquery'), 'Why?');

  // ---- the system's name
  const f = path.join(T, 'os'); fs.writeFileSync(f, 'NAME="Fedora Linux"\nVERSION="45 (Workstation Edition)"\nID=fedora\nVERSION_ID=45\n');
  if (platform.LINUX) { assert.strictEqual(platform.systemName(f), 'Fedora Linux 45'); assert.strictEqual(platform.systemName(f + 'x'), 'Linux'); }
  const name = platform.systemName(), sys = rules => agent.systemPrompt([], new Date(), null, null, false, 'm', null, false, null, '', null, rules);
  assert(name && sys(null).includes(`own computer (${name}) in the app`), name); assert(!sys('RULES').includes(`(${name}) in the app`), 'said once in a chat on the computer itself');
  fs.rmSync(T, { recursive: true, force: true });
})().then(() => console.log('T198 PASSED'), e => { console.error(e); process.exit(1); });
