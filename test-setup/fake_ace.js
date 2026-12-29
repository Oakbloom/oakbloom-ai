// The music programs, made up for tests: acestep.cpp's "ace-lm" writes song0.json, its "ace-synth" a small MP3 of silence, llama.cpp's
// "llama-tts" a WAV of one level. FAKE_ACE (a JSON file) steers them: { fail: n (the first n runs fail), delay: ms, blocked: true,
// frames: n (llama-tts ends the song there) }
const fs = require('fs');
const cfgFile = process.env.FAKE_ACE, cfg = cfgFile && fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const [name, ...a] = process.argv.slice(2);
if (cfg.blocked) process.exit(1);
if (!a.length || a[0] === '--help') { console.error('Usage: ' + name + ' --models <dir> --request <json>'); process.exit(0); }
const arg = n => a[a.indexOf(n) + 1], tts = name === 'llama-tts';
const ask = tts ? arg('-f') : arg('--request'), job = tts ? { text: fs.readFileSync(ask, 'utf8'), frames: +arg('-n'), places: +arg('-c') } : JSON.parse(fs.readFileSync(ask, 'utf8'));
if (cfgFile) fs.appendFileSync(cfgFile + '.calls', JSON.stringify({ name, job }) + '\n');
const say = t => process.stderr.write(t + '\n');
const steps = tts ? [0.25, 0.5, 0.75, 1].map(x => `0.10.000.000 I frames generated: ${Math.round(job.frames * x)}, speed: 20.00 frames/s`) : name === 'ace-lm' ? [0.25, 0.5, 0.75, 1].map((x, i) => `[LM-Phase2] Step ${(i + 1) * 50}, 1 active, ${Math.round(job.duration * 5 * x)} total codes, 20.0 tok/s`) : [1, 2, 3, 4, 5, 6, 7, 8].map(n => `[DiT] Step ${n}/8 t=0.500`);
if (!tts) say(`[Load] ${name === 'ace-lm' ? 'LM' : 'DiT'} backend: Vulkan0 (CPU threads: 4)`);
if (cfg.fail) { fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, fail: cfg.fail - 1 })); say('ggml_vulkan: ErrorDeviceLost'); process.exit(3); }
(async () => {
  for (const s of steps) { await new Promise(r => setTimeout(r, cfg.delay || 2)); say(s); }
  if (name === 'ace-lm') return fs.writeFileSync(ask.replace(/\.json$/, '0.json'), JSON.stringify(job));
  if (tts) {                                               // 16 bits, two channels, 44.1 kHz
    const pcm = Buffer.alloc(Math.round((cfg.frames ?? job.frames) / 25 * 44100) * 4, Buffer.from([0x10, 0x27])), h = Buffer.alloc(44);   // 10000 all the way: loud to the end
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(44100, 24); h.writeUInt32LE(176400, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    return fs.writeFileSync(arg('-o'), Buffer.concat([h, pcm]));
  }
  // MPEG-1 layer III, 128 kbit/s, 48 kHz: 384 bytes and 24 ms a frame; all zeros is silence
  const frame = Buffer.alloc(384); frame.writeUInt32BE(0xfffb9404, 0);
  fs.writeFileSync(ask.replace(/\.json$/, '0.mp3'), Buffer.concat(Array(Math.round(job.duration / 0.024)).fill(frame)));
})();
