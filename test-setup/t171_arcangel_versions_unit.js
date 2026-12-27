// 2.171: a new ArcAngel version next to the one in use (lib/arcangel.js).  node test-setup/t171_arcangel_versions_unit.js   (Linux)
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), zlib = require('zlib'), crypto = require('crypto'), { execFileSync } = require('child_process');
if (process.platform !== 'linux') { console.log('skipped: Linux only'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-arcv-')), G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), arcLog = path.join(tmp, 'arc.jsonl'), bin = path.join(tmp, 'bin');
Object.assign(process.env, { OAK_ARC_PORT: '19945', OAK_ONEAPI: path.join(tmp, 'oneapi'), OAK_ARC_START_MS: '15000', FAKE_ARC_LOG: arcLog, OAK_ARC_MISSING: '', PATH: `${bin}:${process.env.PATH}` });
for (const d of [bin, process.env.OAK_ONEAPI]) fs.mkdirSync(d); fs.writeFileSync(path.join(process.env.OAK_ONEAPI, 'setvars.sh'), '');
// cmake and the source: made up. The build waits for the file "go", or fails when "nobuild" is there.
fs.writeFileSync(path.join(bin, 'cmake'), `#!/bin/sh\n[ "$1" = -S ] && exit 0\n[ -f ${tmp}/nobuild ] && { echo "error: icpx crashed"; exit 1; }\nn=0; while [ ! -f ${tmp}/go ] && [ $n -lt 200 ]; do sleep .05; n=$((n+1)); done\necho "[1/1] Linking"; mkdir -p "$2"; : > "$2/libinkling.so"\n`, { mode: 0o755 });
fs.mkdirSync(path.join(tmp, 's/x/server'), { recursive: true }); fs.copyFileSync(path.join(__dirname, 'fake_arcangel.py'), path.join(tmp, 's/x/server/inkling_server.py')); fs.writeFileSync(path.join(tmp, 's/x/server/requirements.txt'), '');
execFileSync('tar', ['-cf', path.join(tmp, 's.tar'), '-C', path.join(tmp, 's'), 'x']); const tar = fs.readFileSync(path.join(tmp, 's.tar'));
const lib = require('../app/core/lib/arcangel'), Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', B580 = { ram: 62.6 * G, gpu: { vendor: 'intel', device: '0xe20b', vram: 11.93 * G } };
lib.SOURCE.sha256 = crypto.createHash('sha256').update(tar).digest('hex'); lib.SOURCE.url = `data:application/gzip;base64,${zlib.gzipSync(tar).toString('base64')}`;
(async () => {
  const llama = http.createServer((q, r) => { q.resume(); q.on('end', () => { if (/chat/.test(q.url)) return r.end('data: {"choices":[{"delta":{"content":"llama"}}]}\n\ndata: [DONE]\n\n'); r.setHeader('Content-Type', 'application/json'); r.end('{"data":[]}'); }); }); await new Promise(ok => llama.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${llama.address().port}`, root = path.join(tmp, 'root'), dir = path.join(root, 'arcangel'), OLD = '0123456789ab', NEW = lib.COMMIT.slice(0, 12), model = path.join(tmp, 'm.gguf'), said = []; fs.writeFileSync(model, 'x');
  const make = () => { const a = lib.make({ root, logDir: path.join(tmp, 'logs'), base, files: id => (id === Q ? { model } : null), on: () => true, hw: () => B580, log: t => said.push(t) }); return a; };
  const plain = globalThis.fetch; let arc = make(); arc.install();
  const old = () => { fs.rmSync(dir, { recursive: true, force: true }); const h = path.join(dir, OLD); for (const d of ['build', 'server/.venv/bin']) fs.mkdirSync(path.join(h, d), { recursive: true }); fs.writeFileSync(path.join(h, 'build/libinkling.so'), ''); fs.writeFileSync(path.join(h, 'oakbloom.json'), '{"chip":"bmg_g21","at":"2026-12-26"}'); fs.copyFileSync(path.join(__dirname, 'fake_arcangel.py'), path.join(h, 'server/inkling_server.py')); fs.writeFileSync(path.join(h, 'server/.venv/bin/python'), '#!/bin/sh\nexec python3 "$@"\n', { mode: 0o755 }); };
  const post = content => fetch(`${base}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: Q, stream: true, messages: [{ role: 'user', content }] }) });
  const say = async q => [...(await (await post(q)).text()).matchAll(/^data: (\{.*)$/gm)].map(m => ((JSON.parse(m[1]).choices[0] || {}).delta || {}).content || '').join('');
  const HELLO = 'Hello from ArcAngel.', of = () => arc.status().version, has = n => fs.existsSync(path.join(dir, n)), go = path.join(tmp, 'go'), info = () => JSON.parse(fs.readFileSync(path.join(dir, NEW, 'oakbloom.json'))), ok = t => console.log('ok:', t);
  try {
    old(); assert(arc.installed()); assert.equal(await say('hi'), HELLO); assert.equal(arc.status().news.state, 'waiting'); ok('a new version is not "not installed": the old one answers');
    const w = arc.refresh(); await wait(300); assert(arc.building() && arc.status().news.state === 'building'); assert.equal(await say('hi'), HELLO); assert(arc.status().running); ok('it answers while the new one is built');
    fs.writeFileSync(go, ''); await w; assert(has(NEW) && has(OLD) && arc.status().running); assert.equal(arc.status().news.state, 'ready'); assert.equal(await say('hi'), HELLO); assert(!info().good, 'still the old one, it was not stopped'); assert(info().run.args.length); ok('built: the running one is left alone');
    await arc.stop(); fs.writeFileSync(arcLog, ''); assert.equal(await say('hi'), HELLO); assert.equal(info().good, 1); assert.equal(of(), NEW.slice(0, 7)); assert.equal(arc.status().news, null); assert(/just the word/.test(fs.readFileSync(arcLog, 'utf8')), 'the first question'); ok('the next start is the new one');
    // it fails before it has proven itself
    const told = []; const off = arc.onFail((why, earlier) => told.push(earlier)); const t0 = Date.now();
    assert.equal(await say('arc:error'), 'llama', 'both versions fail this one, so llama.cpp'); assert.deepEqual(told, [true, undefined]); assert(arc.failedSince(t0)); assert.equal(arc.status().news.state, 'failed'); arc.retry(); assert.equal(await say('hi'), HELLO); assert.equal(of(), OLD.slice(0, 7)); ok('an error: the old one is asked, and stays in use');
    await arc.stop(); arc = null; globalThis.fetch = plain; arc = make(); arc.install(); await arc.refresh(); assert.equal(of(), OLD.slice(0, 7)); assert.equal(await say('hi'), HELLO); ok('also after a restart of Oakbloom, and it is not built again');
    await arc.put({ send() {} }); await arc.renew(); assert.equal(await say('hi'), HELLO); assert.equal(of(), NEW.slice(0, 7)); ok('"Try the new one"');
    const h = await post('arc:half'); await assert.rejects(h.text(), /connection terminated/i); assert(!arc.status().failed && arc.failedSince(t0) && arc.status().news.state === 'failed'); assert.equal(await say('hi'), HELLO); assert.equal(of(), OLD.slice(0, 7)); ok('dead in the middle of an answer: the same');
    // it starts and talks nonsense, or does not start
    const py = path.join(dir, NEW, 'server/inkling_server.py'), real = fs.readFileSync(py, 'utf8');
    for (const [bad, why] of [[real.replace("words = ['ready']", "words = ['zxq']"), /zxq/], ['raise SystemExit("error: no such card")', /no such card/]]) { await arc.put({ send() {} }); await arc.stop(); fs.writeFileSync(py, bad); assert.equal(await say('hi'), HELLO); assert.equal(of(), OLD.slice(0, 7)); assert(why.test(arc.status().news.why), arc.status().news.why); assert(!arc.status().failed); } ok('nonsense at the first question, or no start: the old one answers the same question');
    // it proves itself
    fs.writeFileSync(py, real); await arc.put({ send() {} }); await arc.renew(); for (let i = 0; i < lib.PROVEN; i++) assert.equal(await say('hi'), HELLO); assert(!has(OLD) && info().proven); assert.equal(await say('arc:error'), 'llama'); assert(arc.status().failed); ok('after 20 good answers the old one is deleted');
    // a build that fails, and one that is broken off
    await arc.stop(); arc.retry(); old(); fs.rmSync(go); fs.writeFileSync(path.join(tmp, 'nobuild'), ''); await arc.refresh(); assert(/icpx crashed/.test(arc.status().news.why)); assert.equal(await say('hi'), HELLO); await arc.refresh(); assert(!has(NEW) && !has(`${NEW}.new`)); ok('the build fails: said why, the old one stays');
    fs.rmSync(path.join(tmp, 'nobuild')); await arc.stop(); globalThis.fetch = plain; arc = make(); arc.install(); const w2 = arc.refresh(); await wait(1500); const t1 = Date.now(); await arc.quit(); await w2; assert(Date.now() - t1 < 3000 && !arc.building() && !has(`${NEW}.new`) && has(OLD)); ok('Oakbloom closes while it builds'); off();
    const w3 = arc.refresh(); await wait(300); await arc.remove(); await w3; assert(!fs.existsSync(dir)); ok('removed while it builds');
    console.log('t171 passed');
  } catch (e) { console.error(e, said.join('\n')); process.exitCode = 1; }
  await arc.quit(); await arc.stop(); llama.close(); llama.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 100);
})();
