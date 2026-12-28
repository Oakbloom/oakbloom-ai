// Oakbloom Core - pictures, videos and sound files the model made, saved where the user finds them (2.162): in
// Pictures, Videos and Sound in the user's Oakbloom folder (lib/home.js). The chat keeps its own copy in data\images, so a file the user moves,
// changes or deletes does not disappear from the chat, and deleting a chat deletes the user's file only when the user asks for that (lib/chatfiles.js).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { renew } = require('./home');

const KIND = { mp4: 'Videos', avi: 'Videos', wav: 'Sound', mp3: 'Sound' };          // everything else is a picture
const kindOf = id => KIND[id.split('.').pop()] || 'Pictures';

// A file name out of what was asked for: its first clause, at most 60 characters, cut between words.
function nameFor(title, fallback) {
  let t = String(title || '').split(/[,.;:\n]/).map(s => s.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ _-]+|[ _-]+$/g, '')).find(Boolean) || fallback;
  if (t.length > 60) t = t.slice(0, 61).replace(/\s+\S*$/, '').slice(0, 60).trim();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) ? `${t} ${fallback}` : t;   // names Windows keeps for itself
}

// file: where Oakbloom remembers which file is which; source(id): the chat's own copy ({ path, ext }) or null while a video
// is not ready; folder(kind): the folder for Pictures, Videos or Sound.
function makeMade({ file, source, folder, log = () => {} }) {
  let list = {}; try { list = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* none yet */ }
  const write = () => { try { fs.writeFileSync(file + '.new', JSON.stringify(list)); fs.renameSync(file + '.new', file); } catch (e) { log(`[made] ${e.message}`); } };
  // The path a file gets: no file has that name, and none that is still being made is to get it.
  async function plan(id, title, ext) {
    const kind = kindOf(id), dir = await folder(kind);
    const name = nameFor(title, { Videos: 'Video', Sound: ext === 'mp3' ? 'Music' : 'Speech', Pictures: 'Picture' }[kind]), taken = new Set(Object.entries(list).filter(([k]) => k !== id).map(([, e]) => e.path));
    for (let n = 1; ; n++) { const p = path.join(dir, `${name}${n > 1 ? ` (${n})` : ''}.${ext}`); if (!taken.has(p) && !fs.existsSync(p)) return p; }
  }
  const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL); return to; };
  // One at a time, so that two files never choose the same name.
  let last = Promise.resolve();
  const inTurn = fn => { const p = last.then(fn); last = p.catch(() => {}); return p; };

  return {
    // The model made it: saved at once, or a video as soon as a window has turned it into MP4 (ready). Gives its path.
    keep: (id, title) => inTurn(async () => {
      const src = source(id), e = { path: await plan(id, title, id.split('.').pop()), title: String(title || '').slice(0, 200), at: Date.now() };
      if (src && src.ext === id.split('.').pop()) copy(src.path, e.path);
      list[id] = e; write();
      return e.path;
    }),
    ready: id => inTurn(async () => {
      const e = list[id], src = source(id);
      if (!e || !src || fs.existsSync(e.path)) return;
      copy(src.path, e.path);
    }).catch(e => log(`[made] ${e.message}`)),
    // Its path, for showing or opening it. A file that is not there (made before 2.162, moved or deleted) is saved anew.
    find: (id, title) => inTurn(async () => {
      const e = list[id];
      if (e && fs.existsSync(e.path)) return e.path;
      const src = source(id);
      if (!src) return null;
      const t = (e && e.title) || title, to = copy(src.path, await plan(id, t, src.ext));
      list[id] = { path: to, title: String(t || '').slice(0, 200), at: Date.now() }; write();
      return to;
    }),
    // Where it was saved, or null (2.184).
    pathOf: id => (list[id] ? list[id].path : null),
    // The Oakbloom folder was moved.
    moved: moves => inTurn(async () => { for (const e of Object.values(list)) e.path = renew(e.path, moves); write(); }),
    // Forgets files of chats that are gone (keep: ids still shown, without their ending). The user's files stay.
    tidy(keep, minAgeMs = 24 * 3600 * 1000) {
      const old = Object.keys(list).filter(id => !keep.has(id.split('.')[0]) && Date.now() - list[id].at > minAgeMs);
      if (old.length) { for (const id of old) delete list[id]; write(); }
    },
  };
}

module.exports = { makeMade, nameFor };
