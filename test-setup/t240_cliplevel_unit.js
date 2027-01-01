// 2.223: the sound of a new clip is made loud enough, scene by scene.  node t240_cliplevel_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const { level, levelFile, soundIn } = require('../app/core/lib/cliplevel');
const rate = 48000, db = (s, a, b) => { let n = 0; for (let i = Math.round(a * rate) * 2; i < Math.round(b * rate) * 2; i++) n += s[i] * s[i]; return 10 * Math.log10(n / ((b - a) * rate * 2) / 32768 ** 2); };
const tone = loud => { const all = loud.flatMap(([sec, d]) => Array.from({ length: sec * rate }, (_, i) => Math.round(Math.sin(i / 20) * 32768 * Math.SQRT2 * 10 ** (d / 20)))), s = new Int16Array(all.length * 2); all.forEach((x, i) => { s[i * 2] = s[i * 2 + 1] = x; }); return s; };
{ // a quiet scene, a loud one, one that is silent
  const s = tone([[3, -45], [3, -12], [3, -75]]); const most = level(s, 2, rate, [3, 6]);
  assert(most > 15 && most <= 26, String(most)); assert(Math.abs(db(s, 1, 2) + 26) < 1.5, 'lifted: ' + db(s, 1, 2)); assert(Math.abs(db(s, 4, 5) + 19) < 1.5, 'brought down: ' + db(s, 4, 5));
  assert(db(s, 7, 8) < -74, 'silence stays silence'); assert(Math.abs(s[3 * rate * 2]) < 400, 'nearly nothing at the cut, so no click');
}
{ // a scene that is silent for its first 0.6 s, after one with sound: the sound before rings on; a calm scene is left calm
  const s = tone([[4, -25], [0.6, -72], [3.4, -25], [4, -60]]), was = db(s, 4.1, 4.3); level(s, 2, rate, [4, 8]);
  assert(was < -70 && db(s, 4.1, 4.3) > -32, 'no hole: ' + db(s, 4.1, 4.3)); assert(db(s, 8.2, 8.5) < -40, 'the calm scene: ' + db(s, 8.2, 8.5));
}
{ // a hole of 1.2 s that is not quite silent
  const s = tone([[4, -22], [1.2, -46], [3.8, -20]]); level(s, 2, rate, [4]); assert(db(s, 4.2, 4.6) > -30, 'a long hole: ' + db(s, 4.2, 4.6));
}
{ // one clip without cuts: what is loud stays as it is, and no peak goes over the top
  const s = tone([[3, -14]]), was = s.slice(); level(s, 2, rate); assert.deepStrictEqual(s.slice(rate, rate * 3), was.slice(rate, rate * 3));
  const q = tone([[2, -40]]); for (let i = 0; i < 400; i++) q[rate * 2 + i] = i % 4 < 2 ? 20000 : -20000;
  level(q, 2, rate); assert(q.every(x => Math.abs(x) <= 0.84 * 32767 + 1), 'the top holds');
}
{ // an AVI: only its sound changes, and a file without sound is left alone
  const chunk = (id, b) => { const h = Buffer.alloc(8); h.write(id, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, Buffer.alloc(b.length & 1)]); }, list = (t, ...c) => chunk('LIST', Buffer.concat([Buffer.from(t), ...c]));
  const fmt = Buffer.alloc(16); fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(2, 2); fmt.writeUInt32LE(rate, 4); fmt.writeUInt16LE(16, 14);
  const strh = k => { const b = Buffer.alloc(56); b.write(k, 'latin1'); return chunk('strh', b); }, pcm = Buffer.from(tone([[2, -45]]).buffer), pic = Buffer.from('a picture, odd'.slice(0, 13));
  const avi = sound => { const body = Buffer.concat([Buffer.from('AVI '), list('hdrl', list('strl', strh('vids')), ...(sound ? [list('strl', strh('auds'), chunk('strf', fmt))] : [])), list('movi', chunk('00dc', pic), ...(sound ? [chunk('01wb', pcm.subarray(0, 100000)), chunk('00dc', pic), chunk('01wb', pcm.subarray(100000))] : []))]), h = Buffer.alloc(8); h.write('RIFF'); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
  const f = path.join(os.tmpdir(), `oak-level-${process.pid}.avi`), a = avi(true); fs.writeFileSync(f, a); assert(levelFile(f) > 15);
  const b = fs.readFileSync(f), at = soundIn(b); assert.strictEqual(b.length, a.length); assert.strictEqual(at.pieces.length, 2);
  for (const [x, y] of at.pieces) { a.fill(0, x, y); b.fill(0, x, y); } assert(a.equals(b), 'only the sound changed');
  fs.writeFileSync(f, avi(false)); assert.strictEqual(levelFile(f), 0); fs.writeFileSync(f, 'no clip'); assert.strictEqual(levelFile(f), 0); fs.rmSync(f);
}
console.log('T240 CLIP LEVEL UNIT PASSED');
