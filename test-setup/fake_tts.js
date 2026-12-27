// A fake llama-tts for tests: writes a tone as long as the text would take to say. FAKE_TTS (a JSON file) steers it:
// { cardFails: true, fail: n (the first n fail), odd: n (the first n are far too long), delay: ms, blocked: true }
const fs = require('fs'), path = require('path');
const cfgFile = process.env.FAKE_TTS, cfg = cfgFile && fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : {};
const a = process.argv.slice(2), val = k => a[a.indexOf(k) + 1], has = k => a.includes(k);
if (cfg.blocked) process.exit(0xC0E90002 | 0);
if (has('--list-devices')) { console.log('Available devices:\n  (none)'); process.exit(0); }
const text = fs.readFileSync(val('-f'), 'utf8'), sample = val('--tts-speaker-file'), size = fs.statSync(sample).size;
if (cfgFile) fs.appendFileSync(cfgFile + '.calls', JSON.stringify({ args: a, text, size, cwd: path.basename(process.cwd()) }) + '\n');
const less = k => fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, [k]: cfg[k] - 1 }));
setTimeout(() => {
  if (cfg.cardFails && has('-ngl') && val('-ngl') === '99') { console.error('0.00.001 E ggml_vulkan: ErrorDeviceLost'); process.exit(3); }
  if (cfg.fail) { less('fail'); console.error('failed to load model'); process.exit(1); }
  let secs = Math.max(0.5, text.normalize('NFC').length / 14); if (cfg.odd) { less('odd'); secs *= 5; }
  const n = Math.round(secs * 24000), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i * 2 * Math.PI * 330 / 24000)), 44 + i * 2);
  fs.writeFileSync(val('-o'), b);
}, cfg.delay || 20);
