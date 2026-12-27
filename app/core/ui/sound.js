// Oakbloom - opens an attached recording a few minutes at a time (2.113).
// The browser can only decode a whole file at once, and then takes up to 5 GB for an hour of sound, on a computer where the
// chat model already fills the memory. MP3, M4A (AAC) and WAV files are therefore cut into short files that it decodes one by
// one. Other formats are decoded whole, so they must be shorter.
'use strict';

const SOUND_RATE = 16000;            // what the listener wants
const PART_SECONDS = 180, WHOLE_SECONDS = 30 * 60;
const LEAD_FRAMES = 10;              // a part starts a little early, because the first frames after a cut come out broken

// ---------- cutting: each returns { duration, parts: [{ bytes: () => Uint8Array, skip }] }, or null ----------
function groupFrames(frames, frameSeconds, join) {
  const each = Math.round(PART_SECONDS / frameSeconds), parts = [];
  for (let i = 0; i < frames.length; i += each) {
    const from = Math.max(0, i - LEAD_FRAMES);
    parts.push({ skip: (i - from) * frameSeconds, bytes: () => join(frames.slice(from, i + each)) });
  }
  return frames.length ? { duration: frames.length * frameSeconds, parts } : null;
}
function joinBytes(list) {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0; for (const b of list) { out.set(b, at); at += b.length; }
  return out;
}

function cutMp3(u) {
  const RATES = [44100, 48000, 32000], V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  const frameAt = i => {
    if (u[i] !== 0xff || (u[i + 1] & 0xe6) !== 0xe2) return null;                       // sync, layer III
    const version = (u[i + 1] >> 3) & 3, bits = u[i + 2] >> 4, r = (u[i + 2] >> 2) & 3;
    if (version === 1 || !bits || bits === 15 || r === 3) return null;
    const rate = RATES[r] / (version === 3 ? 1 : version === 2 ? 2 : 4), kbps = (version === 3 ? V1 : V2)[bits];
    return { size: Math.floor((version === 3 ? 144 : 72) * kbps * 1000 / rate) + ((u[i + 2] >> 1) & 1), seconds: (version === 3 ? 1152 : 576) / rate };
  };
  let i = u[0] === 0x49 && u[1] === 0x44 && u[2] === 0x33 ? 10 + ((u[6] << 21) | (u[7] << 14) | (u[8] << 7) | u[9]) : 0;   // after the ID3 tag
  const frames = []; let seconds = 0;
  while (i + 4 < u.length) {
    const f = frameAt(i);
    if (!f || (i + f.size + 4 < u.length && !frameAt(i + f.size) && !frames.length)) { if (!frames.length && i > 2_000_000) return null; i++; continue; }
    if (seconds && f.seconds !== seconds) return null;
    seconds = f.seconds; frames.push([i, f.size]); i += f.size;
  }
  return groupFrames(frames, seconds, list => joinBytes(list.map(([at, size]) => u.subarray(at, at + size))));
}

function cutWav(u) {
  const v = new DataView(u.buffer, u.byteOffset, u.length), name = i => String.fromCharCode(...u.subarray(i, i + 4));
  if (name(0) !== 'RIFF' || name(8) !== 'WAVE') return null;
  let fmt = null;
  for (let i = 12; i + 8 <= u.length;) {
    const size = v.getUint32(i + 4, true);
    if (name(i) === 'fmt ') fmt = u.subarray(i, i + 8 + size);
    if (name(i) === 'data' && fmt) {
      const second = v.getUint32(fmt.byteOffset - u.byteOffset + 16, true), block = v.getUint16(fmt.byteOffset - u.byteOffset + 20, true);
      if (!second || !block) return null;
      const from = i + 8, end = Math.min(u.length, from + size), step = Math.floor(second * PART_SECONDS / block) * block, parts = [];
      for (let at = from; at < end; at += step) {
        parts.push({ skip: 0, bytes: () => {
          const data = u.subarray(at, Math.min(end, at + step)), head = new Uint8Array(12 + fmt.length + 8), h = new DataView(head.buffer);
          head.set(u.subarray(0, 12)); head.set(fmt, 12); head.set([0x64, 0x61, 0x74, 0x61], 12 + fmt.length);
          h.setUint32(4, head.length - 8 + data.length, true); h.setUint32(16 + fmt.length, data.length, true);
          return joinBytes([head, data]);
        } });
      }
      return { duration: (end - from) / second, parts };
    }
    i += 8 + size + (size & 1);
  }
  return null;
}

// M4A: the sound's frames are found through the tables of the file and written as an .aac stream (ADTS), which can start anywhere.
function cutM4a(u) {
  const v = new DataView(u.buffer, u.byteOffset, u.length), name = i => String.fromCharCode(...u.subarray(i, i + 4));
  const boxes = (from, end) => { const out = []; for (let i = from; i + 8 <= end;) { let size = v.getUint32(i), head = 8; if (size === 1) { size = Number(v.getBigUint64(i + 8)); head = 16; } else if (!size) size = end - i; if (size < head) break; out.push({ type: name(i + 4), from: i + head, end: Math.min(end, i + size) }); i += size; } return out; };
  const find = (box, ...way) => way.reduce((b, type) => b && boxes(b.from, b.end).find(x => x.type === type), box);
  if (name(4) !== 'ftyp') return null;
  const moov = find({ from: 0, end: u.length }, 'moov');
  const track = moov && boxes(moov.from, moov.end).filter(b => b.type === 'trak').find(t => { const h = find(t, 'mdia', 'hdlr'); return h && name(h.from + 8) === 'soun'; });
  const table = track && find(track, 'mdia', 'minf', 'stbl');
  const [stsd, stsz, stsc] = ['stsd', 'stsz', 'stsc'].map(t => find(table, t)), stco = find(table, 'stco'), co64 = find(table, 'co64');
  if (!stsd || !stsz || !stsc || !(stco || co64) || name(stsd.from + 12) !== 'mp4a') return null;
  // The decoder's settings: tag 5 inside the esds box.
  const entry = { from: stsd.from + 8 + 36, end: stsd.end }, esds = find(entry, 'esds');
  if (!esds) return null;
  let p = esds.from + 4, config = null;
  while (p < esds.end) {
    const tag = u[p++]; let size = 0; while (u[p] & 0x80) size = (size << 7) | (u[p++] & 0x7f); size = (size << 7) | u[p++];
    if (tag === 3) { const flags = u[p + 2]; p += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + u[p + 3] : 0) + (flags & 0x20 ? 2 : 0); }
    else if (tag === 4) { if (u[p] !== 0x40) return null; p += 13; }                 // 0x40: AAC
    else if (tag === 5) { config = u.subarray(p, p + size); break; } else p += size;
  }
  if (!config || config.length < 2) return null;
  const kind = config[0] >> 3, rateIndex = ((config[0] & 7) << 1) | (config[1] >> 7), channels = (config[1] >> 3) & 15;
  const rate = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][rateIndex];
  if (![2, 5, 29].includes(kind) || !rate || !channels || channels > 7) return null;   // AAC-LC, also with the HE extensions

  const count = v.getUint32(stsz.from + 8), same = v.getUint32(stsz.from + 4), chunks = v.getUint32((stco || co64).from + 4);
  const runs = Array.from({ length: v.getUint32(stsc.from + 4) }, (_, k) => ({ first: v.getUint32(stsc.from + 8 + k * 12), each: v.getUint32(stsc.from + 12 + k * 12) }));
  const frames = [];
  for (let c = 0, run = 0; c < chunks && frames.length < count; c++) {
    while (run + 1 < runs.length && runs[run + 1].first <= c + 1) run++;
    let at = stco ? v.getUint32(stco.from + 8 + c * 4) : Number(v.getBigUint64(co64.from + 8 + c * 8));
    for (let k = 0; k < runs[run].each && frames.length < count; k++) {
      const size = same || v.getUint32(stsz.from + 12 + frames.length * 4);
      if (at + size > u.length) return null;
      frames.push([at, size]); at += size;
    }
  }
  return groupFrames(frames, 1024 / rate, list => joinBytes(list.flatMap(([at, size]) => {
    const n = size + 7;
    return [new Uint8Array([0xff, 0xf1, (1 << 6) | (rateIndex << 2) | (channels >> 2), ((channels & 3) << 6) | (n >> 11), (n >> 3) & 0xff, ((n & 7) << 5) | 0x1f, 0xfc]), u.subarray(at, at + size)];
  })));
}
const cutSound = u => cutWav(u) || cutM4a(u) || cutMp3(u);

// ---------- decoding ----------
async function decodeMono(bytes, skip = 0) {
  const sound = await new OfflineAudioContext(1, 1, SOUND_RATE).decodeAudioData(bytes);
  const from = Math.min(sound.length, Math.round(skip * SOUND_RATE)), pcm = new Float32Array(sound.length - from);
  for (let c = 0; c < sound.numberOfChannels; c++) { const data = sound.getChannelData(c); for (let i = 0; i < pcm.length; i++) pcm[i] += data[from + i] / sound.numberOfChannels; }
  return pcm;
}
// The length the browser reads from the file's start, or 0 when it does not know.
const soundSeconds = file => new Promise(done => {
  const a = new Audio(), url = URL.createObjectURL(file), end = s => { URL.revokeObjectURL(url); done(Number.isFinite(s) ? s : 0); };
  a.preload = 'metadata'; a.onloadedmetadata = () => end(a.duration); a.onerror = () => end(0); setTimeout(() => end(0), 5000); a.src = url;
});
// { duration, parts: [() => Promise<Float32Array>] }: 16 kHz, one channel, in order.
async function openSound(file) {
  const u = new Uint8Array(await file.arrayBuffer());
  let cut = null; try { cut = cutSound(u); } catch { /* an unusual file: whole, below */ }
  if (cut) {
    try { await decodeMono(cut.parts[0].bytes().buffer); return { duration: cut.duration, parts: cut.parts.map(p => () => decodeMono(p.bytes().buffer, p.skip)) }; }
    catch { /* the same */ }
  }
  if (Math.max(await soundSeconds(file), cut ? cut.duration : 0) > WHOLE_SECONDS) throw new Error(`${file.name} is too long for its format (max ${WHOLE_SECONDS / 60} minutes). Save it as MP3, M4A or WAV and try again.`);
  let pcm; try { pcm = await decodeMono(u.buffer); } catch { throw new Error(`${file.name} could not be played here. Save it as MP3, M4A or WAV and try again.`); }
  return { duration: pcm.length / SOUND_RATE, parts: [async () => pcm] };
}
if (typeof module !== 'undefined') module.exports = { cutSound, cutMp3, cutM4a, cutWav };
