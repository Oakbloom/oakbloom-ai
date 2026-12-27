// Oakbloom - turns a new video clip into MP4 (2.115).
// The video engine writes AVI (a JPEG picture per frame, plain sound), which no browser plays and few programs like. The
// browser can encode H.264 and AAC itself (WebCodecs), so no extra program such as FFmpeg is needed: this file takes the AVI
// apart, has the browser encode it, and writes the MP4 around the result. It works while the window is minimized too.
'use strict';

const clipToMp4 = (() => {
// ---------- reading the AVI ----------
function readAvi(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf), tag = p => String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
  if (u.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'AVI ') throw new Error('not an AVI file');
  const avi = { fps: 24, width: 0, height: 0, frames: [], sound: null }, pcm = [];
  let kind = '', depth = 0;
  const walk = (p, end) => {
    while (p + 8 <= end) {
      const id = tag(p), size = v.getUint32(p + 4, true), at = p + 8, to = Math.min(at + size, end);
      if (id === 'LIST' && depth < 4) { depth++; walk(at + 4, to); depth--; }
      else if (id === 'avih') { avi.width = v.getUint32(at + 32, true); avi.height = v.getUint32(at + 36, true); }
      else if (id === 'strh') { kind = tag(at); if (kind === 'vids') avi.fps = v.getUint32(at + 24, true) / (v.getUint32(at + 20, true) || 1); }
      else if (id === 'strf' && kind === 'auds') avi.sound = { channels: v.getUint16(at + 2, true), rate: v.getUint32(at + 4, true), bits: v.getUint16(at + 14, true) };
      else if (/^\d\dd[cb]$/.test(id)) { if (size) avi.frames.push(u.subarray(at, to)); }
      else if (/^\d\dwb$/.test(id)) pcm.push(u.subarray(at, to));
      p = at + size + (size & 1);
    }
  };
  walk(12, u.length);
  if (!avi.frames.length || !avi.width || !avi.height) throw new Error('there are no pictures in the file');
  if (avi.sound && avi.sound.bits === 16 && avi.sound.channels && pcm.length) {
    const all = new Uint8Array(pcm.reduce((n, b) => n + b.length, 0));
    let at = 0; for (const b of pcm) { all.set(b, at); at += b.length; }
    avi.sound.pcm = new Int16Array(all.buffer, 0, all.length >> 1);
  } else avi.sound = null;
  return avi;
}

// ---------- encoding ----------
const bytesOf = c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); return b; };
const plain = d => (d ? new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0)) : null);
async function firstThatWorks(Encoder, configs) {
  for (const c of configs) { try { if ((await Encoder.isConfigSupported(c)).supported) return c; } catch { /* the next one */ } }
  return null;
}
async function encodeVideo(avi, onProgress) {
  const { width, height, fps } = avi, base = { width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.5) };
  // H.264 plays everywhere; VP9 is for browsers that cannot write H.264.
  const cfg = await firstThatWorks(VideoEncoder, [...['avc1.640028', 'avc1.4d0028', 'avc1.42e028'].map(codec => ({ ...base, codec, avc: { format: 'avc' } })), { ...base, codec: 'vp09.00.40.08' }]);
  if (!cfg) throw new Error('this window cannot encode video');
  const out = { codec: cfg.codec, width, height, samples: [], description: null };
  let failed = null;
  const enc = new VideoEncoder({ error: e => { failed = e; }, output: (c, meta) => {
    if (meta && meta.decoderConfig && meta.decoderConfig.description) out.description = plain(meta.decoderConfig.description);
    out.samples.push({ data: bytesOf(c), key: c.type === 'key' });
  } });
  enc.configure(cfg);
  for (let i = 0; i < avi.frames.length && !failed; i++) {
    const pic = await createImageBitmap(new Blob([avi.frames[i]], { type: 'image/jpeg' }));
    const frame = new VideoFrame(pic, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
    enc.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 });
    frame.close(); pic.close();
    while (enc.encodeQueueSize > 8 && !failed) await new Promise(r => setTimeout(r, 4));
    if (onProgress && i % 12 === 0) onProgress(i, avi.frames.length);
  }
  if (!failed) await enc.flush();
  if (failed) throw failed;
  enc.close();
  if (out.samples.length !== avi.frames.length) throw new Error('some pictures got lost');
  return out;
}
async function encodeSound(s) {
  if (!s || typeof AudioEncoder === 'undefined') return null;
  const base = { sampleRate: s.rate, numberOfChannels: s.channels, bitrate: 160000 };
  const cfg = await firstThatWorks(AudioEncoder, [{ ...base, codec: 'mp4a.40.2' }, { ...base, codec: 'opus' }]);
  if (!cfg) return null;
  const out = { codec: cfg.codec, rate: s.rate, channels: s.channels, samples: [], description: null };
  let failed = null;
  const enc = new AudioEncoder({ error: e => { failed = e; }, output: (c, meta) => {
    if (meta && meta.decoderConfig && meta.decoderConfig.description) out.description = plain(meta.decoderConfig.description);
    out.samples.push({ data: bytesOf(c), us: c.duration || 0 });
  } });
  enc.configure(cfg);
  const total = Math.floor(s.pcm.length / s.channels), step = Math.round(s.rate / 10);
  for (let i = 0; i < total && !failed; i += step) {
    const n = Math.min(step, total - i);
    const d = new AudioData({ format: 's16', sampleRate: s.rate, numberOfChannels: s.channels, numberOfFrames: n, timestamp: Math.round(i * 1e6 / s.rate), data: s.pcm.slice(i * s.channels, (i + n) * s.channels) });
    enc.encode(d); d.close();
  }
  if (!failed) await enc.flush();
  if (failed) throw failed;
  enc.close();
  return out.samples.length ? out : null;
}

// ---------- writing the MP4 ----------
const u8 = (...n) => Uint8Array.from(n), u16 = n => u8(n >> 8 & 255, n & 255), u32 = n => u8(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255);
const text = s => new TextEncoder().encode(s);
function join(...list) {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let at = 0; for (const b of list) { out.set(b, at); at += b.length; }
  return out;
}
const box = (type, ...inside) => { const body = join(...inside); return join(u32(body.length + 8), text(type), body); };
const full = (type, version, flags, ...inside) => box(type, u32(version << 24 | flags), ...inside);
const MATRIX = join(...[0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));
const zeros = n => new Uint8Array(n);

function videoEntry(t) {
  const h264 = /^avc1/.test(t.codec);
  if (h264 && !t.description) throw new Error('the encoder did not describe its video');
  // VP9: profile 0, level 4, 8 bits, 4:2:0, ordinary (BT.709) colours.
  const config = h264 ? box('avcC', t.description) : full('vpcC', 1, 0, u8(0, 40, 8 << 4 | 1 << 1, 1, 1, 1), u16(0));
  return box(h264 ? 'avc1' : 'vp09', zeros(6), u16(1), zeros(16), u16(t.width), u16(t.height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), u16(0xffff), config);
}
function soundEntry(t) {
  const aac = /^mp4a/.test(t.codec), rate = aac ? t.rate : 48000;
  let config;
  if (aac) {
    if (!t.description) throw new Error('the encoder did not describe its sound');
    const d = (tag, ...inside) => { const b = join(...inside); return join(u8(tag, 0x80, 0x80, 0x80, b.length), b); };
    config = full('esds', 0, 0, d(3, u16(1), u8(0), d(4, u8(0x40, 0x15, 0, 0, 0), u32(160000), u32(160000), d(5, t.description)), d(6, u8(2))));
  } else config = box('dOps', u8(0, t.channels), u16(312), u32(t.rate), u16(0), u8(0));
  return box(aac ? 'mp4a' : 'Opus', zeros(6), u16(1), zeros(8), u16(t.channels), u16(16), zeros(4), u32(rate * 65536 % 4294967296), config);
}
function soundTrack(s) {
  const aac = /^mp4a/.test(s.codec), rate = aac ? s.rate : 48000;
  return { scale: rate, entry: soundEntry(s), samples: s.samples.map(x => ({ data: x.data, dur: aac ? 1024 : Math.round(x.us * rate / 1e6) || 960 })) };
}
// tracks: [{ video, scale, entry, samples: [{ data, dur, key }] }]. The pieces of picture and sound lie by turns, half a
// second of each, and the index comes first, so a player can start at once.
function writeMp4(tracks, comment) {
  const pieces = [];
  for (const t of tracks) {
    let time = 0, piece = null; t.chunks = [];
    for (const s of t.samples) {
      const half = Math.floor(time / t.scale * 2);
      if (!piece || piece.half !== half) { piece = { half, order: t.video ? 0 : 1, samples: [] }; t.chunks.push(piece); pieces.push(piece); }
      piece.samples.push(s); time += s.dur;
    }
    t.total = time;
  }
  pieces.sort((a, b) => a.half - b.half || a.order - b.order);
  const runs = (list, same) => { const out = []; for (const x of list) { const l = out.at(-1); if (l && same(l.x, x)) l.n++; else out.push({ x, n: 1 }); } return out; };
  const ms = Math.max(...tracks.map(t => Math.ceil(t.total * 1000 / t.scale)));
  const moov = () => box('moov',
    full('mvhd', 0, 0, zeros(8), u32(1000), u32(ms), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(tracks.length + 1)),
    ...tracks.map((t, i) => {
      const dur = runs(t.samples, (a, b) => a.dur === b.dur), perChunk = t.chunks.map((c, k) => ({ k, n: c.samples.length })).filter((c, k, all) => !k || all[k - 1].n !== c.n);
      const keys = t.samples.map((s, k) => (s.key ? k + 1 : 0)).filter(Boolean);
      return box('trak',
        full('tkhd', 0, 3, zeros(8), u32(i + 1), u32(0), u32(Math.ceil(t.total * 1000 / t.scale)), zeros(12), u16(t.video ? 0 : 0x100), u16(0), MATRIX, u32((t.width || 0) * 65536), u32((t.height || 0) * 65536)),
        box('mdia', full('mdhd', 0, 0, zeros(8), u32(t.scale), u32(t.total), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), text(t.video ? 'vide' : 'soun'), zeros(12), text(t.video ? 'Video' : 'Sound'), u8(0)),
          box('minf', t.video ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            box('stbl', full('stsd', 0, 0, u32(1), t.entry),
              full('stts', 0, 0, u32(dur.length), ...dur.map(r => join(u32(r.n), u32(r.x.dur)))),
              ...(t.video ? [full('stss', 0, 0, u32(keys.length), ...keys.map(u32))] : []),
              full('stsc', 0, 0, u32(perChunk.length), ...perChunk.map(c => join(u32(c.k + 1), u32(c.n), u32(1)))),
              full('stsz', 0, 0, u32(0), u32(t.samples.length), ...t.samples.map(s => u32(s.data.length))),
              full('stco', 0, 0, u32(t.chunks.length), ...t.chunks.map(c => u32(c.at || 0)))))));
    }),
    box('udta', full('meta', 0, 0, full('hdlr', 0, 0, u32(0), text('mdirappl'), zeros(9)),
      box('ilst', join(...[text(comment)].map(c => { const data = box('data', u32(1), u32(0), c); return join(u32(data.length + 8), u8(0xa9), text('cmt'), data); }))))));
  const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso2mp41'));
  let at = ftyp.length + moov().length + 8;                    // the index is as long with the real places as without
  for (const p of pieces) { p.at = at; for (const s of p.samples) at += s.data.length; }
  const body = pieces.flatMap(p => p.samples.map(s => s.data)), size = body.reduce((n, b) => n + b.length, 0);
  return new Blob([ftyp, moov(), u32(size + 8), text('mdat'), ...body], { type: 'video/mp4' });
}

// ---------- a voice over a clip (2.120) ----------
// Reads an MP4 that this file wrote: its pictures as they are (nothing is encoded again).
function readMp4(u) {
  const v = new DataView(u.buffer, u.byteOffset, u.length), name = i => String.fromCharCode(...u.subarray(i, i + 4));
  const boxes = (from, end) => { const out = []; for (let i = from; i + 8 <= end;) { const size = v.getUint32(i); if (size < 8) break; out.push({ type: name(i + 4), from: i + 8, end: Math.min(end, i + size) }); i += size; } return out; };
  const find = (b, ...way) => way.reduce((x, type) => x && boxes(x.from, x.end).find(y => y.type === type), b);
  const moov = find({ from: 0, end: u.length }, 'moov'), traks = moov ? boxes(moov.from, moov.end).filter(b => b.type === 'trak') : [];
  const kind = t => { const h = find(t, 'mdia', 'hdlr'); return h && name(h.from + 8); };
  const t = traks.find(x => kind(x) === 'vide'), tb = t && find(t, 'mdia', 'minf', 'stbl');
  const [stsd, stts, stss, stsc, stsz, stco] = ['stsd', 'stts', 'stss', 'stsc', 'stsz', 'stco'].map(x => tb && find(tb, x)), mdhd = t && find(t, 'mdia', 'mdhd'), tkhd = t && find(t, 'tkhd');
  if (!stsd || !stts || !stsc || !stsz || !stco || !mdhd || !tkhd) throw new Error('the video could not be read');
  const n = b => v.getUint32(b.from + 4), at = (b, i) => v.getUint32(b.from + 8 + i * 4);
  const durs = []; for (let i = 0; i < n(stts); i++) for (let k = 0; k < at(stts, i * 2); k++) durs.push(at(stts, i * 2 + 1));
  const keys = new Set(stss ? Array.from({ length: n(stss) }, (_, i) => at(stss, i) - 1) : []);
  const same = v.getUint32(stsz.from + 4), count = v.getUint32(stsz.from + 8), samples = [];
  for (let c = 0, run = 0; c < n(stco) && samples.length < count; c++) {
    while (run + 1 < n(stsc) && at(stsc, (run + 1) * 3) <= c + 1) run++;
    let p = at(stco, c);
    for (let k = 0; k < at(stsc, run * 3 + 1) && samples.length < count; k++) {
      const i = samples.length, size = same || v.getUint32(stsz.from + 12 + i * 4);
      if (p + size > u.length) throw new Error('the video ends too early');
      samples.push({ data: u.subarray(p, p + size), dur: durs[i], key: !stss || keys.has(i) }); p += size;
    }
  }
  return { hasSound: traks.some(x => kind(x) === 'soun'), track: { video: true, scale: v.getUint32(mdhd.from + 12), width: v.getUint32(tkhd.from + 76) >>> 16, height: v.getUint32(tkhd.from + 80) >>> 16, entry: u.slice(stsd.from + 8, stsd.end), samples } };
}
// A video and a WAV in, one MP4 out. The clip's own sound goes on more quietly under the voice; when the voice is longer than
// the clip, the last picture stays until it is done.
async function dubToMp4(buf) {
  const u = new Uint8Array(buf), size = new DataView(buf).getUint32(0), clip = u.slice(4, 4 + size), rate = 48000;
  const { track, hasSound } = readMp4(clip);
  const clipSeconds = track.samples.reduce((n, s) => n + s.dur, 0) / track.scale, decode = b => new OfflineAudioContext(1, 1, rate).decodeAudioData(b);
  const voice = await decode(u.slice(4 + size).buffer), lead = Math.min(0.3, Math.max(0, clipSeconds - voice.duration)), seconds = Math.max(clipSeconds, voice.duration + lead);
  const mix = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  const play = (sound, at, loud) => { const s = mix.createBufferSource(), g = mix.createGain(); s.buffer = sound; g.gain.value = loud; s.connect(g); g.connect(mix.destination); s.start(at); };
  if (hasSound) { try { play(await decode(clip.slice().buffer), 0, 0.3); } catch (e) { console.warn('voice-over: the clip\'s own sound is left out:', e); } }
  play(voice, lead, 1);
  const out = await mix.startRendering(), l = out.getChannelData(0), r = out.getChannelData(1), pcm = new Int16Array(l.length * 2);
  const s16 = x => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < l.length; i++) { pcm[i * 2] = s16(l[i]); pcm[i * 2 + 1] = s16(r[i]); }
  const s = await encodeSound({ rate, channels: 2, pcm });
  if (!s) throw new Error('this window cannot encode sound');
  const last = track.samples.at(-1); last.dur += Math.max(0, Math.round((seconds - clipSeconds) * track.scale));
  return writeMp4([track, soundTrack(s)], 'Made with AI in Oakbloom');
}

// The whole job: an AVI (ArrayBuffer) in, an MP4 (Blob) out. onProgress(done, total) counts pictures.
async function clipToMp4(buf, onProgress) {
  if (typeof VideoEncoder === 'undefined') throw new Error('this window cannot encode video');
  const avi = readAvi(buf), v = await encodeVideo(avi, onProgress), s = await encodeSound(avi.sound);
  const scale = 90000, dur = Math.round(scale / avi.fps);
  const tracks = [{ video: true, scale, width: v.width, height: v.height, entry: videoEntry(v), samples: v.samples.map(x => ({ ...x, dur })) }];
  if (s) tracks.push(soundTrack(s));
  return writeMp4(tracks, 'Made with AI in Oakbloom');
}
return Object.assign(clipToMp4, { dub: dubToMp4 });
})();
