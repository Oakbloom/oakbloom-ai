// 2.58 unit test: always get a part, and stop on lack of progress (not on a clock).
// - bestpart.commands(): part_sketches' data -> CAD commands (pieces, gear disc + one gap + pattern, cuts)
// - bestpart.progress(): better compares give more rounds; no better compare twice, or the same steps failing, ends the job
// - agent.run(): Oakbloom saves the best part so far as a STEP, builds the pieces itself when the model made no part,
//   asks a model that no longer gets closer to finish, and sends the model nothing new.
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const BP = require('../addons/scan-to-cad/lib/bestpart.js');
const p3 = require('../app/core/lib/parts3d.js');
const agent = require('../app/core/lib/agent.js');
const { rect, circ, extrude, stl } = require('./meshmaker.js');

// ---- 1. commands ----
const data = { along: 'z', plane: 'XY', levels: [
  { from: 0, to: 5, outlines: [{ points: [[-30, -20], [30, -20], [30, 20], [-30, 20]] }] },
  { from: 5, to: 12.5, outlines: [{ circle: true, centre: [0, 0], d: 20 }] },
  { from: 12.5, to: 20, outlines: [{ teeth: 16, centre: [1, 2], tip: 40.1, root: 35, gap: [[40.5, -2], [35, -1], [35, 1], [40.5, 2]] }] }],
  cuts: [{ through: true, circle: true, centre: [0, 0], d: 8, cuts: [[[3, -1], [5, -1], [5, 1], [3, 1]]] }, { from: 2, to: 5, points: [[10, 10], [14, 10], [14, 14], [10, 14]] }] };
const C = BP.commands(data);
const by = c => C.filter(x => x.command === c);
assert.deepStrictEqual(by('solid.extrude').map(x => x.params.operation), ['new', 'join', 'join', 'cut', 'cut', 'cut', 'cut']);
assert.deepStrictEqual(by('solid.extrude')[5].params, { sketch: 'c4k1', through_all: true, direction: 'symmetric', operation: 'cut' }, 'the keyway in its own sketch, cut the same way');
assert.deepStrictEqual(by('sketch.create').map(x => x.params.offset), [0, 5, 12.5, 12.5, undefined, undefined, 2], 'every piece and blind cut at its own offset');
assert.strictEqual(by('solid.extrude')[1].params.distance, 7.5);
const disc = by('sketch.circle.center').find(x => x.params.sketch === 'p3');
assert.strictEqual(disc.params.diameter, 80.2, 'gear disc at the tip diameter');
const pat = by('solid.pattern.circular')[0];
assert.deepStrictEqual(pat.params, { features: ['g3'], axis: { origin: [1, 2, 12.5], dir: [0, 0, 1] }, count: 16 });
assert.deepStrictEqual(by('solid.extrude')[4].params, { sketch: 'c4', through_all: true, direction: 'symmetric', operation: 'cut' });
assert.deepStrictEqual(BP.to3d('XZ', [3, 4], 7), [3, 7, -4]); assert.deepStrictEqual(BP.to3d('YZ', [3, 4], 7), [7, 3, 4]);
assert.deepStrictEqual(BP.commands(null), []);
// 2.59 named sizes: heights h1.. bottom up, thickness = difference of two heights, rectangle length/width, round piece and
// hole diameters (one name per hole size), teeth count; names first; no d<number> names.
const N = BP.commands({ ...data, cuts: [...data.cuts, { through: true, circle: true, centre: [10, 0], d: 8.02 }] }, { named: true });
const names = N.filter(c => c.command === 'parameters.add').map(c => c.params.name);
assert.deepStrictEqual(names, ['h1', 'h2', 'h3', 'h4', 'h5', 'p1_len', 'p1_wid', 'p2_dia', 'tip_dia', 'teeth', 'hole1_dia']);
assert(N.slice(0, names.length).every(c => c.command === 'parameters.add'), 'names before features');
assert(!names.some(x => /^d\d+$/.test(x)));
assert.deepStrictEqual(N.find(c => c.command === 'parameters.add' && c.params.name === 'teeth').params, { name: 'teeth', expression: '16', unit: '' });
const ext = N.filter(c => c.command === 'solid.extrude').map(c => c.params.distance);
assert.deepStrictEqual(ext.slice(0, 3), ['h3 - h1', 'h4 - h3', 'h5 - h4']);
assert.deepStrictEqual(N.find(c => c.command === 'sketch.line' && c.params.sketch === 'p1').params.points[0], ['0 - p1_len/2', '0 - p1_wid/2']);
assert.strictEqual(N.filter(c => c.params.diameter === 'hole1_dia').length, 2, 'same hole size, one name');
assert.strictEqual(N.find(c => c.params.name === 'hole1_dia').params.expression, '8.01 mm', 'the shared value is the mean');
assert.strictEqual(N.find(c => c.command === 'solid.pattern.circular').params.count, 'teeth');
assert(BP.failed({ ok: true, text: '{"success": false, "error": "no"}' }) && BP.failed({ ok: false }) && !BP.failed({ ok: true, text: '{"success": true}' }));

// ---- 2. progress ----
let P = BP.progress(40);
assert.strictEqual(P.limit(), 40);
assert(P.compared({ w03: 50, b03: 60 }, 30)); assert.strictEqual(P.limit(), 50, 'a better part gives more rounds');
assert(P.compared({ w03: 70, b03: 80 }, 45)); assert.strictEqual(P.limit(), 65);
assert(!P.compared({ w03: 70.2, b03: 80.3 }, 47)); assert(!P.stop, 'one compare no better: go on');
assert(!P.compared({ w03: 69, b03: 80 }, 49)); assert(!P.stop, 'two, but only 4 rounds since the best: go on');
assert(!P.compared({ w03: 69, b03: 80 }, 52)); assert.strictEqual(P.stop, 'no closer');
P = BP.progress(40);
for (let i = 0; i < 4; i++) P.round([{ name: 'cad__call_command', ok: false, text: `Error from the connector: sketch s${i} not found` }, { name: 'x', ok: true }]);
assert(!P.stop); P.round([{ name: 'cad__call_command', ok: false, text: 'Error from the connector: sketch s9 not found' }]); assert.strictEqual(P.stop, 'same error', 'the same error five times (numbers aside)');
P = BP.progress(40);
for (let i = 0; i < 5; i++) P.round([{ name: 'a', ok: false, text: `Error ${'xyz'[i % 3]}${i}` }, { name: 'b', ok: false, text: `bad ${'pq'[i % 2]}` }]);
P.round([{ name: 'a', ok: true }]); assert(!P.stop, 'a step that works resets the run');
P = BP.progress(40); for (let i = 0; i < 6; i++) P.round([{ name: 'a', ok: false, text: 'Error ' + 'abcdef'[i] }]); assert.strictEqual(P.stop, 'failing');
P = BP.progress(40); for (let i = 0; i < 9; i++) P.round([{ name: 'a', ok: true, notWritten: true }]); assert(!P.stop);
P = BP.progress(200); assert.strictEqual(P.limit(), BP.MAX_ROUNDS, 'a ceiling stays');

// ---- 3. the loop ----
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't58-'));
const scan = path.join(D, 'scan-plate.stl'), good = path.join(D, 'good.stl'), bad = path.join(D, 'bad.stl'), worse = path.join(D, 'worse.stl');
const plateWith = h => extrude(rect(-30, -20, 30, 20, 1), [circ(0, 0, 4, 32, true)], h, 1);
const plateW = w => extrude(rect(-w, -20, w, 20, 1), [circ(0, 0, 4, 32, true)], 5, 1);
stl(scan, plateWith(5)); fs.copyFileSync(scan, good); stl(bad, plateW(24)); stl(worse, plateW(18)); fs.copyFileSync(worse, path.join(D, 'worse2.stl'));   // about 75 % and 57 % within 0.3 mm
const worse2 = path.join(D, 'worse2.stl'), parts = p3.tools(p => p);

let edgeFile = null, rounded = false, fakeBuilds = null, slowMs = 0;
const BROKE = { ok: false, text: 'Error: CadQuery could not do this: the CAD program broke off in the middle of this step, before it was done. Most often the step needed more memory than Oakbloom lets its CAD work take', summary: 'broke off' };
async function job(script, { approval = false, choice = 'once', chat = 'x', before = false, pics = null } = {}) {
  // every job here is a chat of its own: an earlier chat's parts would keep their names (2.215, t231_own_parts_unit.js)
  for (const f of fs.readdirSync(D)) if (/^scan-plate-(levels|sides|skin|pieces|best)(-\d+)?\./.test(f)) fs.unlinkSync(path.join(D, f));
  const stored = [], events = [], cad = [], reqs = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'This is a 3D scan of a part.', data: { files: [{ name: 'scan-plate.stl' }] } });   // (2.203: words that ask for a CAD part start Oakbloom's own build without the model: t203_scan_ask_unit.js; here the model asks)
  if (before) stored.push({ id: ++id, role: 'assistant', content: 'The part is built.', data: { partFiles: ['scan-plate-levels.step'] } }, { id: ++id, role: 'user', content: 'What sizes does it have?', data: {} });
  const cadDef = { type: 'function', function: { name: 'cad__call_command', description: '[CAD] Run one command.', parameters: { type: 'object', properties: { id: { type: 'string' }, params: { type: 'object' } } } } };
  const cadRun = async args => {
    cad.push(args);
    const p = args.params || {};
    if (args.id === 'file.new') rounded = false;
    if (args.id === 'solid.fillet' || args.id === 'solid.chamfer') { if (JSON.stringify(p).includes('99')) return { ok: true, text: '{"success": false, "error": "radius too large"}' }; rounded = true; }
    if (args.id === 'file.export_stl') fs.copyFileSync(rounded && edgeFile ? edgeFile : scan, p.path);
    if (args.id === 'file.export_step') fs.writeFileSync(p.path, 'ISO-10303-21;');
    // 2.99: Oakbloom's own builds, faked: a picker answer, then scan.levels / scan.sides that write the files they name
    if (fakeBuilds && args.id === 'scan.pick') return { ok: true, text: JSON.stringify({ share: [0.5, 0.5, 0.5], first: 'pieces' }), summary: 'done' };
    if (fakeBuilds && (args.id === 'scan.levels' || args.id === 'scan.sides')) {
      const k = args.id.slice(5); if (slowMs) await new Promise(ok => setTimeout(ok, slowMs)); fs.copyFileSync(fakeBuilds[k], p.stl); fs.writeFileSync(p.step, 'ISO-10303-21; ' + k);
      fs.writeFileSync(p.design, `# ${path.basename(p.design, '.py')}: made by ${k}\n`);
      const info = JSON.stringify({ valid: true, faces: k === 'sides' ? 23 : 9, volume: 1000, levels: [2, 1], regions: 3, seconds: 1, design: p.design, names: ['top_1'], round_holes: [], ...(k === 'sides' ? { sides: 3 } : {}) });
      // 2.212: the CAD program broke off for lack of memory: before the part was done, or after it (in its feature list)
      if (fakeBuilds.short && fakeBuilds.short.includes(k)) { for (const x of [p.step, p.stl, p.design]) fs.unlinkSync(x); return BROKE; }
      if (fakeBuilds.late === k) { fs.writeFileSync(p.step.replace(/\.step$/, '-saved.json'), info); return BROKE; }
      return { ok: true, text: info, summary: 'done' };
    }
    if (args.id === 'oops') return { ok: false, text: 'Error from the connector: unknown command oops', summary: 'unknown' };
    return { ok: true, text: '{"success": true}', summary: 'done' };
  };
  const connectors = { has: n => n.startsWith('cad__'), needsApproval: () => approval, notes: () => [{ name: fakeBuilds ? 'CadQuery' : 'CAD', partsDir: D, scan: true }],
    label: n => n, connectorOf: n => ({ id: 'cad1', name: fakeBuilds ? 'CadQuery' : 'CAD', tool: n }), fullDefs: () => [cadDef], version: 1, approve: async () => choice, execute: (n, a) => cadRun(a) };
  const tools = { definitions: () => [...parts.DEFS, cadDef], label: n => n,
    execute: async (name, args) => (parts.has(name) ? parts.execute(name, args, 'chat-' + Math.random()) : cadRun(args)) };
  const llama = { streamChat: async ({ messages, tools: t }) => {
    reqs.push({ messages, tools: t });
    const next = script.shift() || 'I could not finish the part.';
    const calls = typeof next === 'string' ? [] : next.map((c, i) => ({ id: `c${reqs.length}-${i}`, name: c[0], arguments: JSON.stringify(c[1]) }));
    return { content: typeof next === 'string' ? next : '', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 };
  } };
  await agent.run({ llama, store, tools, connectors, chatId: chat, model: 'test-model', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null, ...(pics ? { saveImage: b => { pics.saved.push(b); return { id: 'img' + pics.saved.length }; }, buildPictures: pics.on } : {}) });
  const answer = stored.filter(r => r.role === 'assistant').pop();
  return { stored, events, cad, reqs, answer: answer ? answer.content : '' };
}
const cmd = (id, params = {}) => ['cad__call_command', { id, params }];
const cmp = model => ['compare_to_scan', { model, scan }];

(async () => {
  // A-F: the model builds first (app first switched off).
  process.env.OAK_OFF = 'appfirst';
  // A. The model reads the sketches, does one step and gives up: Oakbloom builds the pieces itself.
  let r = await job([[['part_sketches', { path: scan }]], [cmd('sketch.create', { name: 'x', plane: 'XY' })], 'Sorry, I could not build it.']);
  const ids = r.cad.map(c => c.id);
  assert.strictEqual(ids[1], 'design.use', ids.join(' '));   // 2.92: a new build first lets go of an earlier build's part
  assert.strictEqual(ids[2], 'file.new', ids.join(' '));
  assert(ids.includes('solid.extrude') && ids.includes('file.export_step') && ids.includes('file.export_stl'), ids.join(' '));
  assert(fs.existsSync(path.join(D, 'scan-plate-pieces.step')));
  assert(/Oakbloom built the pieces from the sketches itself: .*scan-plate-pieces\.step \(100 % of the scan within 0\.3 mm\)/.test(r.answer), r.answer);
  assert(r.answer.startsWith('Sorry, I could not build it.'), 'the model\'s own answer stays first');
  const sentTexts = JSON.stringify(r.reqs.map(q => q.messages));
  assert(!/pieces\.step|Oakbloom built/.test(sentTexts), 'nothing of this reaches the model in this answer');

  // B. The model gets closer, then twice no closer: asked to finish, ends without STEP: the best part is saved.
  r = await job([[cmd('sketch.create')], [cmp(worse)], [cmp(bad)], [cmd('a')], [cmd('b')], [cmd('c')], [cmp(worse)], [cmd('d')], [cmd('e')], [cmp(worse2)], [cmd('f')], [cmd('g')], 'Here is what I have.']);
  const exp = r.cad.filter(c => c.id === 'file.export_step').map(c => path.basename(c.params.path));
  assert.deepStrictEqual(exp, ['scan-plate-best.step', 'scan-plate-best.step'], 'saved at each better compare: ' + exp);
  const lastReq = r.reqs[r.reqs.length - 1].messages; if (process.env.DBG) console.log(r.reqs.length, JSON.stringify(lastReq.slice(-2)).slice(0, 600), r.events.filter(e => e.type === 'status').map(e => e.text));
  assert(/Please answer now with what you have found so far/.test(JSON.stringify(lastReq.slice(-1))), 'asked to finish after two compares no closer');
  assert(r.reqs.length === 12, `stopped after the second compare that was no closer (the 12th: the final round once more without tools, as the model called one) (${r.reqs.length} requests)`);
  assert(r.events.some(e => e.type === 'status' && /no longer getting closer/.test(e.text)));
  assert(/no STEP file was exported at the end, so Oakbloom saved the closest version from this answer: .*scan-plate-best\.step/.test(r.answer), r.answer);

  // C. The model exports its STEP after its best compare: Oakbloom's copy is removed, nothing is added.
  r = await job([[cmd('sketch.create')], [cmp(good)], [cmd('file.export_step', { path: path.join(D, 'mine.step') })], 'Done: mine.step.']);
  assert.strictEqual(r.answer, 'Done: mine.step.');
  assert(!fs.existsSync(path.join(D, 'scan-plate-best.step')), 'the best copy is removed when the model\'s own STEP is that part');

  // C2. The model's last version is clearly worse than its best: the best copy stays and the answer names it
  // (test round 258, gear: 91 % kept no file because the stored score had no total).
  r = await job([[cmd('sketch.create')], [cmp(bad)], [cmp(worse)], [cmd('file.export_step', { path: path.join(D, 'mine2.step') })], 'Done: mine2.step.'], { chat: 'c2' });
  assert(/an earlier version in this answer was closer to the scan \(76 % within 0\.3 mm, the last one 57 %\)\. It is saved as .*scan-plate-best\.step/.test(r.answer), r.answer);
  assert(fs.existsSync(path.join(D, 'scan-plate-best.step')));

  // D. The same step keeps failing: asked to finish; no sketches read and no compare, so nothing is built.
  r = await job(Array.from({ length: 12 }, () => [cmd('oops', { n: Math.random() })]));
  assert(r.reqs.length <= 8, `stopped after the failing steps (${r.reqs.length} requests)`);
  assert(!r.cad.some(c => c.id === 'file.new'));

  // E. A program that asks before each change: once the user said yes in this chat, Oakbloom's own build goes ahead
  // (2026-12-17); with no yes in the chat, Oakbloom runs nothing of its own.
  r = await job([[['part_sketches', { path: scan }]], [cmd('sketch.create')], 'Sorry.'], { approval: true });
  assert(r.cad.some(c => c.id === 'file.new') && /built the pieces/.test(r.answer), r.cad.map(c => c.id).join(' '));
  r = await job([[['part_sketches', { path: scan }]], [cmd('sketch.create')], 'Sorry.'], { approval: true, choice: 'deny', chat: 'y' });
  assert(!r.cad.some(c => c.id === 'file.new' || c.id === 'file.export_step'), 'no yes in this chat: nothing of Oakbloom\'s own');
  r = await job([[['part_sketches', { path: scan }]], [cmd('sketch.create')], 'Sorry.'], { approval: true, choice: 'deny' });
  assert(r.cad.some(c => c.id === 'file.new'), 'a yes earlier in the same chat counts');

  // G. App first (OAK_APPFIRST=1, a test switch until the A/B decides): the pieces are built when the sketches are read,
  // and the model gets that design's comparison with the sketches' answer.
  // 2.64: the comparison of Oakbloom's own build may still list places: the model fixes them (test switch appdone keeps that path).
  process.env.OAK_OFF = 'appdone';
  r = await job([[['part_sketches', { path: scan }]], [cmd('file.export_step', { path: path.join(D, 'fixed.step') })], 'Done.'], { chat: 'g' });
  const sk = r.stored.find(m => m.role === 'tool' && m.data.name === 'part_sketches').content;
  assert(/Oakbloom has already built these pieces and cuts in CAD .*scan-plate-pieces\.step\. Do not build them again/.test(sk), sk.slice(-600));
  assert(/the model matches the scan|NEARLY|matches/i.test(sk), 'the comparison follows');
  assert.strictEqual(r.cad.filter(c => c.id === 'file.new').length, 1, 'built once');
  assert(/^Done\.\n\n\*Oakbloom saved the design with its sizes as named values \(h1, h2, p1_len, p1_wid, hole1_dia\) in .*scan-plate-pieces\.sc: it opens in CAD, where changing a value changes the part\. A STEP file opens in any CAD program, but as a plain solid without the named sizes\.\*$/.test(r.answer), r.answer);
  assert(r.cad.some(c => c.id === 'file.save_as' && /pieces\.sc$/.test(c.params.path)));
  // 2.59.2: the files named in that line get a Show in folder button (stored with the answer, shown on screen only)
  assert(r.events.some(e => e.type === 'partFiles' && e.files.includes('scan-plate-pieces.sc')), JSON.stringify(r.events.filter(e => e.type === 'partFiles')));
  assert.deepStrictEqual(r.stored.filter(m => m.role === 'assistant').pop().data.partFiles, ['scan-plate-pieces.sc']);
  assert(!/named values|pieces\.sc/.test(JSON.stringify(r.reqs.map(q => q.messages))), 'the model is not told about the names');
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'g2b', approval: true });
  assert(/saved the closest version from this answer: .*scan-plate-pieces\.step/.test(r.answer), 'the model exported nothing: the pieces are named: ' + r.answer);
  delete process.env.OAK_OFF;
  // 2.91: Oakbloom's own build already matches: Oakbloom writes the answer itself from what it built; the model is not
  // asked again (its own text after a correct build invented details and took minutes).
  r = await job([[['part_sketches', { path: scan }]], 'Never asked for.'], { chat: 'gA' });
  assert.strictEqual(r.reqs.length, 1, 'no model round after the build: ' + r.reqs.length);
  assert(/^The part is built and saved as a STEP file: .*scan-plate-pieces\.step\n\n- Against the scan: \d+ % within 0\.1 mm, \d+ % within 0\.3 mm, \d+ % within 0\.5 mm\.\n\n\*Oakbloom saved the design with its sizes/s.test(r.answer) && !/Never asked/.test(r.answer), r.answer);
  assert(/Oakbloom has described it to the user\.$/.test(r.stored.find(m => m.role === 'tool' && m.data.name === 'part_sketches').content));
  assert(r.events.some(e => e.type === 'partFiles') && r.events.some(e => e.type === 'done'), 'files and the end are sent');
  // 2.95: the model starts drawing without asking for the sketches: Oakbloom traces the scan and builds itself; the
  // model's own step is not run. Not when the chat already has a part, and not with two scans.
  r = await job([[cmd('file.new')], 'Never asked for.'], { chat: 'gF' });
  assert.strictEqual(r.reqs.length, 1, 'no model round after the build: ' + r.reqs.length);
  assert(/^The part is built and saved as a STEP file: .*scan-plate-pieces\.step/.test(r.answer), r.answer);
  const tF = r.stored.find(m => m.role === 'tool');
  assert(/^This step was not run\. A part is built from a scan/.test(tF.content) && /Oakbloom has described it to the user\.$/.test(tF.content), tF.content.slice(0, 200));
  assert.strictEqual(r.cad[0].id, 'design.use', "the model's own file.new was not run first: " + r.cad.slice(0, 3).map(c => c.id).join(' '));
  r = await job([[cmd('parameters.list')], 'Listed.'], { chat: 'gF2', before: true });
  assert(r.cad.length === 1 && r.cad[0].id === 'parameters.list' && r.answer === 'Listed.', 'a chat that already has its part is left alone: ' + r.cad.map(c => c.id).join(' '));
  process.env.OAK_OFF = 'appanswer';
  // 2.64: Oakbloom's own build already matches: the model is told the part is finished and answers; no export, no compare,
  // no STEP nudge, no "closest version" note, and the pieces' STEP stays.
  r = await job([[['part_sketches', { path: scan }]], 'The STEP file is saved: the plate, 60 x 40 x 5 mm with one hole.'], { chat: 'gd' });
  const skd = r.stored.find(m => m.role === 'tool' && m.data.name === 'part_sketches').content;
  assert(/Oakbloom has already built the part .*scan-plate-pieces\.step\. Its comparison with the scan:/.test(skd), skd.slice(-700));
  assert(/The part is finished and its STEP file is saved: do not call any more tools\. Give your answer now/.test(skd));
  assert(!/export STEP|then compare again/.test(skd.slice(skd.indexOf('Oakbloom has already'))), 'no "export STEP" or "compare again" left in it: ' + skd.slice(-700));
  assert.strictEqual(r.reqs.length, 2, 'one answer after the sketches: ' + r.reqs.length);
  assert(!r.events.some(e => e.type === 'status' && /not exported yet/.test(e.text)), 'no STEP nudge');
  assert(/^The STEP file is saved: the plate.*\n\n\*Oakbloom saved the design with its sizes/s.test(r.answer) && !/closest version/.test(r.answer), r.answer);
  assert(fs.existsSync(path.join(D, 'scan-plate-pieces.step')), 'the STEP stays');
  // A model that goes on with tools anyway is asked to answer after two more steps.
  r = await job([[['part_sketches', { path: scan }]], [cmp(good)], [cmp(good)], [cmp(good)], [cmp(good)], 'Done.'], { chat: 'ge' });
  const asked = r.reqs.findIndex(q => q.messages.some(m => m.role === 'user' && /Do not call any more tools/.test(m.content)));
  assert.strictEqual(asked, 3, 'answer asked for after two more steps (request ' + asked + ')');
  assert.strictEqual(r.stored.filter(m => m.role === 'tool' && m.data.name === 'compare_to_scan').length, 2, 'no compare after that');
  delete process.env.OAK_OFF;
  // A program that asks before changes: Oakbloom asks once, on its own card, before building.
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'g2', approval: true });
  assert(r.events.some(e => e.type === 'approve' && /Build the part from the traced sketches/.test(e.label)), 'asked once');
  assert(/already built/.test(r.stored.find(m => m.role === 'tool').content));
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'g3', approval: true, choice: 'deny' });
  assert(!/already built/.test(r.stored.find(m => m.role === 'tool').content) && !r.cad.length, 'a no: nothing built');

  // H. 2.61: measured edges are built by Oakbloom one point at a time; a refused one is left out; they stay only when
  // the part matches at least as well (here: the export after them is the scan itself), else the pieces are built again.
  const sOf = p3.sketchesOf, E = [{ kind: 'fillet', size: 2, by: 'edges', at: [[1, 2, 3], [99, 0, 0]] }, { kind: 'round', size: 1, by: 'faces', at: [[0, 0, 5]] }, { kind: 'chamfer', size: 1, by: 'edges', at: [[30, 0, 5]] }];
  const FILL = [{ plane: 'XY', offset: 5, distance: 1, loops: [[[0, 0], [5, 0], [5, 5]]] }];
  const LOFTS = [{ plane: 'XZ', sections: [{ offset: 0, loop: [[0, -5], [4, -5], [4, -9]] }, { offset: 3, loop: [[0, -5], [4, -5], [4, -8]] }] }];
  p3.sketchesOf = f => { const d = sOf(f); return d && { ...d, edges: E, fill: FILL, lofts: LOFTS }; };
  edgeFile = good; process.env.OAK_FILL = 'slabs';   // stepped slabs: a test switch (smooth lofts are the default since 2.63)
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'h' });
  const eids = r.cad.map(c => c.id);
  assert.deepStrictEqual(r.cad.filter(c => /^solid\.(fillet|chamfer)$/.test(c.id)).map(c => c.params), [{ edges: [[1, 2, 3]], radius: 'fillet1_r' }, { edges: [[99, 0, 0]], radius: 'fillet1_r' }, { faces: [[0, 0, 5]], radius: 'round1_r' }, { edges: [[30, 0, 5]], distance: 'chamfer1_c' }], 'one point per call (2.70: grouping tried and left off); named; a round refused as too large is not tried again with its plain number (2.70) nor as only that edge (2.80)');
  assert.deepStrictEqual(r.cad.filter(c => c.id === 'parameters.add').map(c => c.params).slice(-3), [{ name: 'fillet1_r', expression: '2 mm' }, { name: 'round1_r', expression: '1 mm' }, { name: 'chamfer1_c', expression: '1 mm' }]);
  assert.strictEqual(eids.filter(x => x === 'file.new').length, 1, 'kept: not built again');
  assert(eids.lastIndexOf('file.export_step') > eids.lastIndexOf('solid.chamfer'), 'the STEP has the edges');
  assert(/scan-plate-pieces\.step \(with 1 slab for slopes and ribs and 3 rounded edges and chamfers\)/.test(r.stored.find(m => m.role === 'tool').content), r.stored.find(m => m.role === 'tool').content.slice(-500));
  assert(eids.indexOf('solid.fillet') > r.cad.findIndex(c => c.id === 'sketch.create' && c.params.name === 's1'), 'slabs before edges');
  edgeFile = worse;
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'h2' });
  const ids2 = r.cad.map(c => c.id);
  assert.strictEqual(ids2.filter(x => x === 'file.new').length, 2, 'worse with the edges: the pieces again, without them');
  assert(ids2.lastIndexOf('file.new') > ids2.lastIndexOf('solid.chamfer') && ids2.lastIndexOf('file.export_step') > ids2.lastIndexOf('file.new'));
  assert(!/rounded edges/.test(r.stored.find(m => m.role === 'tool').content) && /with 1 slab /.test(r.stored.find(m => m.role === 'tool').content));
  assert.strictEqual(r.cad.filter(c => c.id === 'sketch.create' && c.params.name === 's1').length, 2, 'the kept slabs are built again with the pieces');
  assert(ids2.lastIndexOf('file.new') < r.cad.map(c => c.params && c.params.name).lastIndexOf('s1'));
  delete process.env.OAK_FILL; edgeFile = good;
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'h4' });
  assert(!r.cad.some(c => c.params && c.params.name === 's1') && r.cad.some(c => c.id === 'solid.fillet'), 'by default: edges, no slabs');
  const lo = r.cad.find(c => c.id === 'solid.loft');
  assert(lo && JSON.stringify(lo.params) === JSON.stringify({ sections: [{ sketch: 'l1s1' }, { sketch: 'l1s2' }], operation: 'join' }), 'by default: a smooth loft through its sections');
  assert(r.cad.findIndex(c => c.id === 'solid.loft') < r.cad.findIndex(c => c.id === 'solid.fillet'), 'lofts before edges');
  assert(/with smooth lofts for slopes and ribs and 3 rounded edges and chamfers/.test(r.stored.find(m => m.role === 'tool').content), r.stored.find(m => m.role === 'tool').content.slice(-300));
  // 2.65: a finished part's "as close as the sketches get" line says what Oakbloom already added (not offered again as missing).
  { const t = r.stored.find(m => m.role === 'tool').content; if (/AS CLOSE AS THE SKETCHES GET/.test(t)) assert(/Oakbloom already added smooth lofts/.test(t) && !/the rest is slopes, ribs and rounded edges/.test(t), t.slice(-900)); }
  // neither side may drop by more than a point, even when the sum rises
  assert(!BP.notWorse({ w03: 88, b03: 81, w01: 61, b01: 55 }, { w03: 81, b03: 83, w01: 58, b01: 59 }));
  assert(BP.notWorse({ w03: 81, b03: 83, w01: 58, b01: 59 }, { w03: 80, b03: 80, w01: 57, b01: 56 }));
  process.env.OAK_OFF = 'edges,fill';
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'h3' });
  assert(!r.cad.some(c => c.id === 'solid.fillet' || c.id === 'solid.loft' || (c.params && c.params.name === 's1')), 'test switches: no edges, no slabs or lofts');
  delete process.env.OAK_OFF;
  p3.sketchesOf = sOf; edgeFile = null;

  // F. Zero cost to the model: the tools and instructions are what 2.57 sent (no new text, no new tool).
  assert(!JSON.stringify(r.reqs[0]).match(/best part|pieces from the sketches|-best\.step/));
  // 2.99: built along one direction but far from the scan (a slot from the side left filled): the build from its
  // sides is made as well and, being clearly closer, takes the levels build's place under the same names.
  const near = path.join(D, 'near.stl'); stl(near, plateW(28));   // not close, but nearly flat levels (over 80 % within 0.5 mm)
  fakeBuilds = { levels: near, sides: good };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd1' });
  const idsS = r.cad.map(c => c.id);
  assert(idsS.includes('scan.levels') && idsS.includes('scan.sides'), idsS.join(' '));
  const lv = n => path.join(D, 'scan-plate-levels.' + n), sdn = n => path.join(D, 'scan-plate-sides.' + n);
  assert(fs.readFileSync(lv('step'), 'utf8').endsWith('sides') && !fs.existsSync(sdn('step')) && !fs.existsSync(sdn('stl')) && !fs.existsSync(sdn('py')), 'the sides build under the levels names, nothing left over');
  assert.strictEqual(fs.readFileSync(lv('py'), 'utf8'), '# scan-plate-levels: made by sides\n', 'its script carries its new name');
  assert(/23 faces/.test(r.answer) && /scan-plate-levels\.step/.test(r.answer), r.answer);
  fakeBuilds = { levels: good, sides: bad };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd2' });
  assert(!r.cad.some(c => c.id === 'scan.sides') && fs.readFileSync(lv('step'), 'utf8').endsWith('levels'), 'a levels build that is close is the answer: no sides build');
  fakeBuilds = { levels: near, sides: worse2 };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd3' });
  assert(r.cad.some(c => c.id === 'scan.sides') && !fs.existsSync(sdn('step')) && !fs.existsSync(sdn('py')), 'a sides build that is no closer is removed again');
  // 2.212: memory ran out after the part was saved: the part stays, nothing else is built, no file is left behind
  fakeBuilds = { levels: good, sides: bad, late: 'levels' };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'mem1' });
  assert(!r.cad.some(c => c.id === 'scan.sides' || c.id === 'solid.extrude') && /One solid of 9 faces/.test(r.answer) && /scan-plate-levels\.step/.test(r.answer) && !/memory/.test(r.answer), 'a finished part is not lost: ' + r.answer);
  assert(!fs.existsSync(path.join(D, 'scan-plate-levels-saved.json')), 'the note about it is taken away');
  // memory ran out before: another build is the answer, and the answer says why
  fakeBuilds = { levels: good, sides: good, short: ['levels', 'sides'] };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'mem2' });
  assert(/scan-plate-pieces\.step/.test(r.answer) && /needed more memory than its CAD work may take/.test(r.answer), 'the user is told that memory ran out: ' + r.answer);
  // the same when the model goes on from Oakbloom's build and writes the answer itself (seen on a real computer: not said)
  process.env.OAK_OFF = 'appdone';
  r = await job([[['part_sketches', { path: scan }]], [cmd('file.export_step', { path: path.join(D, 'fixed.step') })], 'Klart.'], { chat: 'mem3' });
  assert(r.answer.startsWith('Klart.') && r.answer.split('needed more memory than its CAD work may take').length === 2, 'said once under the model\'s own answer: ' + r.answer);
  delete process.env.OAK_OFF;
  fakeBuilds = { levels: good, sides: bad };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'mem2' });
  assert(!/memory/.test(r.answer), 'and not again when it did not');
  // 2.202: the status line is sent again while a long step runs (it stood still for up to 20 minutes), in every step,
  // and once a first version exists the line says so and names its file while the next one is built.
  process.env.OAK_STAGE_MS = '40'; slowMs = 250;
  fakeBuilds = { levels: near, sides: good };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd4' });
  let st = r.events.filter(e => e.type === 'status' && /building the part/.test(e.text)).map(e => e.text);
  assert(st.filter(t => /flat levels, walls and holes/.test(t)).length >= 3, 'the levels step is said again while it runs: ' + st.join(' | '));
  const st2 = st.filter(t => /three sides as well/.test(t));
  assert(st2.length >= 3 && st2.every(t => /; first version ready: \d+ % within 0\.5 mm, scan-plate-levels\.step \(\d+ min so far\)/.test(t)), 'the first version is named while the second is built: ' + st2.join(' | '));
  fakeBuilds = { levels: near, sides: worse2 };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd5' });
  st = r.events.filter(e => e.type === 'status' && /pieces and cuts/.test(e.text)).map(e => e.text);
  assert(st.length && st.every(t => /first version ready/.test(t)), 'the pieces that follow a first version say so: ' + st.join(' | '));
  // 2.203: after the build from the sides, the version that is ready is the second one, and the line says so
  fakeBuilds = { levels: worse2, sides: near };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'sd6' });
  st = r.events.filter(e => e.type === 'status' && /pieces and cuts/.test(e.text)).map(e => e.text);
  assert(st.length && st.every(t => /; a better version ready: \d+ % within 0\.5 mm/.test(t) && !/first version/.test(t)), 'after the sides build it is no first version any more: ' + st.join(' | ') + ' // ' + r.events.filter(e => e.type === 'status').map(e => e.text).slice(-6).join(' | '));
  const n0 = r.events.length; await new Promise(ok => setTimeout(ok, 150));
  assert.strictEqual(r.events.length, n0, 'nothing is said after the build has ended');
  delete process.env.OAK_STAGE_MS; slowMs = 0;
  assert(BP.memoryTight(1.5 * 2 ** 30, 32 * 2 ** 30) && BP.memoryTight(1.9 * 2 ** 30, 16 * 2 ** 30) && !BP.memoryTight(6 * 2 ** 30, 32 * 2 ** 30) && BP.memoryTight(4 * 2 ** 30, 64 * 2 ** 30) && !BP.memoryTight(NaN, 0), 'memory nearly full: under 8 % and at least under 2 GB');
  // 2.204: the answer names the places that are off (the comparison's own list), not only percentages
  const cmpN = p3.compare(near, scan);
  const sp = BP.saidPlaces(cmpN.text);
  assert(sp.length >= 2 && /^- (Shape in the scan that this part does not have|Surface on this part that the scan does not have)/.test(sp[0]) && /x -?[\d.]+.*\(up to [\d.]+ mm\)/.test(sp[0]) && /orange and red places/.test(sp[sp.length - 1]), 'a build that is off: its places are said: ' + JSON.stringify(sp) + cmpN.text);
  assert.deepStrictEqual(BP.saidPlaces(p3.compare(scan, scan).text), [], 'a build that matches: nothing is added');
  assert.deepStrictEqual(BP.saidPlaces('Places where the scan has shape the model does not match (over 0.3 mm):\n- x 1 to 2, y 0, z 3: up to 0.4 mm'), [], 'places under 0.5 mm are not named');
  fakeBuilds = null;
  // 2.97: a picture for each step of Oakbloom's own build, for the user only.
  let pics = { saved: [], on: true };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'pic1', pics });
  const bs = r.events.filter(e => e.type === 'buildShot');
  assert(bs.length >= 2 && bs.every(e => e.image && e.text), 'a picture per build step: ' + JSON.stringify(bs));
  assert(/against the scan/.test(bs[bs.length - 1].text), bs[bs.length - 1].text);
  assert(pics.saved.every(b => b.slice(1, 4).toString() === 'PNG'), 'the pictures are PNG files');
  const row = r.stored.find(m => m.role === 'tool' && m.data.name === 'part_sketches');
  assert.deepStrictEqual((row.data.buildShots || []).map(x => x.id), bs.map(e => e.image), 'kept with the step, so the chat shows them again');
  assert(!bs.some(e => (row.data.images || []).some(i => i.id === e.image)), 'not among the pictures a tool returns');
  assert(!/buildShot|Kept \(|Flat levels and walls, as|Pieces and cuts from the sketches:|img[0-9]/.test(JSON.stringify(r.reqs)), 'nothing of them reaches the model');
  pics = { saved: [], on: false };
  r = await job([[['part_sketches', { path: scan }]], 'Done.'], { chat: 'pic2', pics });
  assert(!r.events.some(e => e.type === 'buildShot') && !r.stored.some(m => m.data.buildShots), 'switched off in Setup: none');
  console.log('T58 BEST PART TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
