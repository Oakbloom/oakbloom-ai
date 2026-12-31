// 2.47: the fixed text every chat starts with (instructions + tool list) must stay inside its budget.  node t47_budget_unit.js
// Every token of fixed text is read by the model before it can do anything, and leaves less room for the chat itself.
// When this test fails: shorten the text you added (or something else), or raise the budget in the same PR and say why.
// 2.216: +190 in chats that can save files, for make_reminder: a yes of the user; each reminder saves 1,200 to 1,900 written tokens.
// Tokens here are chars / 3.5 (English prose and JSON on Qwen/Gemma tokenizers come out between 3.3 and 3.8).
'use strict';
const assert = require('assert');
// 2.112.3: some of the text differs between Windows and Linux (the budget was passed on Linux and broken on Windows for three
// releases), so the test runs once as each.
if (!process.env.OAK_AS) {
  const { spawnSync } = require('child_process');
  const ok = ['win32', 'linux'].map(as => { console.log(`\n== As on ${as === 'win32' ? 'Windows' : 'Linux'}`); return spawnSync(process.execPath, [__filename], { stdio: 'inherit', env: { ...process.env, OAK_AS: as } }).status === 0; });
  process.exit(ok.every(Boolean) ? 0 : 1);
}
Object.defineProperty(process, 'platform', { value: process.env.OAK_AS });
const L = f => require('../app/core/lib/' + f);
const agent = L('agent.js'), toolsLib = L('tools.js'), mcp = L('mcp.js'), tb = L('toolbox.js');
const lightws = L('lightws.js'), fullws = L('workspace.js'), memory = L('memory.js'), past = L('pastchats.js'), pictures = L('pictures.js');
const parts = L('parts3d.js').tools(() => { throw new Error('not run'); });
const T = chars => Math.round(chars / 3.5);

// Two connectors with long tool text, shaped like SolidCraft and a measuring program added by hand (real lists are far past the limit too).
const longDef = (prefix, tag, i) => ({ type: 'function', function: { name: `${prefix}__tool_${i}`,
  description: `[${tag}] Does thing ${i} to the design. ` + 'More about how it behaves in special cases, with examples. '.repeat(12),
  parameters: { type: 'object', properties: {
    document: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: 'Target open tab by id, path or title. '.repeat(5) },
    commands: { type: 'array', description: 'Steps to run. '.repeat(8), items: { type: 'object', properties: { command: { type: 'string' }, params: { type: 'object' } }, required: ['command'] } },
    mode: { type: 'string', enum: ['intersects', 'inside'], description: 'How to filter. '.repeat(6) },
    expect: { type: 'object', description: 'Numbers to check. '.repeat(6), properties: { volume_mm3: { type: 'number', description: 'Total volume. '.repeat(4) }, bodies: { type: 'integer' } } } }, required: ['commands'] } } });
const connector = (prefix, tag, n) => Array.from({ length: n }, (_, i) => longDef(prefix, tag, i));
const solid = connector('solidcraft', 'SolidCraft', 10), scan = connector('measurer', 'Measurer', 14);
const shortSolid = mcp.shortDefs(solid), shortScan = mcp.shortDefs(scan);
for (const [name, full, short] of [['SolidCraft', solid, shortSolid], ['Measurer', scan, shortScan]]) {
  const len = JSON.stringify(short).length;
  assert(len <= mcp.CONNECTOR_CHARS, `${name}: short tool list is ${len} chars, limit ${mcp.CONNECTOR_CHARS}`);
  assert.deepStrictEqual(short.map(d => d.function.name), full.map(d => d.function.name), 'every tool is still offered');
  for (const d of short) {
    assert.deepStrictEqual(Object.keys(d.function.parameters.properties), ['document', 'commands', 'mode', 'expect'], 'argument names kept');
    assert.deepStrictEqual(d.function.parameters.required, ['commands'], 'required kept');
    assert.deepStrictEqual(d.function.parameters.properties.mode.enum, ['intersects', 'inside'], 'choices kept');
  }
}
const connectors = { DEFS: shortSolid, has: () => false };
const notes = [{ name: 'SolidCraft', instructions: '', guide: tb.SOLIDCRAFT_STEPS, partsDir: 'C:\\Users\\Someone\\Documents\\Oakbloom Parts', scan: true }];
const suggest = { DEFS: tb.suggestDefs(tb.CATALOG.filter(t => !t.helper && !t.addon && t.offer !== 'connect')) };
const pics = { definitions: () => pictures.DEFS };
const vids = { definitions: () => [...pictures.DEFS, pictures.DEF_VIDEO] };
const talks = { definitions: () => [...pictures.DEFS, pictures.DEF_VIDEO, L('speech.js').DEF] };
const songs = { definitions: () => [L('music.js').DEF] };
const base = { web: true, memory, files: lightws, past: { DEFS: past.DEFS }, suggest };
const light = { ...base, files: null, workspace: lightws };
const cad = { ...light, past: null, parts };
const helpers = [agent.READ_RESULT, agent.APP_HELP];
// 2.48: two programs that are connected but not used in this chat cost one line and one small tool.
const asleep = { DEFS: [mcp.useProgramDef(['SolidCraft', 'Playwright browser'])], has: () => false };
const asleepNotes = [{ name: 'SolidCraft', dormant: true, what: 'CAD: builds parts, exports STEP' }, { name: 'Playwright browser', dormant: true, what: 'a browser it can click in' }];
// 2.101: a program with 120 tools (shaped like one written for a big model): the names of all of them and two small tools.
const bigTools = Array.from({ length: 120 }, (_, i) => ({ name: `${['fit', 'create', 'delete', 'measure', 'export', 'align', 'trim', 'extrude', 'mirror', 'offset', 'select', 'list'][i % 12]}_${['plane', 'cylinder', 'sphere', 'cone', 'sketch', 'surface', 'mesh', 'curve', 'solid', 'section'][Math.floor(i / 12)]}`, description: 'Does this to that in the open project. More about it.' }));
const bigProgram = { DEFS: [mcp.SEARCH_TOOLS, mcp.CALL_TOOL], has: () => false };
const bigNotes = [{ name: 'BigCad', slug: 'bigcad', instructions: 'Call get_reconstruction_guidance first.', guide: '', catalog: { count: 120, text: mcp.catalogText(bigTools) } }];

// name, tools, prompt options, budget in tokens. Budgets are today's size rounded up: they may only go down.
const KINDS = [
  ['Everything off',                    { web: false }, {}, 0],
  ['Web only',                          { web: true }, {}, 0],
  ['Default, no workspace',             base, {}, 0],
  ['Default, light workspace',          light, {}, 0],
  ['Light workspace on demand (the default)', { ...light, wsAsleep: true }, {}, 0],
  ['Light workspace, 2 programs not in use', { ...light, connectors: asleep }, { notes: asleepNotes }, 0],
  ['Default, full workspace',           { ...base, files: null, workspace: fullws }, {}, 0],
  ['Light workspace + picture model',   { ...light, pictures: pics }, {}, 0],
  // 2.115: only on a computer where the video model was downloaded.
  ['Light workspace + picture and video', { ...light, pictures: vids }, {}, 0],
  // 2.120: and only where Chatterbox was downloaded.
  ['Light workspace + pictures, video, speech', { ...light, pictures: talks }, {}, 0],
  // Only in a chat about making music, and only where ACE-Step was downloaded.
  ['Light workspace + music', { ...light, pictures: songs }, {}, 0],
  // 2.174: a chat that works on the computer itself (Linux; no other chat pays for it).
  ['This computer', { web: true, memory, past: { DEFS: past.DEFS }, workspace: L('computer.js').make({ dataDir: require('os').tmpdir() }).forChat('x', { base: '/home/user/Documents/Oakbloom/Workspace' }) }, {}, 0],
  ['Research',                          light, { research: true }, 0],
  ['Talk',                              light, { talk: true }, 0],
  ['3D chat, own part (no connector)',  cad, {}, 0],
  ['3D chat, SolidCraft',   { ...cad, connectors, lean: true }, { notes, help: true }, 0],
  // 2.110: a chat that uses the browser pane (no other chat pays for it).
  ['On demand workspace + browser pane', { ...light, wsAsleep: true, browser: { DEFS: require('../app/core/lib/browser').DEFS, has: () => false, version: 0 } }, {}, 0],
  ['Light workspace, a program with 120 tools', { ...light, connectors: bigProgram }, { notes: bigNotes }, 0],
];
const BUDGET = JSON.parse(process.env.OAK_BUDGETS || 'null') || require('./t47_budgets.json');
let bad = 0;
console.log('Fixed text per chat kind (instructions + tool list), tokens = chars / 3.5\n');
console.log('kind'.padEnd(36) + 'instructions   tools (n)     total   budget');
for (const [name, o, p] of KINDS) {
  const t = toolsLib.makeTools(o);
  const defs = [...t.definitions(), ...(p.help ? [agent.TOOL_HELP] : []), ...(t.definitions().length ? helpers : [])];
  const sys = agent.systemPrompt(defs, new Date(2026, 11, 15, 12), null, o.memory ? [] : null, !!p.research, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS', null, !!p.talk, null, '', p.notes || null, t.computer ? t.computer.rules() : null);
  const d = JSON.stringify(defs).length, total = T(sys.length + d), budget = BUDGET[name];
  // 2.51: the scan steps come from Oakbloom itself, once, in a 3D chat with a CAD program; nothing names ScanRuler.
  if (name === '3D chat, SolidCraft') {
    assert.strictEqual(sys.split('Turning a scan into a CAD part').length, 2, 'scan steps once'); assert(!/scanruler/i.test(sys + JSON.stringify(defs)), 'ScanRuler is not named');
    const plain = agent.systemPrompt(defs, new Date(2026, 11, 15, 12), null, null, false, 'm', null, false, null, '', p.notes.map(n => ({ ...n, scan: false })));
    assert(!/Turning a scan into a CAD part/.test(plain), 'no scan steps without a 3D part');
  }
  const over = !(total <= budget); if (over) bad++;
  console.log(name.padEnd(36) + String(T(sys.length)).padStart(8) + String(T(d)).padStart(10) + ` (${defs.length})`.padEnd(6) + String(total).padStart(9) + String(budget).padStart(9) + (over ? '   OVER BUDGET' : ''));
  for (const x of t.definitions()) if (!/__/.test(x.function.name)) { const n = JSON.stringify(x).length; if (n > (BUDGET['one tool, chars'] || 2000)) { bad++; console.log(`   tool ${x.function.name} is ${n} chars (limit ${BUDGET['one tool, chars']})`); } }
}
if (bad) { console.error(`\n${bad} over budget. Shorten the text, or change test-setup/t47_budgets.json in the same PR and say why.`); process.exit(1); }
assert(!/Browser button/.test(agent.systemPrompt([], new Date(), null, null)), 'a chat with everything off does not pay for the browser');
assert(/Browser button/.test(agent.ABOUT) && /make short videos/.test(agent.ABOUT), 'the help text still knows it');
assert(!/short videos/.test(agent.systemPrompt([], new Date(), null, null)), 'nor for the video model');
console.log('\nT47 BUDGET TEST PASSED');
