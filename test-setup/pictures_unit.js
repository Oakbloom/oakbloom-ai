// Tests for lib/pictures.js with a fake engine and a fake download server: node pictures_unit.js <app/core folder>
const path = require('path'), fs = require('fs'), os = require('os'), http = require('http'), crypto = require('crypto'), assert = require('assert');
const P = require(path.resolve(process.argv[2], 'lib/pictures.js'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oakpic-'));
const cfg = path.join(root, 'fake.json'); process.env.FAKE_SD = cfg;
const set = o => { fs.writeFileSync(cfg, JSON.stringify(o)); fs.rmSync(cfg + '.calls', { force: true }); };
const calls = () => fs.readFileSync(cfg + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x)).filter(a => !a.includes('--list-devices'));
const run = [process.execPath, path.join(__dirname, 'fake_sd.js')];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
(async () => {
  // sizes and devices
  const jpg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108028003c003012200021101031101', 'hex');
  assert.deepStrictEqual(P.pictureSize(jpg), [960, 640]);
  assert.strictEqual(P.pictureSize(Buffer.from('not a picture at all, sorry about that')), null);
  for (const s of [[4000, 3000], [600, 800], [100, 5000], [1024, 1024]]) { const [w, h] = P.editSize(s); assert(w % 16 === 0 && h % 16 === 0 && w * h < 1.15e6, s + ' -> ' + w + 'x' + h); }
  assert.deepStrictEqual(P.editSize([1024, 1024]), [1024, 1024]);
  const two = P.parseDevices('ggml_vulkan: 0 = Intel(R) Iris(R) Xe Graphics (Intel Corporation) | uma: 1 | x\nggml_vulkan: 1 = AMD Radeon RX 7800 XT (AMD proprietary driver) | uma: 0 | x');
  assert.strictEqual(P.bestDevice(two).id, 'Vulkan1'); assert.strictEqual(two[1].name, 'AMD Radeon RX 7800 XT'); assert.strictEqual(two[0].name, 'Intel(R) Iris(R) Xe Graphics');

  // pictures the model made are not sent back to it; page screenshots still are
  const A = require(path.resolve(process.argv[2], 'lib/agent.js'));
  const rows = n => [{ role: 'user', content: 'x', data: {} }, { role: 'assistant', content: '', data: { toolCalls: [{ id: '1', name: n, arguments: '{}' }] } }, { role: 'tool', content: 'ok', data: { name: n, toolCallId: '1', images: [{ id: 'a' }] } }];
  assert.strictEqual(A.toModelMessages(rows('make_picture'), () => 'data:x').length, 3); assert.strictEqual(A.toModelMessages(rows('look_at_page'), () => 'data:x').length, 4);

  // downloads: resume, a broken connection, a damaged file
  const data = {}, files = {}; let cut = { zimage: 1 }, bad = { zvae: 1 }, ranges = 0;
  for (const k of Object.keys(P.FILES)) data[k] = crypto.randomBytes(300000);
  const srv = http.createServer((q, r) => {
    const k = q.url.slice(1), b = data[k], m = /bytes=(\d+)-/.exec(q.headers.range || ''), from = m ? +m[1] : 0; if (m) ranges++;
    r.writeHead(m ? 206 : 200, { 'Content-Length': b.length - from });
    if (cut[k]-- > 0) { r.write(b.subarray(from, from + 120000)); return setTimeout(() => r.destroy(), 50); }
    r.end(bad[k]-- > 0 ? crypto.randomBytes(b.length - from) : b.subarray(from));
  }).listen(0, '127.0.0.1'); await new Promise(r => srv.on('listening', r));
  for (const k of Object.keys(data)) files[k] = { name: k + '.bin', bytes: 300000, sha256: sha(data[k]), url: `http://127.0.0.1:${srv.address().port}/${k}` };
  let freed = 0, log = [];
  const p = P.makePictures({ root, run, files, log: t => log.push(t), freeChatModel: async need => { if (need) return false; freed++; const c = JSON.parse(fs.readFileSync(cfg, 'utf8')); if (c.after) fs.writeFileSync(cfg, JSON.stringify({ ...c, budget: c.after })); return true; } });
  set({});
  assert.strictEqual(p.tools(), null, 'no tools before a model is there');
  const ev = []; await p.install('zimage', e => ev.push(e));
  assert(p.installed('zimage') && !p.installed('klein')); assert(ranges >= 1, 'resumed');
  assert(log.some(l => /damaged/.test(l)), 'a damaged file was noticed');
  for (const k of ['zimage', 'zvae', 'text']) assert(fs.readFileSync(path.join(root, 'pictures/models', k + '.bin')).equals(data[k]));
  assert.strictEqual(p.status().models[1].toDownload, 600000, 'the shared file is not downloaded twice');
  const ab = new AbortController(); ab.abort(); await assert.rejects(p.install('klein', () => {}, ab.signal), /cancelled/i);

  // the settings test: flash wins; auto wins when it is faster; a failing one is skipped; two cards; no card
  set({ delay: 60 }); let t = await p.tune(); assert.strictEqual(t.attn, 'flash'); assert.strictEqual(t.device, ''); assert.strictEqual(freed, 1);
  set({ auto: 'fail' }); assert.strictEqual((await p.tune()).attn, 'flash');
  set({ two: true }); t = await p.tune(); assert.strictEqual(t.device, 'Vulkan1'); assert.match(t.name, /3060/); assert(calls()[0].includes('Vulkan1'));
  set({ noGpu: true }); t = await p.tune(); assert(t.small && t.device === 'cpu');
  let r = await p.draw('zimage', { prompt: 'x', width: 1024, height: 1024 }); assert.deepStrictEqual([r.width, r.height, r.small], [512, 512, true]);

  // another card since the test: tested again by itself
  set({}); await p.draw('zimage', { prompt: 'x', width: 1024, height: 1024 }); assert.strictEqual(p.status().tuned.name, 'Intel(R) Arc(TM) B580 Graphics');

  // the tools
  const tools = p.tools({ chatPictures: () => [] });
  assert.deepStrictEqual(tools.definitions().map(d => d.function.name), ['make_picture']);
  set({}); freed = 0; const prog = [];
  r = await tools.execute('make_picture', { prompt: 'a "quoted" cat & dog; $(rm) %PATH%', shape: 'landscape' }, undefined, x => prog.push(x));
  assert(r.ok, r.text); assert.deepStrictEqual(P.pictureSize(r.picture), [1216, 832]); assert.strictEqual(freed, 0, 'enough room: the chat model stays');
  assert.strictEqual(calls()[0].at(-1), 'a "quoted" cat & dog; $(rm) %PATH%', 'the prompt arrives unchanged'); assert(calls()[0].includes('--vae-tiling'));
  assert(prog.some(x => x.text === 'Drawing, step 2 of 8' && x.done === 1) && prog.some(x => /Finishing/.test(x.text)), JSON.stringify(prog));
  assert(!(await tools.execute('make_picture', {})).ok);

  set({ budget: 1500, after: 9000 }); r = await tools.execute('make_picture', { prompt: 'x' }); assert(r.ok); assert.strictEqual(freed, 1, 'little room: the chat model goes'); assert.strictEqual(calls().length, 2);
  set({ fail: 1, lost: true }); r = await tools.execute('make_picture', { prompt: 'x' }); assert(r.ok, 'tried again after a card reset');
  set({ fail: 2, lost: true }); r = await tools.execute('make_picture', { prompt: 'x' }); assert(!r.ok); assert.match(r.text, /reset the card twice/);
  set({ fail: 2 }); r = await tools.execute('make_picture', { prompt: 'x' }); assert.match(r.summary, /something broke/);

  // Stop, and one picture at a time
  set({ delay: 500 }); const c = new AbortController(); const t0 = Date.now(); setTimeout(() => c.abort(), 400);
  const running = tools.execute('make_picture', { prompt: 'x' }, c.signal); await new Promise(z => setTimeout(z, 150));
  assert.match((await tools.execute('make_picture', { prompt: 'y' })).summary, /Another picture/); assert.throws(() => p.remove('zimage'), /being made/);
  r = await running; assert.strictEqual(r.summary, 'stopped'); assert(Date.now() - t0 < 1500); assert(!p.isBusy());

  // editing with klein
  await p.install('klein', () => {}); const pic = { type: 'image/png', buf: (await p.draw('zimage', { prompt: 'x', width: 832, height: 1216 })).png };
  let list = []; const t2 = p.tools({ chatPictures: () => list });
  assert.strictEqual(t2.definitions().length, 2);
  assert.match((await t2.execute('edit_picture', { instruction: 'winter' })).text, /no picture in this chat/);
  list = [pic]; assert.match((await t2.execute('edit_picture', { instruction: 'winter', picture: 3 })).text, /only 1 picture/);
  set({}); r = await t2.execute('edit_picture', { instruction: 'winter' }); assert(r.ok, r.text); assert.deepStrictEqual(P.pictureSize(r.picture), [848, 1232].every((v, i) => v === P.editSize([832, 1216])[i]) ? [848, 1232] : P.editSize([832, 1216]));
  assert(calls()[0].includes('-r') && !calls()[0].includes('--vae-tiling'));
  set({ budget: 4000, after: 5500 }); r = await t2.execute('edit_picture', { instruction: 'winter' }); assert(r.ok); assert(calls().at(-1).includes('--vae-tiling') && calls().length === 3, 'a small card decodes in tiles');
  // 2.135: a new picture is drawn with what the test found fastest, a change with flash attention (it needs more room), and
  // with the other setting when that fails or was far too slow in the test.
  const attn = () => calls().map(a => a[a.indexOf('--attn-type') + 1]).join();
  set({ auto: 'fast', slow: 2, delay: 80 }); t = await p.tune(); assert.strictEqual(t.attn, 'auto'); assert.strictEqual(t.noFlash, false);
  set({}); r = await t2.execute('make_picture', { prompt: 'x' }); assert(r.ok); assert.strictEqual(attn(), 'auto'); assert.doesNotMatch(r.text, /earlier one/);
  // 2.209: three versions in one round of steps are all made from the picture that was number 1 when they were asked for
  { const first = list[0], from = [], real = fs.writeFileSync; set({}); t2.round();
    fs.writeFileSync = (f, b, ...x) => { if (Buffer.isBuffer(b) && /\.(png|jpg|webp)$/.test(String(f))) from.push(b); return real(f, b, ...x); };
    try {
      for (const w of ['winter', 'night', 'autumn']) { const x = await t2.execute('edit_picture', { instruction: w, picture: 1 }); assert(x.ok, x.text); list = [{ type: 'image/png', buf: x.picture }, ...list]; }
      const at = from.filter(b => b.equals(first.buf)).length; assert.strictEqual(at, 3, 'each from the original');
      from.length = 0; t2.round(); await t2.execute('edit_picture', { instruction: 'snow', picture: 1 }); assert(from.some(b => b.equals(list[0].buf)), 'the next round counts anew');
    } finally { fs.writeFileSync = real; list = [first]; t2.round(); } }
  set({}); assert((await t2.execute('edit_picture', { instruction: 'winter' })).ok); assert.strictEqual(attn(), 'flash');
  set({ fail: 1 }); assert((await t2.execute('edit_picture', { instruction: 'winter' })).ok); assert.strictEqual(attn(), 'flash,auto');
  set({ auto: 'fast', slow: 5, delay: 60 }); assert.strictEqual((await p.tune()).noFlash, true); set({}); await t2.execute('edit_picture', { instruction: 'winter' }); assert.strictEqual(attn(), 'auto');
  // Without the model for changes: a new picture, and the model is told that the old one is as it was.
  p.remove('klein'); const t3 = p.tools({ chatPictures: () => list }); set({}); r = await t3.execute('make_picture', { prompt: 'x' });
  assert.match(r.text, /This is a new picture; the earlier one was not changed\..*FLUX\.2 klein 4B can change a picture once it is downloaded in Setup → Pictures, video & music/);
  const was = list; list = []; assert.doesNotMatch((await t3.execute('make_picture', { prompt: 'x' })).text, /earlier one/); list = was; await p.install('klein', () => {});
  list = [{ type: 'image/gif', buf: Buffer.from('GIF89a') }]; assert(!(await t2.execute('edit_picture', { instruction: 'x' })).ok);
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'pictures/tmp')), [], 'no files left');

  // a blocked engine
  set({ blocked: true }); await assert.rejects(p.tune(), process.platform === "linux" ? /did not start on this computer/ : /not signed/);
  set({});
  // remove: shared files stay for the other model, and everything goes with the last
  p.remove('zimage'); assert(!p.installed('zimage') && p.installed('klein')); assert(p.tools().has('make_picture'), 'klein makes pictures when it is alone');
  p.remove('klein'); assert(!fs.existsSync(path.join(root, 'pictures')));

  // a computer with the build from before 2.115: pictures go on with it, videos need the new one, and Setup's next download swaps them
  if (process.platform === 'linux') {
    const old = path.join(root, 'pictures/engine/master-1243-999f489'), sh = `#!/bin/sh\nexec "${run[0]}" "${run[1]}" "$@"\n`;
    fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'sd-cli'), sh, { mode: 0o755 });
    fs.mkdirSync(path.join(root, 'pictures/models'), { recursive: true });
    for (const k of Object.keys(P.FILES)) fs.writeFileSync(path.join(root, 'pictures/models', k + '.bin'), data[k]);
    const src = path.join(root, 'new'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'sd-cli'), sh);
    require('child_process').execFileSync('python3', ['-I', '-m', 'zipfile', '-c', path.join(root, 'e.zip'), path.join(src, 'sd-cli')]);
    data.engine = fs.readFileSync(path.join(root, 'e.zip'));
    const engine = { tag: 'new-build', exe: 'sd-cli', bytes: data.engine.length, sha256: sha(data.engine), url: `http://127.0.0.1:${srv.address().port}/engine` };
    const q = P.makePictures({ root, files, engine });
    assert(q.installed('zimage') && !q.installed('wan')); assert.strictEqual(q.status().tag, 'master-1243-999f489');
    await q.draw('zimage', { prompt: 'x', width: 1024, height: 1024 }); assert(q.status().tuned, 'measured with the old build');
    const m = q.status().models; assert.strictEqual(m.find(x => x.id === 'zimage').toDownload, 0); assert.strictEqual(m.find(x => x.id === 'wan').toDownload, engine.bytes);
    await q.install('wan', () => {}); assert(q.installed('wan') && q.installed('zimage')); assert(!fs.existsSync(old), 'the old build is gone');
    assert.strictEqual(q.status().tag, 'new-build'); assert.strictEqual(q.status().tuned, null, 'measured again with the new build');
    await q.draw('zimage', { prompt: 'x', width: 1024, height: 1024 });
  }
  srv.close(); fs.rmSync(root, { recursive: true, force: true }); console.log('pictures unit passed');
})().catch(e => { console.error(e); process.exit(1); });
