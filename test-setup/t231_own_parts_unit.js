// 2.215, with real builds (CQ_PY=<python that has CadQuery>; skipped without it): two chats with the same scan, and two parts in one chat.
// Seen on real computers: a new chat with the same scan wrote over the part that an earlier chat had built and the user had
// changed; and once a second part was started in a chat, the first could not be changed any more.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const PY = process.env.CQ_PY; if (!PY) { console.log('t231_own_parts_unit: skipped (set CQ_PY to a python with CadQuery)'); process.exit(0); }
const agent = require('../app/core/lib/agent'), mcp = require('../app/core/lib/mcp'), p3 = require('../app/core/lib/parts3d');
const { rect, circ, extrude, stl } = require('./meshmaker.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't231-')), at = f => path.join(D, f), bytes = f => fs.readFileSync(at(f)).toString('latin1');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
stl(at('plate.stl'), extrude(rect(-30, -20, 30, 20, 1), [circ(0, 0, 4, 48, true)], 5, 1));
stl(at('lid.stl'), extrude(rect(-25, -25, 25, 25, 1), [circ(10, 0, 3, 48, true)], 8, 1));
const chats = {}, log = [];
const all = mcp.make({ getConnectors: () => [{ id: 'cq', name: 'CadQuery', enabled: true, ask: 'never', command: PY, args: [path.join(__dirname, '../app/core/cad/oak_cq.py'), '--allow-path', D] }], log: t => log.push(t), partsDir: D, designOf: id => agent.openDesign(chats[id] || [], D) });
async function ask(chat, words, files, script) {
  const rows = chats[chat] = chats[chat] || []; let id = rows.length;
  rows.push({ id: ++id, role: 'user', content: words, data: files.length ? { files: files.map(name => ({ name, text: `[3D/CAD file from the user, saved by Oakbloom at: ${at(name)}]` })) } : {} });
  const store = { messages: () => rows, addMessage: (c, role, content, d) => { rows.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null };
  const c = await all.forChat(chat, null, { uses: () => true }), pt = p3.tools(p => (path.isAbsolute(p) ? p : at(p)));
  const tools = { definitions: () => [...pt.DEFS, ...c.DEFS], label: x => x, partsList: () => ['plate.stl', 'lid.stl'], execute: (x, a) => (pt.has(x) ? pt.execute(x, a, chat) : c.execute(x, a)) };
  const llama = { streamChat: async () => { const s = script.shift() || 'Done.', calls = typeof s === 'string' ? [] : [{ id: `c${++id}`, name: s.model ? 'compare_to_scan' : 'cadquery__call_command', arguments: JSON.stringify(s) }];
    return { content: calls.length ? '' : s, thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 100 }; } };
  await agent.run({ llama, store, tools, connectors: c, chatId: chat, model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null, buildPictures: false });
  c.done(); return { said: rows.filter(r => r.role === 'assistant').pop(), did: rows.filter(r => r.role === 'tool').pop() };
}
const change = (name, v) => ({ id: 'parameters.change', params: { changes: { [name]: v } } }), hole = f => Object.keys(Object.fromEntries([...bytes(f).matchAll(/^(\w+) = [\d.]+/gm)].map(m => [m[1], 1]))).find(k => /hole.*_d$/.test(k));
const sizeIs = (f, k, v) => { const m = bytes(f).match(new RegExp(`^${k} = ([\\d.]+)`, 'm')); return !!m && Math.abs(+m[1] - v) < 0.15; };
const parts = {
  async oldaddon() {   // the add-on 1.0.0 does not ask the app for the name: its parts are kept apart as well
    const addons = require('../app/core/lib/addons'), get = addons.get, ORIG = process.env.ADDON;   // ADDON=<folder of a real 1.0.0>
    addons.get = id => { const a = ORIG ? require(ORIG).open(path.join(__dirname, '../app/core/lib')) : get(id); return a && { ...a, job: ({ nameFor, ...ctx }) => a.job(ctx) }; };
    await ask('one', 'Make a CAD part from this scan', ['plate.stl'], []); const mine = ['.py', '.step', '.stl'].map(x => bytes('plate-levels' + x));
    const r = await ask('two', 'Make a CAD part from this scan', ['plate.stl'], []);
    ok(['.py', '.step', '.stl'].every((x, i) => bytes('plate-levels' + x) === mine[i]) && fs.existsSync(at('plate-levels-2.step')) && /plate-levels-2\.step/.test(r.said.content), fs.readdirSync(D) + r.said.content);
  },
  async chats() {   // two chats, the same scan
    let r = await ask('one', 'Make a CAD part from this scan', ['plate.stl'], []);
    ok(fs.existsSync(at('plate-levels.step')) && /plate-levels\.step/.test(r.said.content), r.said.content); const size = hole('plate-levels.py'); ok(size, bytes('plate-levels.py').slice(0, 3000));
    r = await ask('one', 'Make the hole 10 mm', [], [change(size, '10 mm')]); ok(r.did.data.ok && sizeIs('plate-levels.py', size, 10), r.did.content); const mine = ['.py', '.step', '.stl'].map(x => bytes('plate-levels' + x));
    r = await ask('two', 'Make a CAD part from this scan', ['plate.stl'], []);
    ok(['.py', '.step', '.stl'].every((x, i) => bytes('plate-levels' + x) === mine[i]), 'the first chat\'s changed part is as it was');
    ok(fs.existsSync(at('plate-levels-2.step')) && /plate-levels-2\.step/.test(r.said.content) && r.said.data.partFiles.includes('plate-levels-2.step') && r.said.data.design === at('plate-levels-2.py'), JSON.stringify(r.said));
    ok(sizeIs('plate-levels-2.py', size, 8), 'built from the scan, not from the changed one: ' + bytes('plate-levels-2.py').match(new RegExp(`^${size} = .*`, 'm')));
  },
  async open() {    // two parts in one chat, then a change of the first
    await ask('one', 'Make a CAD part from this scan', ['plate.stl'], []); const size = hole('plate-levels.py');
    let r = await ask('one', 'Make a CAD part from this scan', ['lid.stl'], []); ok(fs.existsSync(at('lid-levels.step')), r.said.content); const lid = bytes('lid-levels.py');
    r = await ask('one', 'Make the hole in the plate 12 mm', [], [{ id: 'file.open', params: { path: 'plate-levels.step' } }, change(size, '12 mm'), { model: at('plate-levels.stl'), scan: at('plate.stl') }, 'The hole is 12 mm now.']);
    ok(/The hole is 12 mm now\.$/.test(r.said.content), 'a size changed on request is not called a failed change: ' + r.said.content);
    ok(r.did.data.ok && sizeIs('plate-levels.py', size, 12) && bytes('lid-levels.py') === lid, r.did.content);
    // the program was used by another chat in between: the part that was opened again is the one in work
    await ask('two', 'List its sizes', [], [{ id: 'parameters.list', params: {} }]);
    r = await ask('one', 'And now 13 mm', [], [change(size, '13 mm')]); ok(r.did.data.ok && sizeIs('plate-levels.py', size, 13) && bytes('lid-levels.py') === lid, r.did.content);
    // a hole added to the part: its STEP file is written, nobody asks for another export
    const left = [{ id: 'solid.hole', params: { position: [20, 10, 5], diameter: 4 } }, 'The hole is added and the STEP file is saved.', 'ASKED AGAIN'];
    r = await ask('one', 'Add a 4 mm hole at x 20, y 10', [], left); ok(r.did.data.ok && left.length === 1 && !/ASKED/.test(r.said.content), r.did.content + r.said.content);
  },
};
const only = process.argv[2];
if (!only) {        // side by side, each with a folder and a CAD program of its own
  let bad = 0, left = 0;
  for (const p of Object.keys(parts)) { left++; require('child_process').spawn(process.execPath, [__filename, p], { stdio: 'inherit' }).on('exit', c => { bad += c ? 1 : 0; if (!--left) process.exit(bad ? 1 : 0); }); }
} else parts[only]().then(async () => { if (all.stopAll) await all.stopAll(); console.log(`t231_own_parts_unit ${only}: ${n} passed`); process.exit(0); })
  .catch(e => { console.error(e); console.error(log.slice(-8).join('\n')); process.exit(1); });
