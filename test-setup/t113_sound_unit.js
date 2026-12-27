// 2.113: a long recording is cut into short files that the browser decodes one by one (ui/sound.js).  node t113_sound_unit.js
'use strict';
const assert = require('assert');
const { cutSound, cutM4a } = require('../app/core/ui/sound.js');
const near = (a, b, d = 0.03) => assert(Math.abs(a - b) < d, `${a} is not ${b}`);

// WAV: 400 s, 8 kHz, mono, 16 bits, with another box before the sound. Three files that together hold every sample.
const n = 400 * 8000, wav = Buffer.alloc(54 + n * 2);
wav.write('RIFF', 0); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('LIST', 36); wav.writeUInt32LE(2, 40); wav.write('data', 46); wav.writeUInt32LE(n * 2, 50);
for (let i = 0; i < n; i++) wav.writeUInt16LE(i & 0xffff, 54 + i * 2);
let s = cutSound(new Uint8Array(wav));
near(s.duration, 400); assert.strictEqual(s.parts.length, 3);
let at = 0;
for (const p of s.parts) { const b = Buffer.from(p.bytes()); assert.strictEqual(b.toString('latin1', 36, 40), 'data'); assert.strictEqual(b.readUInt32LE(40), b.length - 44); assert.strictEqual(b.readUInt16LE(44), at & 0xffff); at += (b.length - 44) / 2; }
assert.strictEqual(at, n);

// MP3: an ID3 tag, then 44.1 kHz frames of 32 and 64 kbit/s in turn, with rubbish in the middle.
const frames = Math.round(400 * 44100 / 1152), bits = [];
for (let i = 0; i < frames; i++) { const f = Buffer.alloc(i % 2 ? 208 : 104); f.set([0xff, 0xfb, i % 2 ? 0x50 : 0x10, 0xc4]); bits.push(f); if (i === 5000) bits.push(Buffer.alloc(33, 7)); }
s = cutSound(new Uint8Array(Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 2]), Buffer.alloc(130, 0xff), ...bits])));
near(s.duration, 400); assert.strictEqual(s.parts.length, 3); assert.strictEqual(s.parts[0].skip, 0); near(s.parts[1].skip, 10 * 1152 / 44100, 1e-6);
for (const p of s.parts) assert.deepStrictEqual([...p.bytes().subarray(0, 2)], [0xff, 0xfb]);

// M4A: 0.6 s made by ffmpeg, 16 kHz mono. Every frame gets a header with its length, the rate (8: 16 kHz) and one channel.
const m4a = new Uint8Array(Buffer.from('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', 'base64'));
s = cutSound(m4a); near(s.duration, 0.6, 0.15);
const aac = s.parts[0].bytes(); let count = 0;
for (let i = 0; i < aac.length; count++) {
  assert(aac[i] === 0xff && aac[i + 1] === 0xf1 && ((aac[i + 2] >> 2) & 15) === 8 && (((aac[i + 2] & 1) << 2) | (aac[i + 3] >> 6)) === 1, `frame ${count}`);
  i += ((aac[i + 3] & 3) << 11) | (aac[i + 4] << 3) | (aac[i + 5] >> 5);
}
near(count * 1024 / 16000, s.duration, 1e-6);

// Anything else, and damaged files: not cut (and never an endless loop).
for (const b of [[], [1, 2, 3], Buffer.from('OggS' + 'x'.repeat(5000)), Buffer.from('RIFF0000WAVE')]) assert.strictEqual(cutSound(new Uint8Array(b)), null);
for (const cut of [100, 300, 700, m4a.length - 5]) { let r = null; try { r = cutM4a(m4a.slice(0, cut)); } catch { /* the caller decodes it whole */ } assert(!r || r.parts.length); }
console.log('T113 SOUND TEST PASSED');
