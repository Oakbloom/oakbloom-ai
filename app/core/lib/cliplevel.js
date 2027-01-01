// Oakbloom Core - makes the sound of a new clip loud enough to hear (2.223). The video model makes calm scenes almost silent:
// waves and wind at -40 dB, where a film has them near -25. This lifts what is quiet, second by second and scene by scene,
// leaves what is loud enough alone, and keeps the top just under full strength. It works in the clip's AVI, before it
// becomes an MP4. Real silence stays silent: lifted, it would only be hiss.
'use strict';
const fs = require('node:fs');

const AIM = -21, SHARE = 0.8, MOST = 26;       // dB: how loud a second should be, how much of the way there it is brought, the most it is lifted
const SILENT = -66, QUIET = -56;               // below SILENT nothing is lifted, from QUIET on fully
const TOP = 0.84, STEP = 0.05, AROUND = 0.75;  // the highest peak (-1.5 dB); how often, and over how many seconds to each side, loudness is measured

// lower: also bring what is too loud down. Only between scenes, where a loud one after a quiet one makes you jump.
const liftFor = (db, lower) => {
  if (!(db > SILENT)) return 0;
  const way = (AIM - db) * SHARE;
  return way < 0 ? (lower ? way : 0) : Math.min(MOST, way) * Math.min(1, (db - SILENT) / (QUIET - SILENT));
};

// A scene that starts from a still picture can be silent until something moves, for half a second or so, and after a scene with
// sound that is heard as a fault. There the end of the scene before rings on: its last moment backwards, which joins without
// a click, fading out. Only where the scene before and the scene itself have sound.
const HOLE = -48, UNDER = 18, HEARD = -42, LONGEST = 1.5;    // dB, dB under the rest of the scene, dB and seconds
function bridge(samples, channels, rate, edges) {
  const loud = (a, b) => { let n = 0; for (let i = a * channels; i < b * channels; i++) n += samples[i] * samples[i]; return 10 * Math.log10(n / Math.max(1, (b - a) * channels) / 32768 ** 2); };
  const hop = Math.round(rate * 0.1);
  for (let e = 1; e + 1 < edges.length; e++) {
    const at = edges[e], most = Math.round(rate * LONGEST);
    if (at - edges[e - 1] < most * 2 || edges[e + 1] - at < most * 2) continue;
    const rest = loud(at + most, edges[e + 1]), hole = Math.max(HOLE, rest - UNDER);
    if (rest < HEARD) continue;
    let gap = 0; while (gap < most && loud(at + gap, at + gap + hop) < hole) gap += hop;
    if (gap < hop * 2 || gap >= most || loud(at - gap, at) < HEARD) continue;
    const over = Math.min(most, gap + hop);
    for (let i = 0; i < over; i++) for (let c = 0; c < channels; c++) {
      const to = (at + i) * channels + c, x = samples[to] + samples[(at - 1 - i) * channels + c] * Math.cos(i / over * Math.PI / 2);
      samples[to] = Math.max(-32768, Math.min(32767, Math.round(x)));
    }
  }
}

// samples: Int16Array, channels side by side. cuts: seconds where a new scene begins. Changes samples; returns the most it lifted, in dB.
function level(samples, channels, rate, cuts = []) {
  const total = Math.floor(samples.length / channels), hop = Math.round(rate * STEP);
  if (!total) return 0;
  const edges = [0, ...cuts.map(c => Math.round(c * rate)).filter(c => c > 0 && c < total), total];
  bridge(samples, channels, rate, edges);
  const gain = new Float32Array(total);
  let most = 0;
  for (let e = 0; e + 1 < edges.length; e++) {
    const from = edges[e], to = edges[e + 1], n = Math.ceil((to - from) / hop), power = new Float64Array(n + 1), near = Math.round(AROUND / STEP);
    for (let k = 0; k < n; k++) {
      let sum = 0; const a = from + k * hop, b = Math.min(to, a + hop);
      for (let i = a * channels; i < b * channels; i++) sum += samples[i] * samples[i];
      power[k + 1] = power[k] + sum / ((b - a) * channels);
    }
    const lift = Array.from({ length: n }, (_, k) => { const a = Math.max(0, k - near), b = Math.min(n, k + near + 1); return liftFor(10 * Math.log10((power[b] - power[a]) / (b - a) / 32768 ** 2), edges.length > 2); });
    most = Math.max(most, ...lift);
    for (let i = from; i < to; i++) {
      const x = Math.min(n - 1, Math.max(0, (i - from) / hop - 0.5)), k = Math.floor(x), db = lift[k] + ((lift[k + 1] ?? lift[k]) - lift[k]) * (x - k);
      gain[i] = 10 ** (db / 20);
    }
  }
  // The top: where a peak would go over, the gain goes down just before it and comes back slowly after.
  const ahead = Math.round(rate * 0.005), down = 1 / ahead, back = 1 / Math.round(rate * 0.15), room = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    let peak = 0; for (let c = 0; c < channels; c++) peak = Math.max(peak, Math.abs(samples[i * channels + c]));
    room[i] = Math.min(1, TOP * 32767 / Math.max(1, peak * gain[i]));
  }
  for (let i = 1; i < total; i++) room[i] = Math.min(room[i], room[i - 1] + back);
  for (let i = total - 2; i >= 0; i--) room[i] = Math.min(room[i], room[i + 1] + down);
  // A cut in the sound clicks: a few thousandths of a second down to nothing and up again.
  const soft = Math.round(rate * 0.008), edge = i => { let f = 1; for (const c of edges.slice(1, -1)) f = Math.min(f, Math.abs(i + 0.5 - c) / soft); return f; };
  const fade = edges.slice(1, -1).flatMap(c => [[c - soft, c + soft]]);
  for (let i = 0; i < total; i++) {
    let g = gain[i] * room[i];
    if (fade.length && i >= fade[0][0]) { if (i >= fade[0][1]) fade.shift(); else g *= edge(i); }
    for (let c = 0; c < channels; c++) { const at = i * channels + c; samples[at] = Math.max(-32768, Math.min(32767, Math.round(samples[at] * g))); }
  }
  return most;
}

// Where the pieces of 16-bit sound lie in an AVI file.
function soundIn(buf) {
  const tag = p => buf.toString('latin1', p, p + 4), pieces = [];
  let kind = '', channels = 0, rate = 0, bits = 0;
  const walk = (p, end, depth) => {
    while (p + 8 <= end) {
      const id = tag(p), size = buf.readUInt32LE(p + 4), at = p + 8, to = Math.min(at + size, end);
      if (id === 'LIST' && depth < 4) walk(at + 4, to, depth + 1);
      else if (id === 'strh') kind = tag(at);
      else if (id === 'strf' && kind === 'auds') { channels = buf.readUInt16LE(at + 2); rate = buf.readUInt32LE(at + 4); bits = buf.readUInt16LE(at + 14); }
      else if (/^\d\dwb$/.test(id)) pieces.push([at, to]);
      p = at + size + (size & 1);
    }
  };
  if (buf.length > 12 && tag(0) === 'RIFF' && tag(8) === 'AVI ') walk(12, buf.length, 0);
  return channels && rate && bits === 16 && pieces.length ? { channels, rate, pieces } : null;
}
function levelFile(file, cuts) {
  const buf = fs.readFileSync(file), s = soundIn(buf);
  if (!s) return 0;
  const all = Buffer.concat(s.pieces.map(([a, b]) => buf.subarray(a, b))), samples = new Int16Array(all.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = all.readInt16LE(i * 2);
  const most = level(samples, s.channels, s.rate, cuts);
  for (let i = 0; i < samples.length; i++) all.writeInt16LE(samples[i], i * 2);
  const fd = fs.openSync(file, 'r+');
  try { let at = 0; for (const [a, b] of s.pieces) { fs.writeSync(fd, all, at, b - a, a); at += b - a; } } finally { fs.closeSync(fd); }
  return most;
}
module.exports = { level, levelFile, soundIn };
