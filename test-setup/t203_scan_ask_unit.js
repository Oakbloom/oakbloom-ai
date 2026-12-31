// 2.203: a scan job asked for in plain words starts Oakbloom's own scan build by itself. Seen on a laptop: "Make a
// CAD part as a STEP file from the scan bracket.stl in my Parts folder" ran 12 minutes of the model's own mesh code
// and made no part. Nothing is added for the model: the app reads the words (lib/scanask.js).
// - scanask.job(): which wordings start a build (English, Swedish, spelling mistakes, attached or in the Parts
//   folder) and which must not (a question about the file, a new part without a scan, a comparison, a print).
// - agent.run(): the scan's outlines are read as the first step of the answer, without a model round, and the build
//   follows; a scan in the Parts folder works like an attached one; not after a part is built, not when the user named
//   another program; without CadQuery its card comes and no other program is started in that answer.
// - core.js: a 3D file named in the Parts folder makes a CAD chat (CadQuery is switched on for it).
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const SA = require('../app/core/lib/scanask.js');
const p3 = require('../app/core/lib/parts3d.js');
const agent = require('../app/core/lib/agent.js');
const { rect, circ, extrude, stl } = require('./meshmaker.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// ---- 1. the words ----
const parts = ['bracket.stl', 'gear.stl', 'plate.step', 'notes.txt', 'Motor_Mount-v2.STL'];
const yes = [
  ['Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.', [], 'bracket.stl'],
  ['make a cad part form the scan braket.stl', [], 'bracket.stl'],
  ['Gör en CAD-modell av skanningen bracket i mappen Parts', [], 'bracket.stl'],
  ['Kan du göra en STEP-fil av den här?', ['x.stl'], 'x.stl'],
  ['reverese enginer this scan please', ['x.STL'], 'x.STL'],
  ['Reverse-engineer the attached part', ['x.stl'], 'x.stl'],
  ['I need a paramtric model of gear.stl', [], 'gear.stl'],
  ['bracket.stl to STEP please', [], 'bracket.stl'],
  ['Turn this into a solid model I can edit', ['x.obj'], 'x.obj'],
  ['Konvertera gear.stl till step', [], 'gear.stl'],
  ['omvänd konstruktion av den här delen tack', ['d.stl'], 'd.stl'],
  ['Jag vill ha en parametrisk cad fil av motor_mount-v2.stl', [], 'Motor_Mount-v2.STL'],
  ['Use CadQuery to build a STEP file from the scan gear.stl', [], 'gear.stl'],
  ['Can you creat a CAD file from this STL?', ['scan 1.stl'], 'scan 1.stl'],
  ['Skapa en step fil från min skanning', ['del.stl'], 'del.stl'],
];
const no = [
  ['How many triangles does bracket.stl have?', []],
  ['What is an STL file?', []],
  ['Make a new bracket, 40 mm wide, as a STEP file', []],
  ['Compare plate.step with bracket.stl', []],
  ['Is bracket.stl watertight?', []],
  ['Convert bracket.stl to OBJ', []],
  ['Can you 3D print bracket.stl?', []],
  ['Make a STEP file of a simple gear with 20 teeth', []],
  ['what is the next step?', ['x.stl']],
  ['Show me bracket.stl', []],
  ['Make a CAD part from bracket.stl and gear.stl', []],
  ['How worn is this part? make a cad comparison', ['x.stl']],
  ['Hur stor är den här delen?', ['x.stl']],
  ['Jämför skanningen med cad-filen plate.step', ['x.stl']],
  ['Make a CAD part from these two scans', ['a.stl', 'b.stl']],
  ['Write a short story about a bracket', []],
  ['', ['x.stl']],
];
for (const [t, a, w] of yes) { const j = SA.job({ text: t, attached: a, parts }); ok(j && j.file === w, `starts a build: "${t}" -> ${j && j.file}`); }
for (const [t, a] of no) { const j = SA.job({ text: t, attached: a, parts }); ok(!j, `starts no build: "${t}" -> ${j && j.file}`); }
ok(SA.job({ text: 'Now make a STEP file of it', attached: [], earlier: ['old.stl'], parts }).file === 'old.stl', 'the one scan attached earlier in the chat');
ok(!SA.job({ text: 'Now make a STEP file of it', attached: [], earlier: ['old.stl', 'other.stl'], parts }), 'two earlier scans: not guessed');
// 2.215: several scans attached: the one that is named, or the first with the others left
{ const three = ['fot.stl', 'arm.stl', 'lock.stl'], sv = 'Gör en CAD-del som STEP-fil av den här skanningen.', J = (text, o = {}) => { const j = SA.job({ text, attached: three, parts: [], ...o }); return j && [j.file, ...(j.rest || [])].join(' '); };
  ok(J(sv) === 'fot.stl arm.stl lock.stl', 'the first, and which are left: ' + J(sv)); ok(J('Gör en CAD-del av skanningen arm') === 'arm.stl', 'the named one: ' + J('Gör en CAD-del av skanningen arm'));
  ok(J('Gör CAD-delar av de här skanningarna') === 'fot.stl arm.stl lock.stl', 'several parts'); ok(J('Make CAD parts from arm.stl and lock.stl') === 'arm.stl lock.stl', 'two of the three'); ok(!J('Make a CAD part from these three scans'), 'perhaps one part');
  ok(J('Scan to CAD is added. Make the CAD part from the scan fot.stl.', { attached: [], earlier: three, parts: three, before: sv }) === 'fot.stl arm.stl lock.stl', "the card's button"); ok(J('Scan to CAD is added. Use Scan to CAD for what I asked.', { attached: [], earlier: three, before: 'Make a STEP file from arm.stl' }) === 'arm.stl', "the card's button, one named"); }
ok(JSON.stringify(SA.named('open plate.step and bracket.stl', parts)) === JSON.stringify(['bracket.stl', 'plate.step']), 'files named with their endings');
ok(SA.named('make a bracket 40 mm wide', parts).length === 0, 'a word that is also a file name, with nothing about a scan: no file');
ok(SA.named('the scan gear in my Parts folder', parts)[0] === 'gear.stl', 'a file named without its ending, as a scan');

for (const x of ['arm.stl', 'now arm.stl please', 'nu arm', 'Gör en CAD-del av skanningen arm']) ok(SA.next(x, ['fot.stl', 'arm.stl']) === 'arm.stl', 'the next one: ' + x);
for (const x of ['Compare it with arm.stl', 'Jämför med arm.stl', 'How big is arm.stl?', 'arm.stl should be 3 mm thicker', 'make the foot thicker', 'fot.stl and arm.stl']) ok(!SA.next(x, ['fot.stl', 'arm.stl']), 'not a next one: ' + x);

// ---- 2. the loop ----
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't203a-'));
const scan = path.join(D, 'scan-plate.stl');
stl(scan, extrude(rect(-30, -20, 30, 20, 1), [circ(0, 0, 4, 32, true)], 5, 1));
const ptools = p3.tools(p => p);
async function job(words, script, { attached = true, before = false, named = false, cadquery = true, list = ['scan-plate.stl'], stopIn = null, files = ['scan-plate.stl'], sent = null, stopFor = '', on = null } = {}) {
  const stopper = new AbortController();
  const stored = on || [], events = [], cad = [], reqs = [], ran = []; let id = stored.length;
  const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  if (on) stored.push({ id: ++id, role: 'user', content: 'Continue.', data: { hidden: true, auto: 'continue' } });
  else if (before) stored.push({ id: ++id, role: 'user', content: 'Make a CAD part of this scan.', data: { files: files.map(name => ({ name })) } }, { id: ++id, role: 'assistant', content: 'The part is built.', data: { partFiles: ['scan-plate-levels.step'] } });
  if (!on) stored.push({ id: ++id, role: 'user', content: words, data: sent ? { files: sent.map(name => ({ name })) } : attached && !before ? { files: files.map(name => ({ name })) } : {} });
  const cadDef = { type: 'function', function: { name: 'cad__call_command', description: '[CAD] Run one command.', parameters: { type: 'object', properties: { id: { type: 'string' }, params: { type: 'object' } } } } };
  const sugDef = { type: 'function', function: { name: 'suggest_tool', description: 'Offer a program.', parameters: { type: 'object', properties: { id: { type: 'string', enum: ['cadquery'] }, reason: { type: 'string' } } } } };
  const cadRun = async args => {
    cad.push(args);
    const p = args.params || {};
    if (args.id === 'file.export_stl') fs.copyFileSync(scan, p.path);
    if (args.id === 'file.export_step') fs.writeFileSync(p.path, 'ISO-10303-21;');
    if (args.id === 'scan.pick') return { ok: true, text: JSON.stringify({ share: [0.5, 0.5, 0.5], first: 'pieces' }), summary: 'done' };
    if (stopIn && args.id === stopIn && String(p.scan).includes(stopFor)) { stopper.abort(); return { ok: false, text: 'Error: stopped', summary: 'stopped' }; }
    if (args.id === 'scan.levels' || args.id === 'scan.sides') {
      const k = args.id.slice(5); fs.copyFileSync(scan, p.stl); fs.writeFileSync(p.step, 'ISO-10303-21; ' + k); fs.writeFileSync(p.design, `# made by ${k}\n`);
      return { ok: true, text: JSON.stringify({ valid: true, faces: 9, volume: 1000, levels: [2, 1], regions: 3, seconds: 1, design: p.design, names: ['top_1'], round_holes: [], ...(k === 'sides' ? { sides: 3 } : {}) }), summary: 'done' };
    }
    return { ok: true, text: '{"success": true}', summary: 'done' };
  };
  const name = cadquery ? 'CadQuery' : 'OtherCAD';
  const connectors = { has: x => x.startsWith('cad__'), needsApproval: () => false, notes: () => [{ name, partsDir: D, scan: true }], namedAny: () => named, named: () => named,
    label: x => x, connectorOf: x => ({ id: 'cad1', name, tool: x }), fullDefs: () => [cadDef], version: 1, approve: async () => 'once', execute: (x, a) => cadRun(a) };
  const tools = { definitions: () => [...ptools.DEFS, cadDef, ...(cadquery ? [] : [sugDef])], label: x => x, partsList: () => list,
    execute: async (x, args) => { ran.push(x);
      if (x === 'suggest_tool') return { ok: true, summary: 'card shown', suggest: { id: args.id, name: 'CadQuery', reason: args.reason }, text: 'A card is shown.' };
      return ptools.has(x) ? ptools.execute(x, args, 'chat-' + Math.random()) : cadRun(args); } };
  const llama = { streamChat: async ({ messages, tools: t }) => {
    reqs.push({ messages, tools: t });
    const next = script.shift() || 'Done.';
    const calls = typeof next === 'string' ? [] : next.map((c, i) => ({ id: `c${reqs.length}-${i}`, name: c[0], arguments: JSON.stringify(c[1]) }));
    return { content: typeof next === 'string' ? next : '', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 };
  } };
  await agent.run({ llama, store, tools, connectors, chatId: 'c' + Math.random(), model: 'test-model', signal: stopper.signal, emit: e => events.push(e), dataUrl: null }).catch(e => { if (!stopper.signal.aborted) throw e; });
  const answer = stored.filter(r => r.role === 'assistant').pop();
  return { stored, events, cad, reqs, ran, answer: answer ? answer.content : '', traced: stored.filter(m => m.role === 'tool' && m.data.name === 'part_sketches') };
}

(async () => {
  // the scan attached, the job in plain words: the build starts with no model round, and Oakbloom writes the answer
  let r = await job('Make a CAD part as a STEP file from this scan.', ['Never asked for.']);
  ok(r.reqs.length === 0, 'no model round before or after the build: ' + r.reqs.length);
  ok(r.traced.length === 1 && r.ran[0] === 'part_sketches', 'the outlines are read as the first step: ' + r.ran.join(' '));
  ok(r.cad.some(c => /^scan\.(levels|sides)$/.test(c.id)), "Oakbloom's own build ran: " + r.cad.map(c => c.id).join(' '));
  ok(/^The part is built and saved as a STEP file: /.test(r.answer) && !/Never asked/.test(r.answer), r.answer.slice(0, 200));
  ok(JSON.stringify(r.stored.find(m => m.role === 'assistant' && m.data.toolCalls).data.toolCalls.map(c => c.name)) === '["part_sketches"]', 'the step is kept in the chat like one the model asked for');
  // the scan lies in the Parts folder and is only named
  r = await job('make a cad part form the scan scan-plate.stl in my Parts folder', ['Never asked for.'], { attached: false });
  ok(r.reqs.length === 0 && r.traced.length === 1 && /^The part is built/.test(r.answer), 'a scan named in the Parts folder: ' + r.reqs.length + ' ' + r.answer.slice(0, 80));
  ok(r.traced[0].data.args.path === scan, 'read from the Parts folder: ' + r.traced[0].data.args.path);
  r = await job('Gör en STEP-fil av skanningen scan-plate', ['Never asked for.'], { attached: false });
  ok(r.reqs.length === 0 && r.traced.length === 1, 'in Swedish, without the ending');
  // words that start nothing: the model gets the question as before
  r = await job('How many triangles does scan-plate.stl have?', ['About 200.'], { attached: false });
  ok(r.reqs.length === 1 && !r.traced.length && r.answer === 'About 200.', 'a question about the file: ' + r.ran.join(' '));
  r = await job('Make a new plate, 40 mm wide, as a STEP file', ['Here it is.'], { attached: false });
  ok(r.reqs.length === 1 && !r.traced.length, 'a new part without a scan');
  r = await job('How big is this?', ['60 by 40.']);
  ok(r.reqs.length === 1 && !r.traced.length, 'a question with a scan attached');
  // a part of this scan is built already: the next message is the model's
  r = await job('Now make the STEP file with a bigger hole from the scan', ['Done.'], { before: true });
  ok(r.reqs.length === 1 && !r.traced.length, 'not again after a part is built');
  // 2.215: two scans attached: the first is built, the answer names the other; named, that one is built next. A question about it is not a job
  fs.copyFileSync(scan, path.join(D, 'scan-lid.stl')); const both = ['scan-plate.stl', 'scan-lid.stl'];
  r = await job('Make a CAD part as a STEP file from this scan.', ['Never asked for.'], { files: both, list: both });
  ok(r.traced.length === 1 && /scan-plate\.stl/.test(JSON.stringify(r.traced[0].data.args)) && /This is about scan-plate\.stl\. Still to do: scan-lid\.stl\./.test(r.answer), 'two scans: ' + r.answer.slice(-200));
  r = await job('Gör en CAD-del som STEP-fil av den här skanningen.', ['Aldrig.'], { files: both, list: both }); ok(/Det här gäller scan-plate\.stl\. Kvar är scan-lid\.stl:/.test(r.answer), r.answer.slice(-200));
  r = await job('scan-lid.stl', ['Never asked for.'], { before: true, files: both, list: both }); ok(r.traced.length === 1 && /scan-lid/.test(JSON.stringify(r.traced[0].data.args)), 'the next one, by its name'); ok(!/Still to do/.test(r.answer), r.answer.slice(-200));
  fs.copyFileSync(scan, path.join(D, 'scan-ring.stl')); const all3 = [...both, 'scan-ring.stl'];
  r = await job('scan-lid.stl', ['Never asked for.'], { before: true, files: all3, list: all3 }); ok(/This is about scan-lid\.stl\. Still to do: .*scan-ring\.stl/.test(r.answer), 'the second of three: the last one is still said: ' + r.answer.slice(-200));
  r = await job('How big is scan-lid.stl?', ['60 by 40.'], { before: true, files: both, list: both }); ok(!r.traced.length, 'a question about the other one');
  // all of them asked for: one after the other in one answer, no message in between; and "this one too" with a new scan
  r = await job('Make CAD parts as STEP files from these scans.', ['Never asked for.'], { files: all3, list: all3 }); const saidAll = r.stored.filter(m => m.role === 'assistant' && m.content).map(m => m.content);
  ok(r.traced.length === 3 && !r.reqs.length && saidAll.length === 3 && /This is about scan-plate\.stl\. Next I build scan-lid\.stl and scan-ring\.stl\./.test(saidAll[0]) && /Next I build scan-ring\.stl\./.test(saidAll[1]) && !/Next I build|Still to do/.test(saidAll[2]), 'all three: ' + JSON.stringify(saidAll.map(x => x.slice(-120))));
  ok(r.events.filter(e => e.type === 'done').length === 1, 'and one end of the answer');
  // Stop in the middle of the second build, then Continue: that build starts again and the third follows; not once more after that
  r = await job('Make CAD parts as STEP files from these scans.', ['Never asked for.'], { files: all3, list: all3, stopIn: 'scan.levels', stopFor: 'scan-lid' }); const rows = r.stored, tracedOf = x => x.stored.filter(m => m.role === 'tool' && m.data.name === 'part_sketches').map(m => path.basename(m.data.args.path));
  ok(tracedOf(r).join() === 'scan-plate.stl,scan-lid.stl', 'stopped in the second: ' + tracedOf(r));
  r = await job('', ['I will draw it by hand.'], { on: rows, list: all3 }); ok(!r.reqs.length && tracedOf(r).join() === 'scan-plate.stl,scan-lid.stl,scan-lid.stl,scan-ring.stl', 'Continue: ' + tracedOf(r) + r.answer.slice(0, 100));
  r = await job('', ['Nothing left.'], { on: rows, list: all3 }); ok(r.answer === 'Nothing left.' && tracedOf(r).length === 4, 'nothing left to build: ' + r.answer);
  r = await job('Now this one too.', ['Never asked for.'], { before: true, sent: ['scan-lid.stl'], list: all3 }); ok(r.traced.length === 1 && /scan-lid/.test(JSON.stringify(r.traced[0].data.args)) && !/Still to do/.test(r.answer), 'a new scan, the same job once more');
  r = await job('How big is this one too?', ['60 by 40.'], { before: true, sent: ['scan-lid.stl'], list: all3 }); ok(!r.traced.length, 'a question with a new scan');
  // the user named another program for the job: it does the job
  r = await job('Use OtherCAD to make a CAD part from this scan', ['Done.'], { named: true, cadquery: false });
  ok(!r.traced.length && !r.ran.includes('suggest_tool'), 'another program named: Oakbloom stays out: ' + r.ran.join(' '));
  // CadQuery is not added: its card comes at once, and no other program is started in this answer
  r = await job('Make a CAD part as a STEP file from this scan.', [[['cad__call_command', { id: 'file.new', params: {} }]], 'Please press Add.'], { cadquery: false });
  ok(r.ran[0] === 'suggest_tool' && r.stored.filter(m => m.role === 'tool' && m.data.suggest && m.data.suggest.id === 'cadquery').length === 1, 'the Add CadQuery card is shown first: ' + r.ran.join(' '));
  ok(!r.ran.includes('cad__call_command') && !r.cad.length, 'the other program is not started while the card is shown: ' + r.ran.join(' '));
  ok(r.answer === 'Please press Add.', r.answer);

  // Stop pressed while the levels are built: nothing more is built or shown as built, and the step says it was stopped
  r = await job('Make a CAD part as a STEP file from this scan.', ['Never asked for.'], { stopIn: 'scan.levels' });
  const after = r.cad.slice(r.cad.findIndex(c => c.id === 'scan.levels') + 1).map(c => c.id);
  ok(!after.some(c => /^(file\.new|sketch\.|solid\.|file\.export|scan\.sides)/.test(c)), 'after Stop no pieces are drawn and nothing is exported: ' + after.join(' '));
  ok(!r.events.some(e => e.type === 'status' && /pieces and cuts|saving and checking/.test(e.text)), 'no status line of a build that does not run');
  ok(r.traced.length === 1 && /pressed Stop .* no part was built/.test(r.traced[0].content) && r.traced[0].data.summary === 'stopped', 'the step says it was stopped: ' + JSON.stringify(r.traced[0] && r.traced[0].data.summary));
  ok(!/^The part is built/.test(r.answer), 'and no answer claims a part: ' + r.answer.slice(0, 80));

  // ---- 3. the chat counts as a CAD chat ----
  const core = fs.readFileSync(path.join(__dirname, '..', 'app', 'core', 'core.js'), 'utf8');
  ok(/const cadChat = chatId => \{[^]{0,900}require\('\.\/lib\/scanask'\)\.named\(m\.content, files\)/.test(core), 'core.js: a 3D file named in the Parts folder makes a CAD chat');
  ok(/partsList: partsNow/.test(core), 'core.js hands the Parts folder list to the answer');
  const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'core', 'lib', 'agent.js'), 'utf8');
  ok(!/scanask|plain words/i.test(src.slice(src.indexOf('function systemPrompt'), src.indexOf('function continuesText'))), 'nothing new in the fixed text for the model');
// 2.215: a page or a document asked for in a chat with a 3D file: all tools are offered, for CAD work only the few
{ const S = require('../app/core/lib/scanask'), a = require('assert'), u = (...t) => t.map(content => ({ role: 'user', content, data: null }));
  for (const t of ['Make a web page that shows the sizes', 'Look at the page and tell me what is wrong', 'Gör ett litet spel', 'Skriv måtten i ett kalkylark', 'Save it as a PDF']) a(S.otherJob(u('Make a CAD part from this scan', t, 'bigger button')), t);
  for (const t of ['Make a CAD part from this scan', 'Make the foot 3 mm thicker', 'Gör hålen 5 mm', 'Hur stor är delen?', 'Save it as STEP and STL', 'Make the page-turner arm 3 mm wider']) a(!S.otherJob(u(t)), t);
  a(!S.otherJob(u('Make a game', 'a', 'b', 'c'))); a(!S.otherJob([{ role: 'user', content: 'open the page', data: { hidden: true } }])); }

  console.log('t203_scan_ask_unit: ' + n + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
