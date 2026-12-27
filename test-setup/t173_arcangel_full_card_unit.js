// 2.171: another program fills the graphics card, or ArcAngel falls silent: llama.cpp answers soon.
//   node test-setup/t173_arcangel_full_card_unit.js   (Linux)
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
if (process.platform !== 'linux' || process.arch !== 'x64') { console.log('skipped: Linux on x64 only'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-full-')), G = 1024 ** 3, wait = ms => new Promise(r => setTimeout(r, ms)), proc = path.join(tmp, 'proc'), full = path.join(tmp, 'full'), arcLog = path.join(tmp, 'arc.jsonl');
Object.assign(process.env, { OAK_ARC_PORT: '19975', OAK_ONEAPI: path.join(tmp, 'oneapi'), OAK_ARC_PROC: proc, OAK_ARC_QUIET_MS: '1500', OAK_ARC_WATCH_MS: '200', FAKE_ARC_LOG: arcLog, FAKE_ARC_FULL: full });
fs.mkdirSync(proc); fs.mkdirSync(process.env.OAK_ONEAPI); fs.writeFileSync(path.join(process.env.OAK_ONEAPI, 'setvars.sh'), '');
const lib = require('../app/core/lib/arcangel'), Q = 'unsloth/Qwen4-35B-A3B-GGUF:Q4_K_M', SLOT = '0000:03:00.0';
// A process with the card open, as the xe driver describes it.
function holds(pid, parent, gib, { moved = 0, client = pid, slot = SLOT, fd = 5 } = {}) {
  const d = path.join(proc, String(pid)); for (const n of ['fd', 'fdinfo']) fs.mkdirSync(path.join(d, n), { recursive: true });
  fs.writeFileSync(path.join(d, 'stat'), `${pid} (a (b) c) S ${parent} 1 1`); fs.rmSync(path.join(d, 'fd', String(fd)), { force: true }); fs.symlinkSync('/dev/dri/renderD128', path.join(d, 'fd', String(fd)));
  fs.writeFileSync(path.join(d, 'fdinfo', String(fd)), `pos:\t0\ndrm-driver:\txe\ndrm-client-id:\t${client}\ndrm-pdev:\t${slot}\ndrm-total-vram0:\t${gib * 1048576} KiB\ndrm-resident-vram0:\t${gib * 1048576} KiB\ndrm-total-gtt:\t${moved * 1048576} KiB\ndrm-resident-gtt:\t${moved * 1048576} KiB\ndrm-total-system:\t0\n`);
}
const real = Date.now; let now = 0; Date.now = () => real() + now;   // a minute later
const leaves = pid => fs.rmSync(path.join(proc, String(pid)), { recursive: true, force: true });

(async () => {
  holds(500, 1, 2); holds(501, 500, 1, { client: 500 }); holds(502, 1, 3, { slot: '0000:00:02.0' }); holds(700, 1, 8); holds(701, 700, 1);
  assert.equal(lib.othersOnCard(SLOT, [700]).card, 1 * G, 'a client counts once, another card not at all, own programs and what they started neither'); assert.equal(lib.othersOnCard(SLOT, []).card, 10 * G);
  for (const p of [500, 501, 502, 700, 701]) leaves(p); console.log('ok: counts what others hold');

  const seen = [];
  const llama = http.createServer((q, r) => { let d = ''; q.on('data', x => { d += x; }); q.on('end', () => { seen.push(q.url); r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(/models/.test(q.url) ? { data: stuck ? [{ id: Q, status: { value: 'loaded' } }] : [] } : { choices: [{ message: { content: 'llama' }, delta: { content: 'llama' } }] })); }); });
  await new Promise(ok => llama.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${llama.address().port}`, root = path.join(tmp, 'root'), model = path.join(tmp, 'm.gguf'), log = []; fs.writeFileSync(model, 'x');
  const arc = lib.make({ root, logDir: path.join(tmp, 'logs'), base, files: () => ({ model }), on: () => true, hw: () => ({ ram: 62 * G, gpu: { vendor: 'intel', device: '0xe20b', vram: 11.93 * G, slot: SLOT } }), log: t => log.push(t), taken: () => taken }); let taken = false, stuck = false;
  const home = path.join(root, 'arcangel', lib.COMMIT.slice(0, 12)); for (const d of ['build', 'server/.venv/bin']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, 'build/libinkling.so'), ''); fs.writeFileSync(path.join(home, 'oakbloom.json'), '{"chip":"bmg_g21"}'); fs.copyFileSync(path.join(__dirname, 'fake_arcangel.py'), path.join(home, 'server/inkling_server.py'));
  const py = path.join(home, 'server/.venv/bin/python'); const python = pre => fs.writeFileSync(py, `#!/bin/sh\n${pre}exec python3 "$@"\n`, { mode: 0o755 }); python('');
  arc.install();
  const starts = () => (fs.existsSync(arcLog) ? fs.readFileSync(arcLog, 'utf8').split('\n').filter(l => l.includes('"start"')).length : 0), told = []; arc.onFail((w, k) => told.push(k));
  const ask = async (content, stream = true) => { const t = await (await fetch(`${base}/v1/chat/completions`, { method: 'POST', body: JSON.stringify({ model: Q, stream, messages: [{ role: 'user', content }] }) })).text(); return /llama/.test(t) ? 'llama' : /Hello /.test(t) ? 'arc' : t; };
  const timed = async (...a) => { const t = Date.now(), r = await ask(...a); return [r, Date.now() - t]; };
  try {
    holds(600, 1, 7); let [r, ms] = await timed('hi'); assert.equal(r, 'llama'); assert(ms < 1000 && starts() === 0 && !arc.status().failed && told[0] === 'busy', `${ms}`); console.log('ok: the card is taken: llama.cpp at once, ArcAngel not started, no failure');
    leaves(600); assert.equal(await ask('hi'), 'arc'); console.log('ok: free again: ArcAngel answers the next question');
    await arc.stop(); python('sleep 8\n'); setTimeout(() => holds(600, 1, 7), 1500); [r, ms] = await timed('hi'); assert.equal(r, 'llama'); assert(ms < 5000 && !arc.status().failed, `${ms}`); python(''); leaves(600); console.log('ok: taken while ArcAngel loads: it gives up');
    assert.equal(await ask('hi'), 'arc'); await wait(100); [r, ms] = await timed('arc:slow'); assert.equal(r, 'arc'); assert(ms > 3500 && !arc.status().failed); console.log('ok: silent but writing (a long tool call) is waited for');
    for (const stream of [true, false]) { arc.retry(); assert.equal(await ask('hi'), 'arc'); [r, ms] = await timed('arc:hang', stream); assert.equal(r, 'llama'); assert(ms < 5000 && /no word for/.test(arc.status().failed), `${ms} ${arc.status().failed}`); } console.log('ok: silent and not writing: llama.cpp answers, streamed or not');
    arc.retry(); assert.equal(await ask('hi'), 'arc'); const p = timed('arc:hang'); await wait(300); holds(600, 1, 7); [r] = await p; assert.equal(r, 'llama'); assert(!arc.status().failed); leaves(600); now += 61000; console.log('ok: silent on a card that was taken: not held against it');
    // Another program came while ArcAngel ran: errors are not held against it, and it makes way when it has nothing to do.
    for (const how of ['error', 'die', 'long']) {
      holds(600, 1, 1); assert.equal(await ask('hi'), 'arc'); const t0 = Date.now(), q = ask(`arc:${how} late`).catch(x => String(x)); await wait(how === 'long' ? 1500 : 200); holds(600, 1, 3); const a = await q; assert(how === 'long' ? /terminated/i.test(a) : a === 'llama', `${how}: ${a}`); assert(!arc.status().failed && arc.failedSince(t0), how); assert.equal(await ask('hi'), 'llama', 'the same answer goes on with llama.cpp');
      leaves(600); now += 61000; assert.equal(await ask('hi'), 'arc', 'and a later one with ArcAngel');
    } console.log('ok: another program comes while it answers: ArcAngel leaves the card, llama.cpp writes the answer');
    // The driver moved the other program's memory off the card, because ArcAngel holds it (both start at the same moment).
    await arc.stop(); python('sleep 3\n'); { const n0 = starts(), q = timed('hi'); await wait(600); holds(600, 1, 0.5, { moved: 7 }); [r, ms] = await q; assert(r === 'llama' && ms < 2500 && starts() === n0 && !arc.status().failed, `${r} ${ms}`); } python(''); leaves(600); now += 61000; assert.equal(await ask('hi'), 'arc'); console.log('ok: seen while loading, before ArcAngel gets its first question');
    holds(600, 1, 3); await wait(700); assert(!arc.status().running && !arc.status().failed); assert.equal(await ask('hi'), 'arc'); await wait(500); assert(arc.status().running, 'what was there before does not count'); leaves(600); console.log('ok: it makes way when it has nothing to do');
    // Oakbloom's own programs: a picture is being made while another program asks something.
    await arc.stop(); taken = true; let answered = ''; let c = starts(); const w1 = ask('hi').then(x => { answered = x; }); await wait(700); assert(!answered && starts() === c, 'nothing starts beside a picture'); taken = false; await w1; assert.equal(answered, 'arc');
    await arc.stop(); python('sleep 2\n'); const w2 = ask('hi').then(x => { answered = x; }); answered = ''; await wait(700); taken = true; await wait(900); assert(!arc.status().running && !arc.status().starting && !answered, 'a start is broken off'); taken = false; await w2; assert(answered && !arc.status().failed); python(''); console.log('ok: never beside a picture, a video or speech of Oakbloom itself');
    await arc.stop(); stuck = true; c = starts(); assert.equal(await ask('hi'), 'llama'); assert(starts() === c && !arc.status().failed); stuck = false; console.log('ok: llama.cpp does not let go: ArcAngel does not start');
    await arc.stop(); fs.writeFileSync(full, ''); const n = starts(); assert.equal(await ask('hi'), 'llama'); assert.equal(await ask('hi'), 'llama'); assert.equal(starts(), n + 1); assert(!arc.status().failed && !arc.status().running); console.log('ok: it found no room itself: llama.cpp, and not tried again at once');
    console.log('\nT173 PASSED');
  } catch (e) { console.log(log.join('\n')); console.error(e); process.exitCode = 1; }
  await arc.stop(); llama.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit();
})();
