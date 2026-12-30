// 2.84: the picker and the skin build of a scan (as buildBest in agent.js, no model) through oak_cq.py, with a clock.
//   CAD='["python","app/core/cad/oak_cq.py"]' node test-setup/t84_skin.js <scan.stl> <out folder> [label]
// Writes <out>/<label>-skin.step, .stl and <label>-skin.json (picker, build facts, compare scores, seconds).
'use strict';
const { spawn } = require('child_process'), fs = require('fs'), path = require('path');
const LIB = path.join(__dirname, '..', 'app', 'core', 'lib');
const BP = require(path.join(__dirname, '..', 'addons', 'scan-to-cad', 'lib', 'bestpart.js')), P3 = require(path.join(LIB, 'parts3d.js'));
const [scan, OUT0, label = 'part'] = process.argv.slice(2);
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
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't84', version: '1' } });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const res = { label, scan };
  let t = Date.now(), frame = null;
  const T = P3.readMesh(scan), own = T.length / 9 > 20 ? P3.partAxes(T) : null, turned = P3.turnOf(own, T);
  if (turned > 0) frame = { axes: own.axes, centre: own.centre };
  res.turned = +turned.toFixed(1); res.frame_s = sec(t);
  t = Date.now(); let r = await call('scan.pick', { scan, ...(frame ? { frame } : {}) });
  res.pick = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); res.pick_s = sec(t);
  console.log(`${label}: turned ${res.turned}°, pick ${JSON.stringify(res.pick)} (${res.pick_s} s)`);
  const step = path.join(OUT, `${label}-skin.step`), stl = path.join(OUT, `${label}-skin.stl`);
  t = Date.now(); r = await call('scan.skin', { scan, step, stl, design: path.join(OUT, `${label}-skin.py`), ...(frame ? { frame } : {}) });
  res.skin = BP.failed(r) ? { err: r.text.slice(0, 300) } : BP.readJson(r); res.skin_s = sec(t);
  console.log(`${label}: skin ${JSON.stringify(res.skin)} (${res.skin_s} s)`);
  if (res.skin && !res.skin.err) {
    res.step_mb = +(fs.statSync(step).size / 1e6).toFixed(1); res.stl_mb = +(fs.statSync(stl).size / 1e6).toFixed(1);
    t = Date.now(); try { res.score = P3.compare(stl, scan).score; } catch (e) { res.compare_err = e.message; } res.compare_s = sec(t);
    const x = res.score; console.log(`${label}: compare ${x ? `scan->model ${x.w01.toFixed(0)}/${x.w03.toFixed(0)}/${x.w05.toFixed(0)}/${x.w10.toFixed(0)}, model->scan ${x.b01.toFixed(0)}/${x.b03.toFixed(0)}/${x.b05.toFixed(0)}` : res.compare_err} (${res.compare_s} s); STEP ${res.step_mb} MB`);
  }
  fs.writeFileSync(path.join(OUT, `${label}-skin.json`), JSON.stringify(res, null, 1));
  p.kill(); process.exit(0);
})();
