// 2.101: a connected program written for big models (very many tools, its own guidance) works with any model.
// node t101_big_unit.js
'use strict';
process.env.OAK_CONNECTOR_IDLE_MS = '400';
const assert = require('assert'), path = require('path');
const mcp = require('../app/core/lib/mcp.js');
const agent = require('../app/core/lib/agent.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const big = (name, n = 120, extra = {}) => ({ id: name.toLowerCase(), name, command: process.execPath, args: [path.join(__dirname, 'fake_big_mcp.js')], env: { FAKE_BIG_TOOLS: String(n) }, enabled: true, ask: 'never', ...extra });
const small = name => ({ id: name.toLowerCase(), name, command: process.execPath, args: [path.join(__dirname, 'fake_mcp.js')], enabled: true, ask: 'never' });
const names = c => c.DEFS.map(d => d.function.name);
const T = chars => Math.round(chars / 3.5);

(async () => {
  // ---- 1. the pieces ----
  assert.strictEqual(mcp.roomChars(32768), mcp.CONNECTOR_CHARS); assert.strictEqual(mcp.roomChars(65536), mcp.CONNECTOR_CHARS);
  assert(mcp.roomChars(1048576) > 90000);
  for (const [t, n, want] of [['please use Scan Ruler to measure', 'ScanRuler', true], ['Använd ScanRuler för detta', 'ScanRuler', true], ['do it with quick-surface', 'QuickSurface', true],
    ['ScanRuler is nice', 'ScanRuler', false], ['a git repo', 'Git', false], ['begin', 'Gin', false], ['use it', 'It', false]]) assert.strictEqual(mcp.namedIn(t, n), want, t);
  const ck = (a, s) => agent.checkArgs(a, s);
  const S = { type: 'object', properties: { name: { type: 'string' }, tolerance: { type: 'number' }, mode: { type: 'string', enum: ['auto', 'manual'] }, points: { type: 'array', items: { type: 'number' } }, any: {}, both: { type: ['string', 'integer'] } }, required: ['name'] };
  assert.deepStrictEqual(ck({ name: 'a' }, S), { args: { name: 'a' }, bad: [] });
  assert.deepStrictEqual(ck({ name: 'a', tolerance: '0.5', mode: 'AUTO', points: '[1,2]' }, S), { args: { name: 'a', tolerance: 0.5, mode: 'auto', points: [1, 2] }, bad: [] }, 'what can be put right is put right');
  assert.deepStrictEqual(ck({ Name: 'a', extra: 1, any: { x: 1 }, both: 3 }, S), { args: { name: 'a', extra: 1, any: { x: 1 }, both: 3 }, bad: [] }, 'a name in other case is taken; unknown arguments are left to the program');
  assert.deepStrictEqual(ck({ tolerance: 1 }, S).bad, ['"name" is missing']);
  assert.deepStrictEqual(ck({ name: 'a', tolerance: 'tight' }, S).bad, ['"tolerance" must be a number, not text']);
  assert.deepStrictEqual(ck({ name: 'a', mode: 'fast' }, S).bad, ['"mode" must be one of "auto", "manual"']);
  assert.deepStrictEqual(ck({ name: 'a', points: { x: 1 } }, S).bad, ['"points" must be a list, not an object']);
  assert.deepStrictEqual(ck({ name: null }, S).bad, [], 'null is left to the program');
  assert.deepStrictEqual(ck({ a: 1 }, { type: 'object', properties: {} }), { args: { a: 1 }, bad: [] });
  assert(agent.isGuide('prog__get_reconstruction_guidance') && agent.isGuide('prog__skill_reference') && agent.isGuide('prog__get_server_instructions') && !agent.isGuide('prog__fit_plane') && !agent.isGuide('tool_help') && !agent.isGuide('prog__guided_fit'));

  // ---- 2. a program with 120 tools, two sizes of model ----
  const list = [big('BigCad'), small('Alpha')];
  const logs = [];
  let open = new Set();
  const m = mcp.make({ getConnectors: () => list, log: t => logs.push(t), openChats: () => open });
  const running = () => Object.fromEntries(m.status().map(s => [s.id, s.running]));
  for (const nCtx of [32768, 65536]) {
    const c = await m.forChat('size' + nCtx, null, { nCtx });
    assert.deepStrictEqual(names(c).filter(n => !n.startsWith('alpha__')), ['search_tools', 'call_tool'], `${nCtx}: ${names(c)}`);
    assert.strictEqual(c.hidden().length, 120); assert.strictEqual(c.fullDefs().filter(d => d.function.name.startsWith('bigcad__')).length, 120, 'no tool is cut');
    const note = c.notes().find(n => n.name === 'BigCad');
    assert.strictEqual(note.catalog.count, 120);
    assert(note.catalog.text.length <= mcp.CONNECTOR_CHARS && /fit_plane/.test(note.catalog.text) && /get_reconstruction_guidance/.test(note.catalog.text) && !/bigcad__/.test(note.catalog.text));
    const sys = agent.systemPrompt(c.DEFS, new Date(), null, null, false, 'm', null, false, null, '', c.notes());
    assert(/BigCad has 120 tools/.test(sys) && sys.includes(note.catalog.text));
    const own = JSON.stringify(c.DEFS.filter(d => /^(search_tools|call_tool)$/.test(d.function.name))).length + note.catalog.text.length + 160;
    const before = JSON.stringify(mcp.shortDefs(c.fullDefs().filter(d => d.function.name.startsWith('bigcad__')).slice(0, 60))).length;
    console.log(`BigCad at ${nCtx} tokens of context: about ${T(own)} tokens in every request for all 120 tools (2.100: about ${T(before)} tokens for the first 60)`);
    assert(own < before / 2);
    c.done();
  }
  assert(logs.some(l => /BigCad: 120 tools, more than fit/.test(l)), logs.join('\n'));
  // A model with far more room gets every tool directly, and no search.
  const wide = await m.forChat('wide', null, { nCtx: 2000000 });
  assert(!names(wide).includes('search_tools') && names(wide).filter(n => n.startsWith('bigcad__')).length === 120 && !wide.hidden().length && !wide.notes().find(n => n.name === 'BigCad').catalog, 'a model with room gets all tools');
  wide.done();
  // A small program is sent word for word as before.
  const al = await m.forChat('al', null, { uses: c => c.name === 'Alpha', nCtx: 65536 });
  assert.deepStrictEqual(al.DEFS.filter(d => d.function.name.startsWith('alpha__')), mcp.shortDefs(al.fullDefs().filter(d => d.function.name.startsWith('alpha__'))));
  al.done();

  // ---- 3. the model works with it: find, call, a wrong call, a wrong name, the tool's own name ----
  const conns = await m.forChat('job', null, { uses: c => c.name === 'BigCad', nCtx: 65536 });
  assert.deepStrictEqual(names(conns), ['search_tools', 'call_tool', 'use_program']);
  const stored = []; let id = 0;
  const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => null };
  stored.push({ id: ++id, role: 'user', content: 'fit a plane', data: {} });
  const web = { type: 'function', function: { name: 'web_search', description: 'Search the web.', parameters: { type: 'object', properties: {} } } };
  const tools = { definitions: () => [web, ...conns.DEFS], label: (n, a) => conns.label(n, a) || n, execute: (n, a, s) => conns.execute(n, a, s), version: 0 };
  const script = [
    [{ id: 'a', name: 'search_tools', arguments: '{"query":"fitting planes"}' }],
    [{ id: 'b', name: 'call_tool', arguments: '{"name":"fit_plane","args":{"name":"top","tolerance":"0.2"}}' }],
    [{ id: 'c', name: 'call_tool', arguments: '{"name":"fit_plane","args":{"tolerance":"loose"}}' }],
    [{ id: 'd', name: 'call_tool', arguments: '{"name":"fit_planes_now"}' }],
    [{ id: 'e', name: 'measure_cylinder', arguments: '{"name":"bore"}' }],
    [{ id: 'f', name: 'call_tool', arguments: '{"name":"bigcad__get_reconstruction_guidance","args":"{\\"topic\\":\\"planes\\"}"}' }],
    []];
  const reqs = [];
  const llama = { streamChat: async ({ messages, tools: t }) => { reqs.push({ sys: messages[0].content, tools: JSON.stringify(t), names: t.map(x => x.function.name) }); const calls = script.shift() || [];
    return { content: calls.length ? '' : 'done', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  const events = [];
  await agent.run({ llama, store, tools, connectors: conns, chatId: 'job', model: 'm', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null });
  assert.deepStrictEqual(reqs[0].names, ['web_search', 'search_tools', 'call_tool', 'use_program', 'read_result', 'oakbloom_help'], 'no tool_help when every tool is found by search: ' + reqs[0].names);
  assert(reqs.length === 7 && reqs.every(r => r.tools === reqs[0].tools && r.sys === reqs[0].sys), 'the instructions and the tool list never change');
  const rows = stored.filter(r => r.role === 'tool');
  assert(/^bigcad__fit_plane: Fit a plane/.test(rows[0].content) && /tolerance \(number\)/.test(rows[0].content) && /name \(string, required\)/.test(rows[0].content), rows[0].content.slice(0, 300));
  assert(rows[0].content.split('\n\n').length <= 6, 'a handful of matches, not the list');
  assert.strictEqual(rows[1].data.name, 'bigcad__fit_plane'); assert(/fit_plane done with \{"name":"top","tolerance":0.2\}/.test(rows[1].content), rows[1].content);
  assert(rows[2].data.ok === false && /was not run, because its arguments do not fit: "name" is missing; "tolerance" must be a number, not text/.test(rows[2].content) && /name \(string, required\)/.test(rows[2].content), rows[2].content);
  assert(rows[3].data.ok === false && /no tool called fit_planes_now/.test(rows[3].content) && /bigcad__fit_plane/.test(rows[3].content), rows[3].content);
  assert.strictEqual(rows[4].data.name, 'bigcad__measure_cylinder'); assert(/measure_cylinder done/.test(rows[4].content), 'a tool called by its own name runs too: ' + rows[4].content);
  assert(/^GUIDANCE planes/.test(rows[5].content) && /END OF GUIDANCE$/.test(rows[5].content));
  assert(events.some(e => e.type === 'step' && e.name === 'bigcad__fit_plane'), 'the step shown is the tool itself');
  const asst = stored.filter(r => r.role === 'assistant' && r.data.toolCalls);
  assert.strictEqual(asst[1].data.toolCalls[0].name, 'call_tool', 'the model\'s own call is kept as it was');
  // The user's yes is asked for the real tool (a program that asks before changes; looking is free).
  list[0].ask = 'changes';
  const asks = await m.forChat('job', null, { uses: c => c.name === 'BigCad', nCtx: 65536 });
  assert(asks.needsApproval('bigcad__fit_plane') && !asks.needsApproval('bigcad__measure_plane') && !asks.needsApproval('search_tools'));
  asks.done(); list[0].ask = 'never';
  // search_tools: names work, and words that fit nothing give the closest names.
  let f = agent.searchTools({ query: 'export_mesh' }, conns.fullDefs());
  assert(f.ok && f.loaded[0] === 'bigcad__export_mesh', f.text.slice(0, 200));
  f = agent.searchTools({ query: 'how do I mirror sketches' }, conns.fullDefs());
  assert(f.loaded[0] === 'bigcad__mirror_sketch', f.loaded.join());
  f = agent.searchTools({ query: 'zzz' }, conns.fullDefs());
  assert(f.ok && /No tool fits/.test(f.text));

  // ---- 4. the program's own guidance stays whole when older results are shortened ----
  const long = (n, tag) => `${tag}\n` + 'x'.repeat(n) + `\nEND ${tag}`;
  const hist = [{ id: 1, role: 'user', content: 'go', data: {} }];
  let hid = 1;
  const step = (name, content) => { const cid = 'c' + (++hid); hist.push({ id: ++hid, role: 'assistant', content: '', data: { toolCalls: [{ id: cid, name: 'call_tool', arguments: '{}' }] } }); hist.push({ id: ++hid, role: 'tool', content, data: { toolCallId: cid, name, ok: true } }); };
  step('bigcad__get_reconstruction_guidance', long(20000, 'GUIDE'));
  for (let i = 0; i < 8; i++) step('bigcad__measure_plane', long(11000, 'MEASURE' + i));
  const out = agent.toModelMessages(hist, null, { budget: 70000, shortened: new Set() }).filter(x => x.role === 'tool');
  assert(/END GUIDE$/.test(out[0].content) && out[0].content.length > 20000, 'the guidance is whole: ' + out[0].content.length);
  assert(/left out to save room/.test(out[1].content) && /left out to save room/.test(out[2].content), 'older measurements are shortened as before');
  assert(out.slice(-3).every(x => x.content.length > 11000), 'the newest three stay whole as before');

  // ---- 5. naming a program switches it on, and it does the job ----
  conns.done();
  let c5 = await m.forChat('named', null, { uses: c => c.name === 'Alpha', said: 'here is my scan\nuse BigCad to rebuild it', nCtx: 65536 });
  assert(names(c5).includes('call_tool') && !names(c5).some(n => n.startsWith('alpha__')), 'the named program is on, the other is not started by the file alone: ' + names(c5));
  assert(c5.namedAny() && c5.named('bigcad__fit_plane') && !c5.named('alpha__execute'));
  assert.deepStrictEqual(c5.askedFor(), ['BigCad']);
  assert.deepStrictEqual(c5.notes().map(n => [n.name, !!n.dormant, !!n.scan]), [['BigCad', false, false], ['Alpha', true, false]]);
  c5.done();
  c5 = await m.forChat('plain', null, { uses: c => c.name === 'Alpha', said: 'here is my scan, BigCad made the original', nCtx: 65536 });
  assert(!c5.namedAny() && names(c5).some(n => n.startsWith('alpha__')) && !names(c5).includes('call_tool') && c5.notes().find(n => n.name === 'Alpha').scan === true, 'not asked for: as before');
  c5.done();

  // A scan is attached and the user asked for their own program: its step runs, and Oakbloom's "Add CadQuery" card and
  // own tracing stay out (without the ask, t100 shows the card).
  {
    const st = [{ id: 1, role: 'user', content: 'Use MyCad to make CAD from this scan.', data: { files: [{ name: 'scan.stl' }] } }]; let n = 1; const ran = [];
    const def = (name, props = {}) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties: props } } });
    const cadDef = def('cad__call_command', { id: { type: 'string' } });
    const defs = [def('part_sketches', { path: { type: 'string' } }), cadDef, def('suggest_tool', { id: { type: 'string', enum: ['cadquery'] } })];
    const cs = { has: x => x.startsWith('cad__'), needsApproval: () => false, notes: () => [{ name: 'MyCad', partsDir: '/tmp' }], label: x => x, connectorOf: x => ({ id: 'c1', name: 'MyCad', tool: x }), fullDefs: () => [cadDef], version: 1,
      namedAny: () => true, named: x => x.startsWith('cad__'), hidden: () => [] };
    const ts = { definitions: () => defs, label: x => x, execute: async x => { ran.push(x); return { ok: true, text: 'done', summary: 'done' }; } };
    const sc = [[{ id: 'k', name: 'cad__call_command', arguments: '{"id":"file.new"}' }], []];
    await agent.run({ llama: { streamChat: async () => { const calls = sc.shift() || []; return { content: calls.length ? '' : 'Done.', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } },
      store: { messages: () => st, addMessage: (c, role, content, d) => { st.push({ id: ++n, role, content, data: d || {} }); return n; }, getChat: () => null }, tools: ts, connectors: cs, chatId: 'n', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
    assert.deepStrictEqual(ran, ['cad__call_command'], 'the named program did the step; no card, no tracing: ' + ran);
  }

  // ---- 6. a program keeps running while its chat is open in a window ----
  const c6 = await m.forChat('watch', null, { uses: c => c.name === 'Alpha' });
  await c6.execute('alpha__inspect_design', {});
  c6.done(); open = new Set(['watch']);
  await sleep(1300);
  assert.strictEqual(running().alpha, true, 'still running: its chat is open');
  open = new Set(['another']);
  await sleep(1300);
  assert.strictEqual(running().alpha, false, 'stopped once the chat is no longer open');
  console.log('T101 BIG PROGRAM TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
