// 2.193.1: updates come from a public repo without a token. A token saved by an earlier version is removed at the start, so
// that a deleted one cannot stop the update check; the choice about automatic checks stays.   node test-setup/t193_no_token_unit.js
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { make } = require('../app/core/lib/ghupdate');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't193-')), file = path.join(dir, 'github.json');
const seen = [], said = [];
// As GitHub does: any key it does not know is refused with 401, also for a public repo.
const fetchImpl = async (url, o) => {
  seen.push({ url, headers: o.headers });
  return o.headers.Authorization ? new Response('{"message":"Bad credentials"}', { status: 401 })
    : new Response(JSON.stringify([{ assets: [{ name: 'oakbloom-9.0.0.zip', id: 1, size: 5 }] }]));
};
const start = () => make({ dataDir: dir, currentVersion: '2.193.1', updater: {}, log: t => said.push(t), fetchImpl });
(async () => {
  try {
    const secret = 'github_pat_' + 'A'.repeat(50);
    fs.writeFileSync(file, JSON.stringify({ repo: 'someone/else', token: secret, auto: false, last: { at: new Date().toISOString(), error: 'GitHub did not accept the token' } }));
    let g = start();
    assert(!fs.readdirSync(dir).some(f => fs.readFileSync(path.join(dir, f), 'utf8').includes(secret)), 'the token is still on the disk');
    assert(!said.join().includes(secret));
    assert.deepStrictEqual(g.status(), { repo: 'oakbloom/oakbloom-ai', auto: false, last: null });
    const st = await g.check(true);
    assert.strictEqual(st.last.version, '9.0.0'); assert(st.last.newer && !st.last.error);
    assert(seen.length === 1 && !seen[0].headers.Authorization && seen[0].url.includes('/repos/oakbloom/oakbloom-ai/'));
    const n = said.length, before = fs.readFileSync(file, 'utf8');
    g = start(); assert.strictEqual(said.length, n); assert.strictEqual(fs.readFileSync(file, 'utf8'), before); assert.strictEqual(g.status().last.version, '9.0.0');
    console.log('PASSED: a saved token is removed at the start and never sent; the update check works; the other settings stay');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
