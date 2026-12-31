// 2.214: Scan to CAD is an add-on with versions of its own (lib/addons.js, addons/scan-to-cad).
// - lib/toolbox.js takes the newest file on the one release that fits this Oakbloom, checks it, and removes it again.
// - without it: the model has no scan tools, a scan job begins with the card that offers it (English, Swedish; once per chat), and
//   the model's own first CAD step on an attached scan gives the same card. With it, nothing of that.
// - core.js, the real one: offered at the first scan; "Not now" is remembered; who had CadQuery before gets it by itself, also when that
//   first failed offline; an old version is replaced; what the user removed stays away; a newer one waits for a click,
//   but the one that came out with this Oakbloom takes the place of an older one by itself (2.215).
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), { spawn, execFileSync } = require('child_process');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't229-')), REPO = path.join(__dirname, '..'), ADDON = path.join(REPO, 'addons/scan-to-cad'), SRC = 9329, EP = 9328, REQS = path.join(T, 'reqs.jsonl');
process.env.OAK_ADDONS = 'downloaded'; process.env.OAK_TEST_TOOL_SOURCES = `http://127.0.0.1:${SRC}`; process.env.OAK_TOOL_CHECK_MS = '0';
const { rect, circ, extrude, stl } = require('./meshmaker.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---- the add-on's release, made up ----
const files = new Map();       // name -> bytes
let online = true, digest = true, spoil = false;
function publish(version, api, change = () => {}) {
  const d = path.join(T, 'make'); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(ADDON, d, { recursive: true, filter: f => !f.includes('__pycache__') });
  fs.writeFileSync(path.join(d, 'addon.json'), JSON.stringify({ id: 'scan-to-cad', name: 'Scan to CAD', version, api })); change(d);
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1], "zip", sys.argv[2])', path.join(T, 'out'), d]);
  files.set(`oakbloom-scan-to-cad-${version}-api${api}.zip`, fs.readFileSync(path.join(T, 'out.zip')));
}
const server = http.createServer((q, r) => {
  if (!online) return q.socket.destroy();
  const f = /^\/file\/(.+)$/.exec(q.url);
  if (f && files.has(f[1])) return r.end(files.get(f[1]));
  if (q.url === '/github/repos/oakbloom/oakbloom-ai/releases/tags/scan-to-cad' && files.size) return r.end(JSON.stringify({ tag_name: 'scan-to-cad', assets: [...files].map(([name, b]) => ({ name, size: b.length, browser_download_url: `http://127.0.0.1:${SRC}/file/${name}`,
    digest: digest ? 'sha256:' + crypto.createHash('sha256').update(spoil ? 'x' : b).digest('hex') : null })) }));
  r.writeHead(404); r.end('{}');
});

async function tools() {
  const root = path.join(T, 'root'), addons = require('../app/core/lib/addons'), p3 = require('../app/core/lib/parts3d'), tb = require('../app/core/lib/toolbox').make({ root, log: () => {} });
  addons.configure(path.join(root, 'tools'));
  const names = () => p3.tools(p => p).DEFS.map(d => d.function.name), row = () => tb.list({}).find(t => t.id === 'scan-to-cad'), add = () => tb.install('scan-to-cad', {}, () => {}), API = addons.API;
  ok(JSON.parse(fs.readFileSync(path.join(ADDON, 'addon.json'), 'utf8')).api === API, 'the add-on in the repository fits the Oakbloom beside it: api in addon.json = API in lib/addons.js');
  ok(addons.dirOf('scan-to-cad') === null && addons.get('scan-to-cad') === null && !row().added, 'nothing here at first');
  ok(!names().includes('part_sketches') && names().includes('view_part') && names().includes('find_features'), 'without it the model can look at and measure a 3D file, not trace it: ' + names());
  const measure = JSON.stringify(p3.tools(p => p).DEFS.find(d => d.function.name === 'find_features'));
  await assert.rejects(add, /releases|404|not|no version/i); n++;
  publish('9.0.0', API + 1); await assert.rejects(add, /no version of it for this Oakbloom yet/); n++;
  publish('1.9.0', API); publish('1.10.0', API); publish('0.5.0', API - 1);
  digest = false; await assert.rejects(add, /no checksum/); digest = true; n++;
  spoil = true; await assert.rejects(add, /checksum/i); spoil = false; n++;
  ok(!row().added, 'nothing is put in place from a file that fails its check');
  await add();
  ok(row().added && row().version === '1.10.0' && addons.get('scan-to-cad').version === '1.10.0', 'the newest one that fits, not the newest of all: ' + row().version);
  ok(names().includes('part_sketches') && names().length === new Set(names()).size && JSON.stringify(p3.tools(p => p).DEFS.find(d => d.function.name === 'find_features')) === measure, 'the scan tool is there, and measuring is told to the model in the same words: ' + names());
  ok(addons.get('scan-to-cad') === addons.get('scan-to-cad'), 'opened once');
  // a newer one: seen by the check, put in place by a click; the one in use changes with it
  publish('1.11.0', API); await tb.check(); ok(row().newest === '1.11.0' && row().version === '1.10.0', 'an update is shown, not taken: ' + JSON.stringify([row().newest, row().version]));
  await add(); ok(addons.get('scan-to-cad').version === '1.11.0', 'updated');
  // one that says it fits but cannot be opened: the one before it is used
  publish('1.12.0', API, d => fs.writeFileSync(path.join(d, 'index.js'), 'throw new Error("broken")')); await add();
  const log = console.log; let said = ''; console.log = t => { said += t; }; const got = addons.get('scan-to-cad'); console.log = log;
  ok(got && got.version === '1.11.0' && /could not be opened: broken/.test(said), 'a broken one is left alone, the one before it is used: ' + (got && got.version));
  // versions of another Oakbloom lie here too (the app was updated, or taken back): left alone
  fs.renameSync(path.join(root, 'tools/scan-to-cad/1.12.0'), path.join(root, 'tools/scan-to-cad/3.0.0')); fs.writeFileSync(path.join(root, 'tools/scan-to-cad/3.0.0/addon.json'), JSON.stringify({ version: '3.0.0', api: API + 1 }));
  ok(addons.dirOf('scan-to-cad').endsWith('1.11.0'), 'a version for another Oakbloom is not used');
  tb.remove('scan-to-cad'); ok(!fs.existsSync(path.join(root, 'tools/scan-to-cad')) && addons.get('scan-to-cad') === null && !names().includes('part_sketches'), 'removed: files and tools gone');
  for (const k of [...files.keys()]) if (!/-1\.10\.0-/.test(k)) files.delete(k);
}

// ---- the answer ----
async function answers() {
  const agent = require('../app/core/lib/agent'), p3 = require('../app/core/lib/parts3d'), D = path.join(T, 'parts'); fs.mkdirSync(D, { recursive: true });
  stl(path.join(D, 'plate.stl'), extrude(rect(-30, -20, 30, 20, 1), [circ(0, 0, 4, 32, true)], 5, 1));
  const cadDef = { type: 'function', function: { name: 'cad__call_command', description: 'Run one command.', parameters: { type: 'object', properties: { id: { type: 'string' }, params: { type: 'object' } } } } };
  async function ask(words, script, { files: at = ['plate.stl'], stored = [] } = {}) {
    const cad = [], reqs = [], offers = []; let id = stored.length;
    stored.push({ id: ++id, role: 'user', content: words, data: at.length ? { files: at.map(name => ({ name })) } : {} });
    const store = { messages: () => stored, addMessage: (c, role, content, d) => { stored.push({ id: ++id, role, content, data: d || {} }); return id; }, getChat: () => null }, pt = p3.tools(p => p);
    const run = async (x, a) => { cad.push(a.id); return { ok: true, text: '{"success": true}', summary: 'done' }; };
    const connectors = { has: x => x.startsWith('cad__'), needsApproval: () => false, notes: () => [{ name: 'CadQuery', partsDir: D, scan: true }], namedAny: () => false, named: () => false, label: x => x, connectorOf: x => ({ id: 'cad1', name: 'CadQuery', tool: x }), fullDefs: () => [cadDef], version: 1, approve: async () => 'once', execute: run };
    const tl = { definitions: () => [...pt.DEFS, cadDef], label: x => x, partsList: () => ['plate.stl'], execute: (x, a) => (pt.has(x) ? pt.execute(x, a, 'c' + Math.random()) : run(x, a)),
      scanOffer: file => { offers.push(file); return { ok: true, sources: [], summary: 'card shown', suggest: { id: 'scan-to-cad', name: 'Scan to CAD', size: 'under 1 MB', goOn: true, file }, text: 'A card is shown.' }; } };
    const llama = { streamChat: async ({ messages, tools: t }) => { reqs.push({ messages, tools: t }); const next = script.shift() || 'Done.', calls = typeof next === 'string' ? [] : next.map((c, i) => ({ id: `c${reqs.length}-${i}`, name: c[0], arguments: JSON.stringify(c[1]) }));
      return { content: typeof next === 'string' ? next : '', thinking: '', toolCalls: calls, finishReason: calls.length ? 'tool_calls' : 'stop', stats: { wrote: 5, tokensPerSecond: 10 }, requestChars: 1000, promptTokens: 300 }; } };
    await agent.run({ llama, store, tools: tl, connectors, chatId: 'c' + Math.random(), model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
    const card = stored.filter(m => m.role === 'tool' && m.data.suggest).pop();
    return { stored, cad, reqs, offers, card: card && card.data.suggest, answer: (stored.filter(m => m.role === 'assistant').pop() || {}).content || '' };
  }
  let r = await ask('Make a CAD part from this scan', ['Never asked for.']);
  ok(r.card && r.card.id === 'scan-to-cad' && r.card.file === 'plate.stl' && !r.reqs.length && !r.cad.length, 'a scan job: the card comes at once, without the model: ' + JSON.stringify([r.card, r.reqs.length]));
  ok(/^Making a CAD part from the scan needs the add-on Scan to CAD \(under 1 MB, once\)/.test(r.answer), r.answer);
  const chat = r.stored; r = await ask('Make a CAD part from this scan anyway', ['I will draw it myself.'], { stored: chat });
  ok(!r.offers.length && r.reqs.length === 1, 'not twice in one chat: the model gets the job');
  r = await ask('Gör en CAD-del av skanningen', ['Never asked for.']);
  ok(r.card && /^För att göra en CAD-del av skanningen behövs tillägget Scan to CAD/.test(r.answer), r.answer);
  r = await ask('How big is this?', ['60 by 40.']); ok(!r.offers.length && r.answer === '60 by 40.', 'a question about the scan is answered');
  r = await ask('Give me something I can mill, thanks', [[['cad__call_command', { id: 'file.new', params: {} }]], 'Press the button.']);
  ok(r.card && r.card.id === 'scan-to-cad' && !r.cad.length, 'the model starts on a CAD part of the scan: the card instead');
  r = await ask('Make the hole 10 mm', [[['cad__call_command', { id: 'parameters.change', params: { changes: { hole_1_d: 10 } } }]], 'Done.'], { files: [], stored: [{ id: 1, role: 'user', content: 'Make a CAD part', data: { files: [{ name: 'plate.stl' }] } }, { id: 2, role: 'assistant', content: 'The part is built.', data: { partFiles: ['plate-levels.step'], design: 'plate-levels.py' } }] });
  ok(!r.offers.length && r.cad.join() === 'parameters.change', 'a part built before the update: its sizes are changed without the add-on');
  r = await ask('Make a box, 20 mm', [[['cad__call_command', { id: 'file.new', params: {} }]], 'Done.'], { files: [] }); ok(!r.offers.length && r.cad.length === 1, 'a new part without a scan: nothing in the way');
}

// ---- the real Core ----
const K = 'a'.repeat(64), kids = []; let port = 3329;
process.on('exit', () => kids.forEach(k => k.kill('SIGKILL')));
async function core(dir, settings) {
  const PORT = port++, data = path.join(dir, 'data'), at = path.join(data, 'settings.json'); fs.mkdirSync(data, { recursive: true });
  if (settings) fs.writeFileSync(at, JSON.stringify({ welcomed: true, ...settings }));
  const out = fs.openSync(path.join(dir, 'log'), 'a');
  const kid = spawn(process.execPath, [path.join(REPO, 'app/core/core.js')], { stdio: ['ignore', out, out], env: { ...process.env, HOME: dir, OAK_DATA: data, OAK_ROOT: dir, OAK_PARTS: path.join(dir, 'Parts'), OAK_PORT: PORT, OAK_TOKEN: K, OAK_ENGINE_URL: `http://127.0.0.1:${EP}`, OAK_IDLE_MS: '99999999', OAK_NO_AUTO_FULL: '1' } });
  kids.push(kid);
  const api = async (p, o = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { ...o, headers: { 'X-Oak-Key': K, ...(o.body && !Buffer.isBuffer(o.body) ? { 'Content-Type': 'application/json' } : {}) } }); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
  for (let i = 0; i < 80; i++) { if (await fetch(`http://127.0.0.1:${PORT}/`).then(r => r.ok, () => false)) break; await wait(150); }
  return { api, at: () => JSON.parse(fs.readFileSync(at, 'utf8')), here: () => { try { return fs.readdirSync(path.join(dir, 'tools/scan-to-cad')); } catch { return []; } },
    attach: name => api(`/api/cadfile?name=${name}`, { method: 'POST', body: fs.readFileSync(path.join(T, 'parts/plate.stl')) }), stop: () => new Promise(r => { kid.once('exit', r); kid.kill('SIGKILL'); }), log: () => fs.readFileSync(path.join(dir, 'log'), 'utf8') };
}
const until = async (f, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await f()) return true; return false; };
const cadquery = { id: 'cq1', name: 'CadQuery', command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, tool: 'cadquery', toolVersion: '2.8.0' };
async function newUser() {
  const c = await core(path.join(T, 'new'), {});
  let r = await c.attach('plate.stl'); ok(r.offer && r.offer.id === 'scan-to-cad' && r.offer.file === r.name && /CadQuery/.test(r.offer.size), 'the first scan: offered, with what it costs: ' + JSON.stringify(r.offer));
  r = await c.attach('plate.step'); ok(!r.offer, 'a CAD file is no scan');
  await c.api('/api/settings', { method: 'PUT', body: JSON.stringify({ scanOffered: true }) }); r = await c.attach('plate.stl'); ok(!r.offer, '"Not now" is remembered');
  await wait(3500); ok(!c.here().length && c.at().scanToCad === 'no', 'nothing is downloaded by itself for a new user');
  // no add-on and no CAD program: a question about a 3D file is still measured (lib/features.js), not guessed
  const five = path.join(T, 'five.stl'); stl(five, extrude(rect(-40, -25, 40, 25, 1), [circ(0, 0, 6, 48, true), ...[[-32, -17], [32, -17], [32, 17], [-32, 17]].map(([x, y]) => circ(x, y, 2.75, 32, true))], 8, 1));
  r = await c.api('/api/cadfile?name=five.stl', { method: 'POST', body: fs.readFileSync(five) }); ok(/measure it with find_features/.test(r.text), 'the model is told that it can measure the file');
  const chat = await c.api('/api/chats', { method: 'POST', body: '{}' }), model = require('../app/core/lib/setup').MODEL.id;
  await c.api(`/api/chats/${chat.id}/messages`, { method: 'POST', body: JSON.stringify({ model, webSearch: false, content: `pc test: how big are the holes?\n["find_features", ${JSON.stringify({ path: r.path })}]`, files: [{ name: r.name, text: r.text }] }) });
  const asked = fs.readFileSync(REQS, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.pc_tools).pop();
  ok(asked && asked.pc_tools.includes('find_features') && !asked.pc_tools.includes('part_sketches'), 'the chat has it: ' + (asked && asked.pc_tools));
  ok(/hole Ø12\.0,/.test(asked.results[0]) && /HOLE CIRCLE: 4 holes, each hole Ø5\.50/.test(asked.results[0]), 'the plate and its five holes: ' + asked.results[0]);
  const t = (await c.api('/api/tools')).tools.find(x => x.id === 'scan-to-cad'); ok(t && t.addon && !t.added, 'and it is in Setup to add');
  await c.stop();
}
async function update() {
  // Oakbloom is updated from a version with the scan build in it, while there is no network
  const dir = path.join(T, 'old'); online = false; let c = await core(dir, { connectors: [cadquery] });
  ok(await until(() => /could not be added yet/.test(c.log())), 'offline: tried, and said in the log'); ok(c.at().scanToCad === 'wanted' && !c.here().length, 'still wanted');
  online = true; const r = await c.attach('plate.stl'); ok(!r.offer, 'not offered as something new: it is on its way');
  ok(await until(() => c.here().includes('1.10.0')) && await until(() => c.at().scanToCad === 'here'), 'back online: added when a scan is attached'); await c.stop();
  // a newer version is out: not taken by itself
  publish('1.11.0', 1); c = await core(dir); await wait(3500); ok(c.here().join() === '1.10.0', 'a newer version waits for a click: ' + c.here());
  const t = (await c.api('/api/tools?check=1')).tools.find(x => x.id === 'scan-to-cad'); ok(t.added && t.version === '1.10.0' && t.newest === '1.11.0', 'shown in Setup');
  const up = String(JSON.stringify(await c.api('/api/tools/install', { method: 'POST', body: JSON.stringify({ id: 'scan-to-cad' }) }))); ok(/added/.test(up) && !/error/.test(up) && c.here().join() === '1.11.0', 'Update, and the old one is gone: ' + up.slice(-200) + c.here());
  // removed: stays away after a restart, with CadQuery still there
  await c.api('/api/tools/scan-to-cad', { method: 'DELETE' }); ok(!c.here().length, 'removed'); await c.stop();
  c = await core(dir); await wait(3500); ok(!c.here().length && c.at().connectors.length === 1, 'what was removed stays away'); await c.stop();
  // the add-on that is here was made for an earlier Oakbloom
  const v = path.join(dir, 'tools/scan-to-cad/0.5.0'); fs.mkdirSync(v, { recursive: true }); fs.writeFileSync(path.join(v, 'addon.json'), '{"version":"0.5.0","api":0}'); fs.writeFileSync(path.join(v, 'index.js'), '');
  c = await core(dir); ok(await until(() => c.here().includes('1.11.0')), 'one that no longer fits is replaced by itself: ' + c.here()); await until(() => c.at().scanToCad === 'here'); await c.stop();
  // an earlier Oakbloom in between tidied it away
  fs.rmSync(path.join(dir, 'tools/scan-to-cad'), { recursive: true }); c = await core(dir); ok(await until(() => c.here().includes('1.11.0')), 'gone without Remove: added again'); await c.stop();
  // 2.215: older than the one that came out with this Oakbloom: replaced at the start, in the background
  const { WITH, API } = require('../app/core/lib/addons'), want = WITH['scan-to-cad'], tools = path.join(dir, 'tools/scan-to-cad');
  ok(JSON.parse(fs.readFileSync(path.join(ADDON, 'addon.json'), 'utf8')).version === want, 'WITH in lib/addons.js is the version in addon.json: ' + want);
  files.clear(); publish('1.0.0', API); fs.rmSync(tools, { recursive: true }); c = await core(dir); ok(await until(() => c.here().includes('1.0.0')), '1.0.0 is here'); await until(() => c.at().scanToCad === 'here'); await c.stop();
  c = await core(dir); ok(await until(() => /1\.0\.0 stays for now: no newer one is out/.test(c.log())), 'the newer one is not published yet'); ok(c.here().join() === '1.0.0', 'nothing changed: ' + c.here()); await c.stop();
  publish(want, API); online = false; c = await core(dir); ok(await until(() => /1\.0\.0 stays for now: the newest could not be looked up/.test(c.log())), 'offline: the old one works on'); ok(c.here().join() === '1.0.0' && !(await c.attach('plate.stl')).offer, 'and is in use'); await c.stop();
  online = true; c = await core(dir); ok(await until(() => new RegExp('1\\.0\\.0 was replaced by ' + want).test(c.log())) && c.here().includes(want), 'back online: replaced by itself: ' + c.here());
  await c.api('/api/tools/scan-to-cad', { method: 'DELETE' }); await c.stop(); c = await core(dir); await wait(3500); ok(!c.here().length, 'removed: does not come back'); await c.stop();
}
(async () => {
  await new Promise(r => server.listen(SRC, '127.0.0.1', r));
  await tools(); await answers(); kids.push(spawn('python3', ['-B', path.join(__dirname, 'fake_llama.py'), String(EP)], { env: { ...process.env, OAK_REQS: REQS }, stdio: 'ignore' }));
  await newUser(); await update();
  console.log('t229_scan_addon_unit: ' + n + ' passed'); fs.rmSync(T, { recursive: true, force: true }); process.exit(0);
})().catch(e => { console.error(e); for (const d of ['new', 'old']) try { console.error(fs.readFileSync(path.join(T, d, 'log'), 'utf8').slice(-1500)); } catch {} process.exit(1); });
