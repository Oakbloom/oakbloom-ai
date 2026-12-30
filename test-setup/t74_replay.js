// 2.74: Oakbloom's own build of a scan (as buildPieces in agent.js, no model) against any CAD program that speaks
// SolidCraft's call_command over MCP stdio, with a clock on each phase. For the CadQuery vs SolidCraft A/B.
//   CAD='["python","app/core/cad/oak_cq.py"]' node test-setup/t74_replay.js <scan.stl> <out folder> [label]
// (the program gets --allow-path <out folder> added). Writes <out>/<label>-build.txt and <out>/<label>-result.json.
'use strict';
const { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const LIB = path.join(__dirname, '..', 'app', 'core', 'lib');
const SK = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'sketches.js')), BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js')), P3 = require(path.join(LIB, 'parts3d.js'));
const [scan, OUT0, label = 'part'] = process.argv.slice(2);
const OUT = path.resolve(OUT0); fs.mkdirSync(OUT, { recursive: true });
const CAD = JSON.parse(process.env.CAD || '["python3","app/core/cad/oak_cq.py"]');
const offs = String(process.env.OAK_OFF || '').split(',');
const log = [], T0 = Date.now();
const w = s => { const l = `${((Date.now() - T0) / 1000).toFixed(1).padStart(7)} s  ${s}`; log.push(l); console.log(l); fs.writeFileSync(path.join(OUT, `${label}-build.txt`), log.join('\n') + '\n'); };
const p = spawn(CAD[0], [...CAD.slice(1), ...(CAD.some(a => /solidcraft/i.test(a)) ? ['mcp'] : []), '--allow-path', OUT], { stdio: ['pipe', 'pipe', process.env.CAD_STDERR ? 'inherit' : 'ignore'] });
let buf = '', id = 1; const pend = new Map();
p.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) { let m; try { m = JSON.parse(l); } catch { continue; } const f = pend.get(m.id); if (f) { pend.delete(m.id); f(m); } } });
const rpc = (method, params) => new Promise(r => { const i = ++id; pend.set(i, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
const txt = m => (m.error ? 'Error: ' + JSON.stringify(m.error) : (m.result.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n'));
const E = { calls: 0, s: 0, refused: [] }; let inEdges = false;
const call = async (command, params) => {
  const t = Date.now(), m = await rpc('tools/call', { name: 'call_command', arguments: { id: command, params } });
  const r = { ok: !m.error && !m.result.isError, text: txt(m) };
  if (inEdges && /fillet|chamfer/.test(command)) { E.calls++; E.s += (Date.now() - t) / 1000; if (process.env.EDGELOG) w(`    edge ${command} ${JSON.stringify(params)} ${((Date.now() - t) / 1000).toFixed(1)} s ${BP.failed(r) ? 'NO ' + r.text.replace(/\s+/g, ' ').slice(0, 90) : 'ok'}`); if (BP.failed(r)) E.refused.push(`${command} r=${params.radius ?? params.distance}: ${r.text.replace(/\s+/g, ' ').slice(0, 120)}`); }
  return r;
};
const phase = async (name, fn) => { const t = Date.now(); const r = await fn(); w(`${name}: ${((Date.now() - t) / 1000).toFixed(1)} s`); return r; };
const say = x => (x ? `${x.w01.toFixed(0)}/${x.w03.toFixed(0)}/${(x.w05 ?? NaN).toFixed(0)}/${(x.w10 ?? NaN).toFixed(0)} (model->scan ${(x.b01 ?? NaN).toFixed(0)}/${(x.b03 ?? NaN).toFixed(0)}/${(x.b05 ?? NaN).toFixed(0)})` : "?");
(async () => {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't74', version: '1' } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  w(`${label}: ${CAD.join(' ')} ; scan ${scan} ; OAK_OFF=${process.env.OAK_OFF || '-'}`);
  const data = await phase('tracing (part_sketches)', async () => SK.find(scan, { measure: true }).data);
  const named = !offs.includes('named');
  let cmds = BP.commands(data, { named, curves: !offs.includes('curves'), plateRounds: !offs.includes('platerounds') });   // (tests: start without either)
  let r = await phase(`pieces (${cmds.length} commands, ${cmds.filter(c => c.command === 'sketch.spline.fit_tolerance').length} curved)`, async () => { await call('file.new', {}); return BP.run(call, cmds); });
  if (r.failed.length && cmds.some(c => c.command === 'sketch.spline.fit_tolerance')) {
    for (const f of r.failed) w(`    failed: ${f.command} ${JSON.stringify(f.params).slice(0, 80)} ${f.text.slice(0, 100)}`);
    w(`  with curves ${r.failed.length} failed (${r.failed[0].command}: ${r.failed[0].text.slice(0, 120)}); straight lines`);
    const bad = new Set();
    for (let k = 0; k < 3 && r.failed.length; k++) {
      const more = [...BP.failedSketches(r.failed)].filter(n => !bad.has(n)); if (!more.length) break; more.forEach(n => bad.add(n));
      cmds = BP.commands(data, { named, curves: bad }); r = await phase(`pieces again, ${[...bad].join(' ')} straight`, async () => { await call('file.new', {}); return BP.run(call, cmds); });
      for (const f of r.failed) w(`    still failed: ${f.command} ${JSON.stringify(f.params).slice(0, 80)} ${f.text.slice(0, 100)}`);
    }
    if (!bad.size || r.failed.length) { cmds = BP.commands(data, { named, curves: false }); r = await phase('pieces again, all straight', async () => { await call('file.new', {}); return BP.run(call, cmds); }); }
    if (r.failed.length) { cmds = BP.commands(data, { named, curves: false, plateRounds: false }); r = await phase('pieces again, all straight, plates not rounded alone', async () => { await call('file.new', {}); return BP.run(call, cmds); }); }
  }
  w(`  pieces drawn again straight where they failed: ${(r.fellBack || []).join(' ') || 'none'}`);
  w(`  left out (failed straight too): ${(r.leftOut || []).map(f => f.params.sketch).join(' ') || 'none'}`);
  w(`  tapers: ${(data.tapers || []).length}, lofts failed ${(r.skipped || []).length}${(r.skipped || []).length ? ' (' + r.skipped[0].text.slice(0, 100) + ')' : ''}`);
  w(`  pieces failed: ${r.failed.length}${r.failed.length ? ' ' + JSON.stringify(r.failed.slice(0, 3)) : ''}`);
  const stl = path.join(OUT, `${label}-pieces.stl`), step = path.join(OUT, `${label}-pieces.step`), design = path.join(OUT, `${label}-pieces.${/solidcraft/i.test(CAD.join(' ')) ? 'sc' : 'py'}`);
  const fcmds = r.failed.length || offs.includes('fill') ? [] : BP.loftCommands(data.lofts, offs.includes('recut') ? [] : BP.recuts(cmds)), ecmds = r.failed.length || offs.includes('edges') ? [] : BP.edgeCommands(data.edges, { named });
  let flexed = null;
  if (!r.failed.length && !offs.includes('checks')) flexed = await phase('rebuild check (a named height +0.5 and back)', async () => { try { return (await BP.checks(call, scan, cmds)).flex || null; } catch (e) { return 'ERR ' + e.message; } });
  w(`  flex: ${JSON.stringify(flexed)}`);
  const kept = [];
  const scoreNow = async () => { if (BP.failed(await call('file.export_stl', { path: stl }))) return null; try { return P3.compare(stl, scan).score || null; } catch { return null; } };
  const rebuild = async () => { await call('file.new', {}); await BP.run(call, cmds); for (const redo of kept) await redo(); };
  let cur = await phase('first compare', scoreNow); w(`  pieces ${say(cur)}`);
  const res = { label, cad: CAD.join(' '), pieces: cur, lofts: null, edges: null };
  if (cur && fcmds.length) {
    const t0 = Date.now();
    const fr = await phase(`lofts (${fcmds.length} commands)`, () => BP.run(call, fcmds, null, { until: t0 + BP.LOFT_S * 1000, check: { after: BP.LOFT_CHECK_S * 1000, every: BP.LOFT_EVERY_S * 1000, ok: async () => { const s = await scoreNow(); w(`  lofts so far: ${say(s)}`); return !BP.farWorse(s, cur); } } }));
    if (fr.late) w(`  lofts ${fr.stopped ? 'stopped, far off' : 'out of time'}: ${fr.late} steps left out`);
    const withF = await phase('lofts compare', scoreNow), keep = BP.notWorse(withF, cur);
    const lofts = fr.done.filter(c => c.command === 'solid.loft').length;
    w(`  lofts ${lofts - fr.failed.filter(c => c.command === 'solid.loft').length}/${lofts} built${fr.failed.length ? ` (${fr.failed[0].text.slice(0, 100)})` : ''}; ${say(withF)} ${keep ? 'kept' : 'left out'}`);
    res.lofts = { built: lofts - fr.failed.filter(c => c.command === 'solid.loft').length, of: lofts, kept: keep, score: withF };
    if (keep) { cur = withF; kept.push(() => BP.run(call, fr.done)); } else await phase('rebuild', rebuild);
  }
  if (cur && ecmds.length) {
    inEdges = true;
    const er = await phase(`edges (${ecmds.length} commands)`, () => BP.runEdges(call, ecmds, null, { retry: !offs.includes('retry') }));
    inEdges = false;
    w(`  edges ${er.built}/${er.tried} (${er.rescued} second try); ${E.calls} calls in ${E.s.toFixed(1)} s`);
    for (const x of E.refused.slice(0, 12)) w(`    refused: ${x}`);
    const withE = er.built ? await phase('edges compare', scoreNow) : null, keep = !!(withE && BP.notWorse(withE, cur));
    w(`  edges ${say(withE)} ${keep ? 'kept' : 'left out'}`);
    res.edges = { built: er.built, tried: er.tried, kept: keep, score: withE };
    if (keep) cur = withE; else if (er.built) await phase('rebuild', rebuild);
  }
  const e = await phase('export STEP', () => call('file.export_step', { path: step }));
  w(`  STEP ${BP.failed(e) ? 'FAILED ' + e.text.slice(0, 120) : 'ok'}`);
  if (!offs.includes('checks')) { const k = await phase('final checks', async () => BP.checks(call, scan, cmds, { flex: false })); w('  ' + BP.checksNote({ ...k, ...(flexed && typeof flexed === 'object' ? { flex: flexed } : {}), extras: !!(res.lofts?.kept || res.edges?.kept) })); res.checks = k; }
  const sv = await phase('save design', () => call('file.save_as', { path: design })); w(`  design ${BP.failed(sv) ? 'FAILED ' + sv.text.slice(0, 120) : sv.text.slice(0, 160)}`);
  const fin = await phase('final compare', async () => { await call('file.export_stl', { path: stl }); return P3.compare(stl, scan); });
  res.final = fin.score; res.seconds = Math.round((Date.now() - T0) / 1000); res.flex = flexed;
  w(`FINAL ${say(fin.score)}  total ${res.seconds} s`);
  fs.writeFileSync(path.join(OUT, `${label}-result.json`), JSON.stringify(res, null, 1));
  p.kill(); process.exit(0);
})().catch(e => { w('ERR ' + e.stack); p.kill(); process.exit(1); });
