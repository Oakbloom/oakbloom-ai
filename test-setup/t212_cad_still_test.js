// A step of Oakbloom's own CAD program that stands still (the geometry kernel's threads wait for each other for good
// when they are refused memory) is ended from outside (cad/oak_watch.py) and the chat is told; a step that works, one
// that waits for a program of its own that works, and a program between two steps are left alone. The memory set by
// hand reaches the CAD program, and no other connector. The CAD program is oak_cq.py's own loop with made-up steps.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
process.env.OAK_CAD_STILL_S = '2'; process.env.OAK_CAD_MEM_GB = '3'; process.env.OAK_OFF = 'cadmem,rim';
const mcp = require('../app/core/lib/mcp.js');
const py = process.env.CQ_PY || (process.platform === 'win32' ? 'python' : 'python3');
const cad = path.join(__dirname, '..', 'app', 'core', 'cad');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't212-'));
const own = path.join(dir, 'oak_cq.py'), other = path.join(dir, 'other.py');
// (the holding of Python by the kernel is played by a wait without end in C that keeps it: ctypes.PyDLL)
const prog = `
import json, os, subprocess, sys, time
sys.path.insert(0, ${JSON.stringify(cad)})
import oak_watch
tell = oak_watch.start()
def stand():
    import ctypes
    if sys.platform == 'win32': ctypes.PyDLL('kernel32').Sleep(600000)
    else: ctypes.PyDLL(None).sleep(600)
def work(s):
    t = time.time()
    while time.time() - t < s: pass
for line in sys.stdin:
    m = json.loads(line); mid = m.get('id'); r = {}
    if mid is None: continue
    if m['method'] == 'initialize': r = {'protocolVersion': '2025-06-18', 'capabilities': {}, 'serverInfo': {'name': 'x', 'version': '1'}}
    elif m['method'] == 'tools/list': r = {'tools': [{'name': 'do', 'inputSchema': {'type': 'object'}}]}
    else:
        a = m['params']['arguments']['what']; tell(True)
        if a == 'stand': stand()
        if a == 'work': work(5)
        if a == 'child': subprocess.run([sys.executable, '-c', 'import time; t = time.time()\\nwhile time.time() - t < 5: pass'])
        if a == 'childstand': subprocess.run([sys.executable, '-c', 'import time; time.sleep(600)'])
        if a == 'crash': os._exit(3)
        tell(False)
        r = {'content': [{'type': 'text', 'text': json.dumps({'pid': os.getpid(), 'mem': os.environ.get('OAK_CAD_MEM_GB'), 'off': os.environ.get('OAK_OFF')})}]}
    print(json.dumps({'jsonrpc': '2.0', 'id': mid, 'result': r}), flush=True)
`;
fs.writeFileSync(own, prog); fs.writeFileSync(other, prog);
const logs = [], log = t => logs.push(t), wait = ms => new Promise(ok => setTimeout(ok, ms));
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
(async () => {
  const c = mcp.client({ name: 'CadQuery', command: py, args: [own] }, log);
  const run = async what => JSON.parse((await c.call('do', { what })).content[0].text);
  const a = await run('nothing');
  ok(a.mem === '3' && a.off === 'cadmem', 'the memory set by hand reaches the CAD program: ' + JSON.stringify(a));
  await wait(4000);
  ok((await run('work')).pid === a.pid, 'a program between two steps, and a step that works for long, are left alone');
  ok((await run('child')).pid === a.pid, 'and one that waits for a program of its own that works');
  for (const what of ['stand', 'childstand', 'crash']) {
    const before = (await run('nothing')).pid, t = Date.now(); let err = null;
    try { await run(what); } catch (e) { err = e; }
    ok(err && /broke off in the middle.*more memory/.test(err.message) && Date.now() - t < 9000, `${what}: ended and said (${Date.now() - t} ms): ${err && err.message}`);
    let gone = false; try { process.kill(before, 0); } catch { gone = true; }
    ok(gone, `${what}: the program is gone`);
    ok((await run('nothing')).pid !== before, `${what}: the next step runs in a new one`);
  }
  ok(logs.some(l => /has stood still for 2 s: ended/.test(l)), 'the log says why: ' + logs.join(' | '));
  await c.stop(true);
  const o = mcp.client({ name: 'Other', command: py, args: [other] }, log);
  const q = JSON.parse((await o.call('do', { what: 'nothing' })).content[0].text);
  ok(q.mem === null && q.off === null, 'another connector gets none of Oakbloom\'s settings');
  await o.stop(true);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`t212_cad_still_test: ${n} passed`);
})().catch(e => { console.error('t212_cad_still_test FAILED:', e.message); process.exit(1); });
