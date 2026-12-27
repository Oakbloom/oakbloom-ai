// 2.130: the part Oakbloom built is open again in CadQuery after a restart, an idle stop or another chat's work.
// node test-setup/t130_reopen_unit.js   (a stand-in oak_cq.py run by node; with CQ_PY=<python that has CadQuery> the real one)
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const mcp = require('../app/core/lib/mcp.js'), agent = require('../app/core/lib/agent.js');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't130r-')), py = path.join(D, 'plate-levels.py'), other = path.join(D, 'mine.py');
fs.writeFileSync(py, '# plate-levels.py: the part Oakbloom built from the scan plate.stl out of flat levels\n# ---- sizes ---\nhole_1_d = 8.0   # hole\n# ----\n'); fs.writeFileSync(other, '# drawn by the model\n');

// which design a chat has in work
const built = { role: 'assistant', content: '', data: { design: py } }, old = { role: 'assistant', content: '', data: { partFiles: ['plate-levels.step', 'plate-levels.py'] } };
const neu = ok => ({ role: 'tool', content: '', data: { ok, args: { id: 'file.new', params: {} } } }), user = { role: 'user', content: 'hi', data: {} };
assert.strictEqual(agent.openDesign([user, built, user], D), py); assert.strictEqual(agent.openDesign([user, old, user], D), py, 'a chat from before 2.130');
assert.strictEqual(agent.openDesign([built, neu(false)], D), py, 'a refused file.new changes nothing'); assert.strictEqual(agent.openDesign([built, neu(true)], D), null, 'the model has started another design');
assert.strictEqual(agent.openDesign([{ ...old, data: { partFiles: ['plate-levels.py', 'mine.py'] } }], D), null); assert.strictEqual(agent.openDesign([{ ...old, data: { partFiles: ['mine.py'] } }], D), null); assert.strictEqual(agent.openDesign([user], D), null);
assert.strictEqual(agent.openDesign([{ role: 'assistant', content: '', data: { design: path.join(D, 'gone.py') } }], D), null);

// the stand-in: remembers the design only while it runs
const fake = path.join(D, 'oak_cq.py');
fs.writeFileSync(fake, `let open = null; const say = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
require('readline').createInterface({ input: process.stdin }).on('line', l => { const m = JSON.parse(l), a = (m.params || {}).arguments || {}; if (m.id == null) return;
  if (m.method === 'initialize') return say({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cq', version: '1' } } });
  if (m.method === 'tools/list') return say({ id: m.id, result: { tools: [{ name: 'call_command', description: 'Run', inputSchema: { type: 'object', properties: { id: { type: 'string' }, params: { type: 'object' } } } }] } });
  if (m.method !== 'tools/call') return say({ id: m.id, result: {} });
  if (a.id === 'design.use') open = a.params.design;
  const bad = a.id === 'parameters.list' && !open;
  say({ id: m.id, result: { isError: bad, content: [{ type: 'text', text: bad ? 'Error: no named value' : JSON.stringify({ parameters: [open], ran: a.id }) }] } }); });`);
const real = process.env.CQ_PY, conn = real ? { command: real, args: [path.join(__dirname, '../app/core/cad/oak_cq.py'), '--allow-path', D] } : { command: process.execPath, args: [fake] };
const list = [{ id: 'cq', name: 'CadQuery', enabled: true, ask: 'never', ...conn }], rows = { a: [built], b: [], c: [built, neu(true)] };
const make = logs => mcp.make({ getConnectors: () => list, log: t => logs.push(t), designOf: id => agent.openDesign(rows[id], D) });
(async () => {
  const logs = [], m = make(logs), step = async (chat, id, params = {}) => { const c = await m.forChat(chat, null, { uses: () => true }); try { return await c.execute('cadquery__call_command', { id, params }); } finally { c.done(); } };
  const opened = () => logs.filter(l => /opened again/.test(l)).length;
  let r = await step('a', 'parameters.list'); assert(r.ok && /hole_1_d|plate-levels/.test(r.text) && !/Oakbloom note/.test(r.text), r.text);      // Oakbloom was restarted
  await step('a', 'parameters.list'); assert.strictEqual(opened(), 1, 'opened once, not at every step');
  r = await step('b', 'parameters.list'); assert(!/hole_1_d|plate-levels/.test(r.text), 'another chat does not get this chat\'s part: ' + r.text);
  r = await step('a', 'parameters.list'); assert(r.ok && /hole_1_d|plate-levels/.test(r.text) && !/is gone/.test(r.text), r.text); assert.strictEqual(opened(), 2, 'back after another chat used the program');
  await step('c', 'parameters.list'); assert.strictEqual(opened(), 2, 'a chat that went on to another design keeps out of it');
  const m2 = make(logs), c = await m2.forChat('a', null, { uses: () => true }); await c.execute('cadquery__call_command', { id: 'scan.pick', params: {} }); c.done(); assert.strictEqual(opened(), 2, 'not before Oakbloom\'s own build');
  for (const x of [m, m2]) if (x.stopAll) await x.stopAll();
  console.log('T130 REOPEN TEST PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
