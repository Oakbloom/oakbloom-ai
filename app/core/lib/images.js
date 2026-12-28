// Oakbloom Core - images attached to messages, stored as files in data\images.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PER_MESSAGE = 4;

// Check the first bytes so a file is really the image type it claims to be.
function sniff(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 6 && buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}

function makeImages(dataDir) {
  const dir = path.join(dataDir, 'images');
  fs.mkdirSync(dir, { recursive: true });
  // 2.115: video clips live here too, as <id>.mp4. The video engine writes AVI, which no browser plays, so until a window
  // has turned it into MP4 (ui/clip.js) the clip lies here as <id>.avi, under the same id.
  const file = id => {
    if (!/^[0-9a-f-]{36}\.(png|jpg|webp|gif|mp4|wav|mp3)$/.test(id)) return null;
    return path.join(dir, id);
  };

  // 2.120: a video that gets a voice over it waits as <id>.dub (the MP4's length in 4 bytes, the MP4, the speech as WAV) until
  // a window has put the two together, like the AVI.
  const waiting = f => [f.replace(/mp4$/, 'avi'), f.replace(/mp4$/, 'dub')];

  return {
    MAX_PER_MESSAGE,
    saveSound(sound) {                                 // speech is a WAV; music is an MP3, which begins with its ID3 tag
      const mp3 = sound.toString('latin1', 0, 3) === 'ID3', id = `${crypto.randomUUID()}.${mp3 ? 'mp3' : 'wav'}`;
      fs.writeFileSync(file(id), sound);
      return { id, type: mp3 ? 'audio/mpeg' : 'audio/wav' };
    },
    // The video "from" with a voice over it, as a new clip: the first one stays as it is.
    async saveDub(from, wav, waitMs = 60000) {
      const src = file(from);
      for (const end = Date.now() + waitMs; src && !fs.existsSync(src) && waiting(src).some(p => fs.existsSync(p)) && Date.now() < end;) await new Promise(r => setTimeout(r, 300));   // a window is making the MP4
      if (!src || !fs.existsSync(src)) throw new Error('the video is not ready, or no longer there');
      const mp4 = fs.readFileSync(src), n = Buffer.alloc(4), id = `${crypto.randomUUID()}.mp4`;
      n.writeUInt32BE(mp4.length);
      fs.writeFileSync(file(id).replace(/mp4$/, 'dub'), Buffer.concat([n, mp4, wav]));
      return { id, type: 'video/mp4' };
    },
    // data URLs from the window -> saved files; returns [{ id, type }] or throws a readable error
    saveAll(list) {
      if (!Array.isArray(list) || !list.length) return [];
      if (list.length > MAX_PER_MESSAGE) throw new Error(`At most ${MAX_PER_MESSAGE} images per message.`);
      const decoded = list.map(u => {
        const m = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(u || ''));
        if (!m) throw new Error('One of the images could not be read.');
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > MAX_BYTES) throw new Error('One of the images is larger than 8 MB.');
        const type = sniff(buf);
        if (!type) throw new Error('Only PNG, JPEG, WebP and GIF images are supported.');
        return { buf, type };
      });
      return decoded.map(({ buf, type }) => {
        const id = `${crypto.randomUUID()}.${TYPES[type]}`;
        fs.writeFileSync(path.join(dir, id), buf);
        return { id, type };
      });
    },
    // Moves a finished clip in; returns { id, type }.
    saveClip(from) {
      const id = `${crypto.randomUUID()}.mp4`, to = file(id).replace(/mp4$/, 'avi');
      try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); }   // another disk
      return { id, type: 'video/mp4' };
    },
    // The MP4 a window made of a clip takes the place of what it was made from. Returns false when there is no such clip waiting.
    putClip(id, buf) {
      const f = file(id), avi = f && /mp4$/.test(f) ? waiting(f).find(p => fs.existsSync(p)) : null;
      if (!avi) return false;
      if (buf.length < 100 || buf.toString('latin1', 4, 8) !== 'ftyp') throw new Error('That is not an MP4 file.');
      fs.writeFileSync(f + '.new', buf); fs.renameSync(f + '.new', f);
      fs.rmSync(avi, { force: true });
      return true;
    },
    // for the model: a data URL, or null if the file is gone
    dataUrl(img) {
      const f = file(img.id);
      if (!f || !fs.existsSync(f)) return null;
      return `data:${img.type};base64,${fs.readFileSync(f).toString('base64')}`;
    },
    // 2.162: the file itself, { path, ext }: a video that no window has turned into MP4 yet is an AVI; null when there is none.
    source(id) {
      const f = file(id), p = f && [f, f.replace(/mp4$/, 'avi')].find(x => fs.existsSync(x));
      return p ? { path: p, ext: p.split('.').pop() } : null;
    },
    // for the window
    read(id) {
      const f = file(id);
      if (f && /mp4$/.test(f)) {
        for (const [p, type] of [[f, 'video/mp4'], [f.replace(/mp4$/, 'avi'), 'video/x-msvideo'], [f.replace(/mp4$/, 'dub'), 'application/x-oakbloom-dub']]) if (fs.existsSync(p)) return { type, buf: fs.readFileSync(p) };
        return null;
      }
      if (!f || !fs.existsSync(f)) return null;
      const ext = id.split('.').pop();
      if (ext === 'mp3') return { type: 'audio/mpeg', buf: fs.readFileSync(f) };
      if (ext === 'wav') return { type: 'audio/wav', buf: fs.readFileSync(f) };
      const type = Object.keys(TYPES).find(t => TYPES[t] === ext);
      return { type, buf: fs.readFileSync(f) };
    },
    remove(list) {
      for (const img of list || []) { const f = file(img.id); if (f) fs.rmSync(f, { force: true }); if (f && /mp4$/.test(f)) for (const p of waiting(f)) fs.rmSync(p, { force: true }); }
    },
    // Files no chat shows any more (keep: the ids that are shown, without their ending). A day old at least: a new one may
    // belong to an answer that is still being written. Only files Oakbloom named itself.
    sweep(keep, minAgeMs = 24 * 3600 * 1000) {
      let removed = 0, bytes = 0;
      for (const n of fs.readdirSync(dir)) {
        const m = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(png|jpg|webp|gif|mp4|wav|mp3|avi|dub|mp4\.new)$/.exec(n);
        if (!m || keep.has(m[1])) continue;
        try { const f = path.join(dir, n), st = fs.statSync(f); if (Date.now() - st.mtimeMs < minAgeMs) continue; fs.rmSync(f); removed++; bytes += st.size; } catch { /* in use */ }
      }
      return { removed, bytes };
    },
  };
}

module.exports = { makeImages, sniff };
