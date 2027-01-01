// A fake sd-cli for tests: prints what the real one prints and "draws" a small PNG. FAKE_SD (a JSON file) steers it:
// { budget: MiB now, auto: 'slow' | 'fail', fail: n (the first n pictures fail), lost: true, blocked: true, delay: ms per step, uma, two, noGpu }
const fs = require('fs'), zlib = require('zlib');
const cfgFile = process.env.FAKE_SD; const cfg = cfgFile && fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const a = process.argv.slice(2), val = k => a[a.indexOf(k) + 1], has = k => a.includes(k);
if (cfgFile) fs.appendFileSync(cfgFile + '.calls', JSON.stringify(a) + '\n');
if (cfg.blocked) process.exit(0xC0E90002 | 0);
if (!cfg.noGpu) console.log(`ggml_vulkan: Found 1 Vulkan devices:\nggml_vulkan: 0 = ${cfg.two ? 'Intel(R) Iris(R) Xe Graphics (Intel Corporation) | uma: 1 | fp16: 1\nggml_vulkan: 1 = NVIDIA GeForce RTX 3060 Laptop GPU (NVIDIA) | uma: 0 | fp16: 1' : 'Intel(R) Arc(TM) B580 Graphics (Intel Corporation) | uma: 0 | rebar: 1'}`);
if (has('--list-devices')) process.exit(0);
function png(w, h) {                                          // a plain gradient
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 40 + 150 * x / w; raw[o + 1] = 90 + 100 * y / h; raw[o + 2] = 160; }
  const crcT = [...Array(256)].map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const ch = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(raw)), ch('IEND', Buffer.alloc(0))]);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const cur = cfgFile && fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : cfg;
  console.log(`[V]   Vulkan0: available weight/compute budget ${(cur.budget || 10804.91).toFixed(2)} MiB --- auto_fit.cpp:1`);
  await sleep(cfg.start || 60);
  if (has('--attn-type') && val('--attn-type') === 'auto' && cfg.auto === 'fail') process.exit(1);
  if (cur.fail) { fs.writeFileSync(cfgFile, JSON.stringify({ ...cur, fail: cur.fail - 1 })); console.log(cur.lost ? '[E] vk::Queue::submit: ErrorDeviceLost' : '[E] something broke'); process.exit(3); }
  if (val('-M') === 'dgl') {                                 // 2.119: a clip in parts, from a script: 8 steps for each part
    const script = fs.readFileSync(val('--script'), 'utf8'); fs.writeFileSync(cfgFile + '.script', script);
    if (cur.failDgl) { fs.writeFileSync(cfgFile, JSON.stringify({ ...cur, failDgl: cur.failDgl - 1 })); console.log('[E] device memory precheck failed'); process.exit(1); }
    const out = JSON.parse(/video::save\(("[^"]*")/.exec(script)[1]);
    for (let p = 0; p < (script.match(/= sample\(/g) || []).length; p++) {
      console.log('[I] sampling started: method=euler, steps=8 --- sampling.cpp:59');
      for (let i = 1; i <= 8; i++) { await sleep(cfg.delay || 5); process.stdout.write(`\r  |====>   | ${i}/8 -   15.00s/it - ETA 00:01\x1b[K`); }
      for (let i = 1; i <= 10; i++) process.stdout.write(`\r  |==>   | ${i}/10 - 3.10s/it\x1b[K`);
    }
    if (cfg.clip) fs.copyFileSync(cfg.clip, out); else fs.writeFileSync(out, 'RIFF1234AVI ');
    return console.log("[I] save result video to '" + out + "'");
  }
  if (val('-M') === 'vid_gen') {                             // 2.115: a clip, in one or two stages; cfg.clip is the AVI to hand over
    for (const n of has('--high-noise-steps') ? [2, 2] : has('--hires') ? [8, 3] : [8]) {
      console.log(`[I] sampling started: method=euler, steps=${n} --- sampling.cpp:59`);
      for (let i = 1; i <= n; i++) { await sleep(cfg.delay || 15); process.stdout.write(`\r  |====>   | ${i}/${n} -   ${((cfg.delay || 15) / 1000).toFixed(2)}s/it - ETA 00:01\x1b[K`); }
    }
    for (let i = 1; i <= 4; i++) { await sleep(cfg.delay || 15); process.stdout.write(`\r  |==>   | ${i}/4 - 0.10s/it\x1b[K`); }
    if (cfg.clip) fs.copyFileSync(cfg.clip, val('-o')); else fs.writeFileSync(val('-o'), 'RIFF1234AVI ');
    return console.log('[I] saved');
  }
  const n = +val('--steps'), slow = val('--attn-type') === (cfg.auto === 'fast' ? 'flash' : 'auto') ? cfg.slow || 4 : 1, d = (cfg.delay || 15) * slow;
  console.log(`[I] sampling started: method=euler, steps=${n} --- sampling.cpp:59`);
  for (let i = 1; i <= n; i++) { await sleep(d); process.stdout.write(`\r  |====>   | ${i}/${n} -   ${(d / 1000).toFixed(2)}s/it - ETA 00:01\x1b[K`); }
  console.log(`\n[I] sample completed in ${(n * d / 1000).toFixed(2)} s --- executor.cpp:22`);
  await sleep(d);
  fs.writeFileSync(val('-o'), png(+val('-W'), +val('-H')));
  console.log('[I] 1/1 images saved');
})();
