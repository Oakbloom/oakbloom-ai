// An open line of events to the window ("data: ...\n\n"), used by chats, jobs, live pictures and the browser pane.
// Linux: WebKitGTK (libsoup 3) reads 8 KB at a time and does not look at the rest of what has come until something new comes.
// The end of an HTTP chunk waits the same way. So on Linux the bytes are sent without chunks, and a long message is
// followed by a few empty comments, one for each 8 KB, which every reader here skips. Measured in 2.111 (t111_stream.js).
// 2.215: a few short messages close together can be held back too. Seen: the question that waits for the user's yes never came to the
// page, and nothing more was sent, because Oakbloom waited for the answer. One comment set it going. So every pause gets comments of its own.
'use strict';
const READ = 8192, STEP = 8, QUIET = 50;                 // bytes per read; ms between comments; ms after which all was read
const PAUSE = [60, 500, ...Array(30).fill(2000)], LONG = 15000;   // ms between the comments of a pause: soon, then every other second for a minute, then seldom

function openStream(res, linux = process.platform === 'linux') {
  if (linux) res.removeHeader('Transfer-Encoding');       // Node then sends the bytes as they are and ends by closing
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', ...(linux ? {} : { 'Connection': 'keep-alive' }) });
  if (!linux) return;
  const write = res.write.bind(res);
  let sent = 0, at = 0, timer = null, given = 0;
  let quiet = null;
  const pause = n => { clearTimeout(quiet); quiet = setTimeout(() => { if (res.writableEnded || res.destroyed) return; write(': \n\n'); pause(n + 1); }, PAUSE[n] || LONG); if (quiet.unref) quiet.unref(); };
  const stop = () => { clearInterval(timer); timer = null; sent = 0; given = 0; };
  res.write = (data, ...more) => {
    const now = Date.now();
    if (!timer && now - at > QUIET) sent = 0;
    at = now; sent += Buffer.byteLength(data);
    const ok = write(data, ...more);
    pause(0);
    if (sent > READ && !timer) timer = setInterval(() => {
      if (res.writableEnded || res.destroyed || given > sent / READ + 1) return stop();
      given++; write(': \n\n');
    }, STEP);
    return ok;
  };
  res.on('close', () => { stop(); clearTimeout(quiet); });
}

module.exports = { openStream };
