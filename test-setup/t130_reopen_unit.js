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

// 2.215: an earlier part opened again (file.open), by its .step or .py, a full path or only its name; also in a batch
{ const second = path.join(D, 'lid-levels.py'); fs.copyFileSync(py, second); const b2 = { role: 'assistant', content: '', data: { design: second } };
  const open = (p, ok) => ({ role: 'tool', content: '', data: { ok, args: { id: 'file.open', params: { path: p } } } });
  assert.strictEqual(agent.openDesign([built, b2], D), second); assert.strictEqual(agent.openDesign([built, b2, open('plate-levels.step')], D), py); assert.strictEqual(agent.openDesign([built, b2, user, open(py), user], D), py);
  assert.deepStrictEqual(agent.builtDesigns([built, b2, built, { role: 'assistant', content: '', data: { design: other } }]), [py, second]);
  assert.strictEqual(agent.openDesign([built, b2, open('plate-levels.step', false)], D), second); assert.strictEqual(agent.openDesign([built, b2, open('mine.py')], D), second, 'not a part of Oakbloom');
  assert.strictEqual(agent.openDesign([built, b2, { role: 'tool', content: '', data: { args: { commands: [{ command: 'file.open', params: { path: py } }] } } }], D), py);
  const sk = { role: 'tool', content: '', data: { name: 'part_sketches', args: {} } };
  assert.strictEqual(agent.openDesign([built, user, sk, open(py), b2], D), py, 'opened after the build, in the same answer'); assert.strictEqual(agent.openDesign([built, user, open(py), sk, b2], D), second, 'built after it was opened'); fs.unlinkSync(second); }
// 2.215: a cast part's script has other words at its head
{ const cast = path.join(D, 'cover-levels.py'); fs.writeFileSync(cast, '# cover-levels: the cast part Oakbloom built from the scan cover.stl: flat levels seen from above and from below,\n# ---- sizes: the heights of the flat levels ----\ntop_1 = 20.0\n# ---- the outlines ----\n');
  assert.strictEqual(agent.openDesign([{ role: 'assistant', content: '', data: { design: cast } }], D), cast); fs.unlinkSync(cast); }
// 2.215: a scan's part never takes the place of another chat's
{ const BP = require('../app/core/lib/partjob.js'), E = fs.mkdtempSync(path.join(os.tmpdir(), 't130n-')), put = f => fs.writeFileSync(path.join(E, f), 'x'), n = mine => BP.numberFor(E, '/x/Plate.stl', mine);
  assert.strictEqual(n(), 1); put('Plate.stl'); put('Plate-lid-levels.step'); assert.strictEqual(n(), 1, 'the scan and another part do not count'); put('Plate-levels.step'); put('Plate-levels.py');
  assert.strictEqual(n(), 2); assert.strictEqual(n(['Plate-levels.step']), 1, 'built again in its own chat'); put('Plate-skin-2.step'); assert.strictEqual(n(), 3); assert.strictEqual(n(['Plate-skin-2.step']), 2);
  assert.strictEqual(path.basename(BP.nameFor(E, '/x/Plate.stl', 'levels', 'step', 2)), 'Plate-levels-2.step'); assert.strictEqual(path.basename(BP.nameFor(E, '/x/Plate.stl', 'levels', 'py')), 'Plate-levels.py'); assert.strictEqual(BP.numberFor('/not/there', 'a.stl'), 1); }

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
// 2.215: in the program itself: which part has the size, and that part opened again (needs CadQuery)
if (process.env.CQ_PY) { const say = require('child_process').execFileSync(process.env.CQ_PY, ['-c', `
import sys, os, json
sys.path.insert(0, sys.argv[1]); D = sys.argv[2]
import oak_cq as q
q.ALLOWED.append(D); q.Session.added_again = lambda s: {}; q.Session.inspect_added = lambda s: {}
for n, s in (('lid', 'side_hole_1_d'), ('base', 'hole_1_d')):
    open(os.path.join(D, n + '-levels.py'), 'w').write('# x: the part Oakbloom built from the scan\\n' + q.S.MARK + '\\n' + s + ' = 8.0   # hole\\n# ----\\n')
def t(n, a):
    try: return q.call_tool(n, a)
    except q.CadError as e: return 'ERR ' + str(e)
c = lambda i, **p: t('call_command', {'id': i, 'params': p})
f = lambda n: os.path.join(D, n + '-levels.py')
c('design.use', design=f('base'), earlier=[f('lid'), f('base'), f('gone')])   # as after a restart
r = c('file.new'); assert 'The other parts built in this chat, lid-levels.py, open with id "file.open"' in r, r
c('design.use', design=f('base'))
r = c('parameters.change', changes={'side_hole_1_d': '9 mm'}); assert r.startswith('ERR no named value side_hole_1_d') and 'lid-levels.py has side_hole_1_d: file.open' in r, r
r = c('parameters.change', changes={'nothing': '9 mm'}); assert 'file.open' not in r, r
assert t('inspect_design', {})['other_parts']['files'] == [f('lid')]
r = c('file.open', path='lid-levels.step'); assert r['parameters'] == {'side_hole_1_d': 8.0}, r
assert c('parameters.list')['design'] == 'lid-levels.py'
assert 'not a part Oakbloom built' in c('file.open', path='mine.py'); assert c('file.open').startswith('ERR give path'); assert c('parameters.list')['design'] == 'lid-levels.py'
os.environ['OAK_OFF'] = 'addsteps'; assert 'file.open' in t('find_commands', {'query': 'open'})
print('ok')
`, path.join(__dirname, '../app/core/cad'), D]).toString(); assert(/ok/.test(say), say); }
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
