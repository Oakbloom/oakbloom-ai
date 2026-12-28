// 2.188 on Windows: a page made on the computer itself is opened behind the fence and its faults are found; other programs'
// ports and private files stay closed.  node test-setup/t188_pages_windows_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
if (process.platform !== 'win32') { console.log('Windows only: skipped'); process.exit(0); }
const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), 't188-'))), lib = path.join(__dirname, '..', 'app', 'core', 'lib');
(async () => {
  assert(require(path.join(lib, 'preview.js')).browserPath(), 'Edge is there');
  const hits = [], s = http.createServer((a, b) => { hits.push(a.url); b.setHeader('Access-Control-Allow-Origin', '*'); b.end('x'); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok)); const port = s.address().port;
  const w = require(path.join(lib, 'computer.js')).make({ dataDir: path.join(T, 'data') }).forChat('c', { said: 'make a game', terminal: { cwd: T, run: async () => ({ code: 0, out: '', secs: 0 }) } });
  assert(w.definitions().some(d => d.function.name === 'look_at_page'));
  const put = async js => { const a = { path: 'index.html', content: `<body><canvas id=c></canvas><script>\n${js}\n</script></body>`, why: 'x' }, q = await w.question('write_file', a); if (q) w.allow('write_file', a, q); return w.execute('write_file', a); };
  let r = await put('let t;\nlet t;'); assert(/does not start yet\. line 3/.test(r.text), r.text);
  r = await w.pageFaults(); assert(r.faults.some(f => /already been declared/.test(f)) && r.faults.some(f => /shows nothing/.test(f)), JSON.stringify(r));
  await put(`const g = c.getContext('2d'); g.fillRect(5, 5, 90, 90); for (const h of ['127.0.0.1', 'localhost', '192.168.1.1']) fetch('http://' + h + ':${port}/').then(() => console.log('REACHED'), () => console.log('stopped'));`);
  r = await w.execute('look_at_page', { file: 'index.html' }); assert(r.ok && !/REACHED/.test(r.text) && (r.text.match(/- stopped/g) || []).length === 3, r.text); assert.deepStrictEqual(hits, []);
  r = await w.execute('look_at_page', { file: `http://localhost:${port}/x` }); assert(!r.ok && /Give the path/.test(r.text)); r = await w.execute('look_at_page', { file: `http://localhost:${port}/index.html` }); assert(r.ok && /the file itself was opened/.test(r.text), r.text); assert.deepStrictEqual(hits, []);
  s.close(); await new Promise(ok => setTimeout(ok, 2000)); fs.rmSync(T, { recursive: true, force: true }); console.log('T187 WINDOWS PAGES PASSED'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
