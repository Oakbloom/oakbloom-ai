// 2.130: the five token savings, and that nothing is lost with them.  node test-setup/t130_tokens_unit.js
// 1 the sketches of a part Oakbloom finished are sent as one line on the next message (read_result has all of them)
// 2 the video tool only in a chat about video   3 the scan steps keep holes as measured
// 4 no tool_help for a program whose tools are shown whole   5 no second STEP export after a changed size
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert'), { spawnSync } = require('child_process');
const L = f => require('../app/core/lib/' + f);
const agent = L('agent.js'), p3 = L('parts3d.js'), mcp = L('mcp.js'), tb = L('toolbox.js'), { wantsVideo } = L('pictures.js');
const { rect, circ, extrude, stl } = require('./meshmaker.js');

// 2. about video, or not
for (const t of ['Make a video of a cat', 'gör en video av en katt', 'Kan du göra en kort film om en båt?', 'a 5 second clip of the sea', 'Animate this picture', 'animera bilden', 'make the picture move', 'få bilden att röra sig',
  'bring this photo to life', 'gör ett videoklipp', 'en filmsnutt med en hund', 'filma en skog', 'ett klipp på en båt', 'Mach ein Video davon', 'fais une vidéo', 'haz un vídeo', 'crea una película corta', 'turn it into a GIF', 'a timelapse of a city', 'make it 15 seconds, like a movie trailer'])
  assert(wantsVideo({ said: t }), 'about video: ' + t);
for (const t of ['Hello', 'What is the best film from 1994?', 'Vilken film vann en Oscar?', 'an animal in the forest', 'Write a letter to my landlord', 'Rita en bild av en katt', 'Remove the background', 'Flytta mötet till fredag', 'Eclipse the class', 'reel-to-real'.replace('reel', 'real')])
  assert(!wantsVideo({ said: t }), 'not about video: ' + t);
assert(wantsVideo({ said: 'ja tack', offered: 'Jag kan också göra en kort video av den.' }) && wantsVideo({ said: 'yes', offered: 'Would you like me to make a video of it?' }));
assert(!wantsVideo({ said: 'ok', offered: 'The film won three prizes.' }) && wantsVideo({ said: 'again', used: true }));

// 3. the scan steps
const STEPS = L('addons.js').get('scan-to-cad').steps;
assert(/Keep hole sizes as measured/.test(STEPS) && !/common sizes|SolidCraft|5\.33/.test(STEPS));
for (const w of ['view_part', 'find_features', 'part_sketches', 'compare_to_scan', 'STEP and STL']) assert(STEPS.includes(w), w);
assert.strictEqual(STEPS.split('\n')[0], 'Turning a scan into a CAD part, in small steps:', 'the first line is how old settings are recognised');

// 4. CadQuery's own tool list (read from oak_cq.py, without CadQuery) is sent whole
const src = fs.readFileSync(path.join(__dirname, '../app/core/cad/oak_cq.py'), 'utf8'), py = src.slice(src.indexOf('COMMANDS = {'), src.indexOf('S = Session()')) + '\nimport json\nprint(json.dumps([TOOLS, list(COMMANDS)]))';
const got = ['python3', 'python'].map(x => spawnSync(x, ['-c', py], { encoding: 'utf8' })).find(r => r.status === 0);
assert(got, 'python is needed to read the tool list');
const [cqTools] = JSON.parse(got.stdout);
const cq = cqTools.map(t => ({ type: 'function', function: { name: 'cadquery__' + t.name, description: `[CadQuery] ${t.description}`, parameters: mcp.cleanSchema(t.inputSchema) } }));
const cqShort = mcp.fitDefs(cq).defs;
cq.forEach((d, i) => assert(agent.sameDef(d, cqShort[i]), d.function.name + ' was shortened'));
const wordy = [{ type: 'function', function: { name: 'cadquery__x', description: '[CadQuery] ' + 'It does a thing. '.repeat(40), parameters: { type: 'object', properties: {} } } }];
assert(!agent.sameDef(wordy[0], mcp.fitDefs(wordy).defs[0]));

// a CadQuery step may take 20 minutes (the race bracket's build was thrown away at 5), any other program's 5
const args = tb.CATALOG.find(t => t.id === 'cadquery').connector('/tools/cadquery', { partsDir: '/home/me/Oakbloom Parts' }).args;
assert.strictEqual(mcp.callMs({ args }), 1200000); assert.strictEqual(mcp.callMs({ args: args.join(' ') }), 1200000);
for (const c of [{ args: ['-y', 'scanruler-mcp@latest'] }, { args: [] }, {}, null]) assert.strictEqual(mcp.callMs(c), 300000);
assert(!/Round the numbers|round them/.test(fs.readFileSync(path.join(__dirname, '../app/core/lib/features.js'), 'utf8')), 'find_features does not ask for rounded holes either');

// a ring as a CAD program writes it (long, thin triangles) is not a rough scan; the same ring with noise on it still is
const ring = (seg, rows, shake) => { const T = [], at = (r, i, z) => { const a = 2 * Math.PI * (i % seg) / seg; return shake([r * Math.cos(a), r * Math.sin(a), z]); }, quad = (a, b, c, d) => T.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < seg; i++) { for (let k = 0; k < rows; k++) { const z = 40 * k / rows, y = 40 * (k + 1) / rows; quad(at(50, i, z), at(50, i + 1, z), at(50, i + 1, y), at(50, i, y)); quad(at(20, i + 1, z), at(20, i, z), at(20, i, y), at(20, i + 1, y)); }
    quad(at(20, i, 40), at(50, i, 40), at(50, i + 1, 40), at(20, i + 1, 40)); quad(at(50, i, 0), at(20, i, 0), at(20, i + 1, 0), at(50, i + 1, 0)); }
  return Float32Array.from(T); };
assert.strictEqual(p3.scanNoise(ring(400, 1, p => p)), 0);
let seed = 5; const rnd = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 0.4, moved = new Map();
const noisy = p => { const k = p.map(v => v.toFixed(4)).join(); if (!moved.has(k)) moved.set(k, p.map(v => v + rnd())); return moved.get(k); };
assert(p3.scanNoise(ring(200, 25, noisy)) > 0.05);

// a long Research run (result lengths of a real one, 21 rounds): older results are shortened now and then, not in every round
{
  const lengths = [[3087, 3802], [7375], [2385, 82], [6791, 7221], [63, 51], [7376, 7376], [225, 225], [7213, 7376], [7315, 7376], [7376, 7376], [6985, 7236], [7376, 7190], [7376], [7376, 7376], [7376, 7376], [7094, 7376], [7236], [7376], [7376], [7376]];
  const cuts = budget => { const rows = [{ id: 1, role: 'user', content: 'Compare them.', data: {} }], done = new Set(); let before = [], n = 0;
    lengths.forEach((round, r) => {
      const calls = round.map((_, i) => ({ id: `c${r}_${i}`, name: 'read_web_page', arguments: JSON.stringify({ url: 'https://example.org/a/long/enough/address/of/a/document.pdf#page=' + r }) }));
      rows.push({ id: rows.length + 1, role: 'assistant', content: '', data: { toolCalls: calls } });
      round.forEach((len, i) => rows.push({ id: rows.length + 1, role: 'tool', content: 'x'.repeat(len), data: { name: 'read_web_page', toolCallId: calls[i].id, ok: true } }));
      const now = agent.toModelMessages(rows, null, { budget, shortened: done }).map(m => m.content);
      if (before.some((c, i) => c !== now[i])) n++;
      before = now;
    }); return n; };
  assert(cuts(agent.RESEARCH_CHARS) <= 2 && cuts(60000) >= 9, `${cuts(agent.RESEARCH_CHARS)} and ${cuts(60000)}`);
}

// 1, 4 and 5 in the loop
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't130-')), scan = path.join(D, 'scan-plate.stl');
stl(scan, extrude(rect(-30, -20, 30, 20, 1), [circ(-20, -10, 3, 32, true), circ(20, 10, 3, 32, true), circ(0, 0, 4, 32, true), circ(20, -10, 5, 32, true), circ(-20, 10, 6, 32, true)], 5, 1));
const parts = p3.tools(p => p), stored = [], reqs = [], cad = []; let id = 0;
const add = (role, content, data = {}) => { stored.push({ id: ++id, role, content, data }); return id; };
const store = { messages: () => stored, addMessage: (c, role, content, d) => add(role, content, d || {}), getChat: () => null };
const rebuilt = p => ({ ok: true, summary: 'done', text: JSON.stringify({ changed: ['hole1_dia: 8 -> 9'], rebuilt: 'valid, one solid', step: p + '.step', stl: p + '.stl', note: 'built again' }).replace(/":/g, '": ').replace(/,"/g, ', "') });
let full = cq, shown = cqShort;
const connectors = { has: n => n.startsWith('cadquery__'), needsApproval: () => false, notes: () => [{ name: 'CadQuery', partsDir: D, scan: true }], label: n => n, connectorOf: n => ({ id: 'c', name: 'CAD', tool: n }), fullDefs: () => full, version: 1, approve: async () => 'once',
  execute: async (n, a) => { cad.push(a.id); const p = a.params || {};
    if (a.id === 'file.export_stl') fs.copyFileSync(scan, p.path);
    if (a.id === 'file.export_step') fs.writeFileSync(p.path, 'ISO-10303-21;');
    if (a.id === 'parameters.change') return rebuilt(path.join(D, 'scan-plate-pieces').replace(/\\/g, '\\'));
    return { ok: true, text: '{"success": true}', summary: 'done' }; } };
const tools = { definitions: () => [...parts.DEFS, ...shown], label: n => n, execute: (n, a) => (parts.has(n) ? parts.execute(n, a, 'chat') : connectors.execute(n, a)) };
async function turn(text, script, files) {
  add('user', text, files ? { files } : {}); const from = reqs.length;
  const llama = { streamChat: async ({ messages, tools: t }) => { reqs.push({ messages: JSON.parse(JSON.stringify(messages)), tools: (t || []).map(d => d.function.name) }); const next = script.shift() || 'Nothing more.', calls = typeof next === 'string' ? [] : [{ id: 'c' + reqs.length, name: next[0], arguments: JSON.stringify(next[1]) }];
    return { content: typeof next === 'string' ? next : '', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 }; } };
  await agent.run({ llama, store, tools, connectors, chatId: 't130', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  return reqs.slice(from);
}
(async () => {
  await turn('Make a CAD model of this scan.', [['part_sketches', { path: scan }]], [{ name: 'scan-plate.stl' }]);
  const row = stored.find(r => r.data.name === 'part_sketches');
  assert(row.data.sketchEnd > 300 && /PIECE 1/.test(row.content) && /described it to the user\.$/.test(row.content), row.content);
  // the next message: the model changes a size, compares and answers. No other export, no reminder to export.
  const q = await turn('Make the 8 mm hole 9 mm.', [['cadquery__call_command', { id: 'parameters.change', params: { changes: { hole1_dia: '9 mm' } } }], ['compare_to_scan', { model: path.join(D, 'scan-plate-pieces.stl'), scan }], 'The STEP file is updated and saved.']);
  const sent = q[0].messages.find(m => m.role === 'tool').content;
  assert(/^Sketches of scan-plate\.stl/.test(sent) && !/PIECE 1/.test(sent) && sent.includes(`read_result (step ${row.id})`) && /has already built the part/.test(sent) && /described it to the user\.$/.test(sent), sent);
  assert(row.content.length - sent.length >= row.data.sketchEnd - 400, 'the sketches are what is left out');
  assert(/PIECE 1/.test(agent.readResult(stored, { step: row.id, find: 'PIECE 1' }).text), 'read_result still has them');
  // 2.132.1: the comparison too, without a verdict that goes against "finished"
  assert(!/Scan to model:|DOES NOT MATCH/.test(sent) && /Scan to model:/.test(agent.readResult(stored, { step: row.id, find: 'Scan to model' }).text) && !/DOES NOT MATCH/.test(row.content), sent);
  for (const r of q) assert.strictEqual(r.messages.find(m => m.role === 'tool').content, sent, 'the same text in every round (the engine reads it once)');
  const cmp = stored.filter(r => r.data.name === 'compare_to_scan').pop().content;
  assert(/the STEP file is already up to date/.test(cmp) && !/export STEP/.test(cmp), cmp);
  assert.strictEqual(q.length, 3, 'no round to export again: ' + q.length); assert(!/no STEP file|Automatic message/.test(stored.at(-1).content), stored.at(-1).content);
  assert(!q[0].tools.includes('tool_help') && q[0].tools.includes('read_result') && !/tool_help/.test(JSON.stringify(q[0].messages)));
  // a part the model exported itself is still asked for its STEP
  fs.copyFileSync(scan, path.join(D, 'mine.stl'));
  await turn('Compare mine.stl.', [['compare_to_scan', { model: path.join(D, 'mine.stl'), scan }], 'It matches.']);
  assert(/export STEP and give your answer/.test(stored.filter(r => r.data.name === 'compare_to_scan').pop().content));
  // 2.132.1: a copy of the finished part's own mesh, compared to answer a question: no verdict against it, no second STEP
  const own = path.join(D, 'own-levels'), poor = path.join(D, 'own-copy.stl');
  stl(own + '.stl', extrude(rect(-30, -20, 30, 20, 1), [], 9, 1)); fs.copyFileSync(own + '.stl', poor); fs.writeFileSync(own + '.step', 'ISO-10303-21;'); fs.writeFileSync(own + '.py', '# own-levels: the part Oakbloom built from the scan\n');
  const last = () => stored.filter(r => r.data.name === 'compare_to_scan').pop().content, files = () => fs.readdirSync(D).filter(f => /\.step$/.test(f)).length;
  const ask = () => turn('Where is it furthest from the scan?', [['cadquery__call_command', { id: 'file.export_stl', params: { path: path.join(D, 'other.stl') } }], ['compare_to_scan', { model: poor, scan }], 'At the top, 4 mm.']);
  add('assistant', 'Built.', { design: own + '.py' });
  const had = files(); await ask();
  assert(/^This is the finished part Oakbloom built; its STEP file .*own-levels\.step is up to date\.\nCompared the model/.test(last()) && /Scan to model:/.test(last()) && !/DOES NOT MATCH|Do not export|then compare again/.test(last()), last());
  assert(files() === had && stored.at(-1).content === 'At the top, 4 mm.', stored.at(-1).content);
  // another part than the finished one is still judged
  fs.appendFileSync(poor, 'x'); assert.strictEqual(agent.finishedStep(stored, poor, D), null);
  stl(poor, extrude(rect(-30, -20, 30, 20, 1), [], 8, 1)); await ask(); assert(!/finished part/.test(last()) && /DOES NOT MATCH|NO CLOSER/.test(last()), last());
  // 2.204: a part written in this answer that is clearly further from the scan than the first build is said to be so
  // (after the plain questions above nothing was added)
  add('assistant', 'Built.', { built: { step: own + '.step', w03: 100, w05: 100 } });
  await turn('Make it lower.', [['cadquery__call_command', { id: 'file.export_step', params: { path: path.join(D, 'lower.step') } }], ['compare_to_scan', { model: poor, scan }], 'Done, it is lower now.']);
  assert(/^Done, it is lower now\.\n\n\*Oakbloom: the part made in this answer is further from the scan than the first build \(\d+ % against 100 % within 0\.3 mm\), so the change has not worked\. The first build is untouched: .*own-levels\.step\.\*$/.test(stored.at(-1).content), stored.at(-1).content);
  // 2.215: not when that first build is of another scan in the chat
  add('user', 'And this one.'); stored.filter(r => r.data.built).forEach(r => { r.data.built.scan = 'other.stl'; });
  await turn('Make it lower.', [['cadquery__call_command', { id: 'file.export_step', params: { path: path.join(D, 'lower.step') } }], ['compare_to_scan', { model: poor, scan }], 'Done, it is lower now.']);
  assert.strictEqual(stored.at(-1).content, 'Done, it is lower now.');
  // of the same scan, but the user asked for that size: not "the change has not worked"
  stored.filter(r => r.data.built).forEach(r => { r.data.built.scan = path.basename(scan); });
  for (const [say, want] of [['Make it 8 mm high.', /drawn anew and differs more .* Some of that is the size you asked for; .*first build is untouched: .*own-levels\.step\.\*$/], ['Gör den 8 mm hög i stället, tack.', /ritad på nytt och skiljer sig mer .*måttet som du bad om/]]) {
    await turn(say, [['cadquery__call_command', { id: 'file.export_step', params: { path: path.join(D, 'lower.step') } }], ['compare_to_scan', { model: poor, scan }], 'Done.']);
    assert(want.test(stored.at(-1).content) && !/has not worked|inte lyckats/.test(stored.at(-1).content), stored.at(-1).content);
  }
  // 2.132.1: a part is never saved over the scan, and a file is not compared with itself
  const was = fs.readFileSync(scan), calls = cad.length, to = p => ({ path: p });
  await turn('Make the hole 10 mm.', [['cadquery__call_command', { id: 'file.export_stl', params: to(scan) }], ['cadquery__batch', { commands: [{ command: 'file.export_step', params: to(path.join(D, 'x.step')) }, { command: 'file.export_stl', params: { name: 'a', path: scan.toUpperCase() } }] }], ['compare_to_scan', { model: scan, scan }], 'Done.']);
  const tail = stored.filter(r => r.role === 'tool').slice(-3);
  assert(tail.slice(0, 2).every(r => /^Not run: scan-plate\.stl is the user's scan.*scan-plate-model\.stl/.test(r.content) && r.data.ok === false) && cad.length === calls && fs.readFileSync(scan).equals(was), tail.map(r => r.content).join('\n'));
  assert(/the same file/.test(tail[2].content), tail[2].content);
  const over = a => agent.overScan('cadquery__call_command', a, stored, D);
  assert(over({ id: 'c1', params: { command: 'file.export_stl', path: 'scan-plate.stl' } }) && !over({ id: 'file.export_stl', params: to(path.join(D, 'other.stl')) }) && !over({ id: 'mesh.import', params: to(scan) }) && !over({ id: 'file.export_stl', params: to(path.join(D, 'sub', 'scan-plate.stl')) }));
  // a program with shortened tools still brings tool_help
  full = [...cq, ...wordy]; shown = mcp.fitDefs(full).defs;
  assert((await turn('Hi', ['Hello.']))[0].tools.includes('tool_help'));
  fs.rmSync(D, { recursive: true, force: true });
  console.log('T130 TOKENS TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
