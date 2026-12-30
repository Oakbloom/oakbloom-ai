// 2.87: the levels build and the skin build of a scan (as buildBest in agent.js, no model, no pieces) through oak_cq.py,
// with a clock, and which of the two bestpart.js keeps.
//   CAD='["python","app/core/cad/oak_cq.py"]' node test-setup/t87_levels.js <scan.stl> <out folder> [label] [noskin]
// Writes <out>/<label>-levels.step/.stl/.py, <label>-skin.* and <label>.json (build facts, compare scores, seconds).
'use strict';
const { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const LIB = path.join(__dirname, '..', 'app', 'core', 'lib');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js')), P3 = require(path.join(LIB, 'parts3d.js'));
const [scan, OUT0, label = 'part', noskin] = process.argv.slice(2);
const OUT = path.resolve(OUT0); fs.mkdirSync(OUT, { recursive: true });
const CAD = JSON.parse(process.env.CAD || '["python3","app/core/cad/oak_cq.py"]');
const p = spawn(CAD[0], [...CAD.slice(1), '--allow-path', OUT], { stdio: ['pipe', 'pipe', process.env.CAD_STDERR ? 'inherit' : 'ignore'] });
let buf = '', id = 1; const pend = new Map();
p.stdout.on('data', d => { buf += d; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) { let m; try { m = JSON.parse(l); } catch { continue; } const f = pend.get(m.id); if (f) { pend.delete(m.id); f(m); } } });
const rpc = (method, params) => new Promise(r => { const i = ++id; pend.set(i, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); });
const txt = m => (m.error ? 'Error: ' + JSON.stringify(m.error) : (m.result.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n'));
const call = async (command, params) => { const m = await rpc('tools/call', { name: 'call_command', arguments: { id: command, params } }); return { ok: !m.error && !m.result.isError, text: txt(m) }; };
const sec = t => +((Date.now() - t) / 1000).toFixed(1);
(async () => {
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't87', version: '1' } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const res = { label, scan };
  let t = Date.now(), frame = null;
  const T = P3.readMesh(scan), own = T.length / 9 > 20 ? P3.partAxes(T) : null, turned = P3.turnOf(own, T);
  if (turned > 0) frame = { axes: own.axes, centre: own.centre };
  res.turned = +turned.toFixed(1); res.frame_s = sec(t);
  t = Date.now(); let r = await call('scan.pick', { scan, ...(frame ? { frame } : {}) });
  res.pick = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); res.pick_s = sec(t);
  console.log(`${label}: turned ${res.turned}°, pick ${JSON.stringify(res.pick)} (${res.pick_s} s)`);
  const fmt = x => `scan->model ${x.w01.toFixed(0)}/${x.w03.toFixed(0)}/${x.w05.toFixed(0)}/${x.w10.toFixed(0)}, model->scan ${x.b01.toFixed(0)}/${x.b03.toFixed(0)}/${x.b05.toFixed(0)}`;
  const withSc = process.env.OAK_SOLIDCRAFT ? { solidcraft: process.env.OAK_SOLIDCRAFT } : {};   // 2.140: as buildBest does with SolidCraft connected
  for (const kind of noskin ? ['levels'] : ['levels', 'skin']) {
    const step = path.join(OUT, `${label}-${kind}.step`), stl = path.join(OUT, `${label}-${kind}.stl`);
    t = Date.now(); r = await call('scan.' + kind, { scan, step, stl, design: path.join(OUT, `${label}-${kind}.py`), ...withSc, ...(frame ? { frame } : {}) });
    let b = res[kind] = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); b.s = sec(t);
    if (kind === 'levels' && b.err) {   // 2.89: as buildBest does, the part from its three sides when it is not one of flat levels
      console.log(`${label}: levels not built: ${b.err}; trying the three sides`);
      t = Date.now(); r = await call('scan.sides', { scan, step, stl, design: path.join(OUT, `${label}-${kind}.py`), ...withSc, ...(frame ? { frame } : {}) });
      b = res[kind] = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); b.s = sec(t);
    }
    if (!b.err && b.valid) {
      b.step_mb = +(fs.statSync(step).size / 1e6).toFixed(2);
      try { b.score = P3.compare(stl, scan).score; } catch (e) { b.compare_err = e.message; }
      if (kind === 'skin') { const st = BP.readJson(await call('scan.structure', { step })); b.faces = st.faces; b.simple_area = st.simple_area; }
    }
    if (kind === 'levels' && b.score && !b.sides && BP.sidesWorthTrying(b.score, b)) {   // 2.99, as buildBest does: from its sides as well, the closer one stays
      const step2 = path.join(OUT, `${label}-sides.step`), stl2 = path.join(OUT, `${label}-sides.stl`), py2 = path.join(OUT, `${label}-sides.py`);
      t = Date.now(); r = await call('scan.sides', { scan, step: step2, stl: stl2, design: py2, ...withSc, ...(frame ? { frame } : {}) });
      const s3 = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); s3.s = sec(t);
      if (!s3.err && s3.valid) { try { s3.score = P3.compare(stl2, scan).score; } catch (e) { s3.compare_err = e.message; } }
      const win = BP.sidesBetter(s3.score, b.score, { sides: s3.faces, levels: b.faces, patch: b.simple_area < 99.5 && s3.simple_area >= 99.5, slopes: b.slopes || 0 });
      console.log(`${label}: levels ${b.faces} faces, ${fmt(b.score)}; from its sides ${s3.score ? `${s3.faces} faces, ${fmt(s3.score)}, ${s3.s} s` : 'not built: ' + (s3.err || s3.compare_err || 'not valid')}: ${win ? 'the sides build stays' : 'the levels build stays'}`);
      if (win) { try { fs.unlinkSync(path.join(OUT, `${label}-levels-features.json`)); } catch {}   // 2.125: the replaced build's feature list goes with it
        try { fs.renameSync(py2.replace(/\.py$/, '-features.json'), path.join(OUT, `${label}-levels-features.json`)); } catch {}   // 2.134: the sides build's list in its place
        fs.renameSync(step2, step); fs.renameSync(stl2, stl); s3.step_mb = +(fs.statSync(step).size / 1e6).toFixed(2); s3.s = +(s3.s + b.s).toFixed(1); b = res[kind] = s3; }
      else for (const f of [step2, stl2, py2, py2.replace(/\.py$/, '-features.json')]) { try { fs.unlinkSync(f); } catch {} }
    }
    console.log(`${label}: ${kind} ${b.err ? 'not built: ' + b.err : `${b.faces} faces, ${b.simple_area} % of the surface flat or round, ${b.step_mb} MB, ${b.s} s; ${b.score ? fmt(b.score) : b.compare_err}`}`);
    if (kind === 'levels' && BP.levelsDone(b.score)) { res.stays = 'levels (close enough: nothing else built)'; break; }
  }
  const L = res.levels && res.levels.score, S = res.skin && res.skin.score;
  if (!res.stays) res.stays = L && BP.levelsWin(L, S, 'skin') ? 'levels' : S ? 'skin' + (BP.levelsKept(L) ? ' (levels kept next to it)' : '') : 'neither: pieces';
  console.log(`${label}: stays: ${res.stays}`);
  fs.writeFileSync(path.join(OUT, `${label}.json`), JSON.stringify(res, null, 1));
  p.kill(); process.exit(0);
})();
