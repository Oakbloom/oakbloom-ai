// 2.105: a separate guess-ahead file (Gemma's MTP helper): checked download, the engine settings for it, and its end.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const setup = require('../app/core/lib/setup'), { make } = require('../app/core/lib/drafter');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak105d-')), ini = path.join(tmp, 'models.ini'), D = make({ dataDir: tmp });
  const body = crypto.randomBytes(300000);
  const srv = http.createServer((q, r) => { if (q.url === '/gone') { r.statusCode = 404; return r.end(); } r.end(body); }).listen(0);
  await new Promise(ok => srv.once('listening', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const d = { name: 'mtp-x.gguf', what: 'the file', ahead: 3, bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex'), url: `${base}/f` };
  // A wrong, a short and a missing file are never kept.
  for (const x of [{ ...d, sha256: '0'.repeat(64) }, { ...d, bytes: 5 }, { ...d, url: `${base}/gone` }]) await assert.rejects(D.get(x));
  assert.ok(!D.have(d)); assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'drafters')), ['mtp-x.gguf.again']);
  assert.ok(D.failed(d), '2.127: a file that did not come is fetched at the next start');
  let seen = 0;
  assert.strictEqual(await D.get(d, undefined, n => { seen = n; }), true);
  assert.ok(D.have(d) && seen === body.length && !D.failed(d));
  assert.strictEqual(await D.get(d), false);   // only once
  // Its settings, written into a section that is there already, a folder with spaces included.
  const p = D.preset(d);
  assert.deepStrictEqual(p, { 'spec-type': 'draft-mtp', 'spec-draft-n-max': 3, 'model-draft': path.join(tmp, 'drafters', 'mtp-x.gguf') });
  setup.ensurePreset('a/b:Q4_0', { 'ctx-size': 32768 }, ini);
  for (const [k, v] of Object.entries({ ...p, 'model-draft': 'C:\\Users\\A B\\mtp-x.gguf' })) setup.setPresetKey('a/b:Q4_0', k, v, ini);
  assert.deepStrictEqual(setup.iniSections(setup.readIni(ini))['a/b:Q4_0'], { 'ctx-size': '32768', 'spec-type': 'draft-mtp', 'spec-draft-n-max': '3', 'model-draft': 'C:\\Users\\A B\\mtp-x.gguf' });
  D.remove(d); assert.ok(!D.have(d));
  // Every model's file has a fixed revision, a size and a sum.
  for (const a of setup.ALTS.filter(x => x.drafter)) assert.ok(/\/resolve\/[0-9a-f]{40}\//.test(a.drafter.url) && a.drafter.bytes > 1e6 && /^[0-9a-f]{64}$/.test(a.drafter.sha256) && a.drafter.ahead >= 1 && setup.isSidecar(a.drafter.name));
  srv.close(); console.log('t105_drafter_unit: ok');
})().catch(e => { console.error(e); process.exit(1); });
