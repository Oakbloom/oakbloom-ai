// Oakbloom Core - large downloads that pick up where they stopped, checked against a SHA-256 (2.34; a file of its own since 2.120).
// Used for the picture, video, voice and listening files, the guess-ahead files, and (openDownload) the tools.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

// Opens a download. Node's own https and not fetch (2.34.2): on the test PC fetch read these files at 3 MB/s and https at 65.
// Follows redirects, but never from https to http.
function openDownload(url, signal, headers = {}, hops = 0) {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    const q = (u.protocol === 'http:' ? http : https).get(u, { headers: { 'User-Agent': 'Oakbloom', ...headers }, signal }, r => {
      if (r.statusCode < 300 || r.statusCode >= 400 || !r.headers.location) return ok(r);
      r.resume();
      let next; try { next = new URL(r.headers.location, u); } catch { return fail(new Error('the server sent a broken address')); }
      if (hops >= 5 || (u.protocol === 'https:' && next.protocol !== 'https:')) return fail(new Error('the server sent the download elsewhere'));
      openDownload(next, signal, headers, hops + 1).then(ok, fail);
    });
    q.on('error', fail);
  });
}

// The file is written to <to>.part, checked, then renamed.
async function fetchFile({ url, bytes, sha256 }, to, signal, onBytes = () => {}, log = () => {}) {
  const part = to + '.part';
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let damaged = 0;
  for (let attempt = 1; ; attempt++) {
    let whole = false;   // the server sent everything it said it would
    let have = 0; try { have = fs.statSync(part).size; } catch {}
    if (have > bytes) { fs.rmSync(part, { force: true }); have = 0; }
    const hash = crypto.createHash('sha256');
    if (have) for await (const c of fs.createReadStream(part)) { hash.update(c); if (signal && signal.aborted) throw new Error('Download cancelled.'); }
    try {
      if (have < bytes) {
        // Gives up on a connection that sends nothing for a minute, and picks up where it stopped.
        const ctl = new AbortController(); let timer;
        const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(new Error('the download stopped')), 60000); };
        const stop = () => ctl.abort(new Error('Download cancelled.'));
        if (signal) { if (signal.aborted) stop(); signal.addEventListener('abort', stop, { once: true }); }
        alive();
        let fd = null;
        try {
          const r = await openDownload(url, ctl.signal, have ? { Range: `bytes=${have}-` } : {});
          if (r.statusCode !== 200 && r.statusCode !== 206) {
            r.resume();
            const gone = r.statusCode >= 400 && r.statusCode < 500 && ![408, 416, 429].includes(r.statusCode);   // asking again does not help
            throw Object.assign(new Error(`the server answered HTTP ${r.statusCode}`), { gone });
          }
          if (have && r.statusCode !== 206) { r.destroy(); fs.rmSync(part, { force: true }); throw new Error('starting over'); }
          fd = fs.openSync(part, 'a');
          for await (const c of r) { alive(); fs.writeSync(fd, c); hash.update(c); have += c.length; onBytes(have); }
          whole = r.complete && !!(r.headers['content-length'] || r.headers['transfer-encoding']);
        } finally { clearTimeout(timer); if (fd !== null) fs.closeSync(fd); if (signal) signal.removeEventListener('abort', stop); }
      }
      if (have < bytes && !whole) throw new Error('the connection ended early');
      if (have !== bytes || hash.digest('hex') !== sha256) { fs.rmSync(part, { force: true }); damaged++; throw new Error('it was damaged on the way: it did not match its checksum, so it was not used'); }
      fs.renameSync(part, to);
      return;
    } catch (e) {
      if (signal && signal.aborted) throw new Error('Download cancelled.');
      if (e.code === 'ENOSPC') throw new Error('The disk is full.');
      if (attempt >= 5 || damaged >= 2 || e.gone) throw new Error(`Could not download ${path.basename(to)}: ${e.message}.`);
      log(`${path.basename(to)}: ${e.message}; trying again (${attempt})`);
      await new Promise(r => setTimeout(r, 2000 * attempt));
    }
  }
}

module.exports = { fetchFile, openDownload };
