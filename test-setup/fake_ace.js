// A fake acestep.cpp for tests: "ace-lm" writes song0.json, "ace-synth" a small MP3 of silence. FAKE_ACE (a JSON file) steers it:
// { fail: n (the first n runs fail), delay: ms, blocked: true }
const fs = require('fs');
const cfgFile = process.env.FAKE_ACE, cfg = cfgFile && fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const [name, ...a] = process.argv.slice(2);
if (cfg.blocked) process.exit(1);
if (!a.length) { console.error('Usage: ' + name + ' --models <dir> --request <json>'); process.exit(0); }
const ask = a[a.indexOf('--request') + 1], job = JSON.parse(fs.readFileSync(ask, 'utf8'));
if (cfgFile) fs.appendFileSync(cfgFile + '.calls', JSON.stringify({ name, job }) + '\n');
const say = t => process.stderr.write(t + '\n');
const steps = name === 'ace-lm' ? [0.25, 0.5, 0.75, 1].map((x, i) => `[LM-Phase2] Step ${(i + 1) * 50}, 1 active, ${Math.round(job.duration * 5 * x)} total codes, 20.0 tok/s`) : [1, 2, 3, 4, 5, 6, 7, 8].map(n => `[DiT] Step ${n}/8 t=0.500`);
say(`[Load] ${name === 'ace-lm' ? 'LM' : 'DiT'} backend: Vulkan0 (CPU threads: 4)`);
if (cfg.fail) { fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, fail: cfg.fail - 1 })); say('ggml_vulkan: ErrorDeviceLost'); process.exit(3); }
(async () => {
  for (const s of steps) { await new Promise(r => setTimeout(r, cfg.delay || 2)); say(s); }
  if (name === 'ace-lm') return fs.writeFileSync(ask.replace(/\.json$/, '0.json'), JSON.stringify(job));
  // MPEG-1 layer III, 128 kbit/s, 48 kHz: 384 bytes and 24 ms a frame; all zeros is silence
  const frame = Buffer.alloc(384); frame.writeUInt32BE(0xfffb9404, 0);
  fs.writeFileSync(ask.replace(/\.json$/, '0.mp3'), Buffer.concat(Array(Math.round(job.duration / 0.024)).fill(frame)));
})();
