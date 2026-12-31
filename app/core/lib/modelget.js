// Oakbloom Core - a model download that does not give up at the first trouble (2.218). The engine fetches the files and keeps what it has, but
// when Hugging Face is busy, the network blinks or the disk is full it only says "failed" (or that the model has no files), and the user, who had
// left a 36 GB download alone, found it stopped with no word of why. The reason stands in the engine's log and on the disk. No packages.
'use strict';
const fs = require('node:fs'), path = require('node:path');

// Why it failed: 'full', 'busy' (Hugging Face: too many questions from this network), 'net' or null. log: what the engine wrote meanwhile.
function reason({ log = '', error = '', free = null }) {
  if (free !== null && free < 200e6) return 'full';
  if (/No space left on device|not enough space on the disk/i.test(log)) return 'full';
  const last = [...log.matchAll(/GET failed \((-?\d+)\)|failed with status code: (-?\d+)/g)].pop(), code = last ? Number(last[1] || last[2]) : null;
  if (code === 429 || code >= 500) return 'busy';
  if (code === -1 || /Could not (resolve|establish)|SSL|timed? ?out|Connection/i.test(log) || /fetch failed|terminated|stopped reporting/i.test(error)) return 'net';
  return null;
}
const WAIT = { busy: [30, 60, 120, 240], net: [5, 15, 30, 60, 120] };                // seconds; from the start again after every try that got further
const WORDS = {
  busy: 'Hugging Face, where the models are, is busy. Oakbloom tries again by itself',
  net: 'The connection to Hugging Face broke. Oakbloom tries again by itself',
};
const FAILED = {
  busy: 'Hugging Face, where the models are, is still busy. What is downloaded is kept. Try again in a while.',
  net: 'There is no connection to Hugging Face, where the models are. What is downloaded is kept. Check the internet connection, then try again.',
};
const gb = b => `${(b / 1024 ** 3).toFixed(b < 10 * 1024 ** 3 ? 1 : 0)} GB`;
const sleep = (ms, signal) => new Promise((ok, no) => {
  const stop = () => { clearTimeout(t); no(new Error('Download cancelled.')); }, t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});

// once(onProgress): one try, throws when it fails. logFile: the engine's log. free(): bytes free where the models go, or null.
async function get({ once, signal, onProgress = () => {}, say = () => {}, logFile, free = () => null, log = () => {}, wait = WAIT }) {
  let most = 0, total = 0, tries = 0;
  for (;;) {
    let from = 0; try { from = fs.statSync(logFile).size; } catch { /* no log yet */ }
    const before = most;
    try { return await once(p => { most = Math.max(most, p.done || 0); total = Math.max(total, p.total || 0); onProgress(p); }); }
    catch (e) {
      if (signal.aborted) throw e;
      const why = reason({ log: since(logFile, from), error: String(e && e.message), free: free() });
      log(`[setup] the download stopped (${why || 'reason unknown'}): ${e.message}`);
      if (why === 'full') throw new Error(`The disk is full. ${total > most ? `${gb(total - most)} of the model ${total - most > 1.05 * 1024 ** 3 ? 'are' : 'is'} left to download. ` : ''}Make room on the disk, then try again: what is downloaded is kept.`);
      if (!why) throw e;
      if (most > before + 50e6) tries = 0;
      if (tries >= wait[why].length) throw new Error(FAILED[why]);
      const s = wait[why][tries++];
      say(`${WORDS[why]} in ${s >= 60 ? `${Math.round(s / 60)} minute${s >= 90 ? 's' : ''}` : `${s} seconds`}…`);
      await sleep(s * 1000, signal);
    }
  }
}
function since(file, from) {
  let fd; try { fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size, at = size < from ? 0 : Math.max(from, size - 256 * 1024), b = Buffer.alloc(size - at); return b.subarray(0, fs.readSync(fd, b, 0, b.length, at)).toString('utf8'); }
  catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
// What a stopped download left, in bytes: the engine keeps a list of its unfinished files. dir: the folder of the chat models.
function kept(dir, id) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'unfinished-downloads.json'), 'utf8')).downloads || [];
    return list.filter(d => String(d.model).toLowerCase() === String(id).toLowerCase()).flatMap(d => d.partials || []).reduce((n, p) => { try { return n + fs.statSync(p.path).size; } catch { return n; } }, 0);
  } catch { return 0; }
}
module.exports = { get, reason, kept };
