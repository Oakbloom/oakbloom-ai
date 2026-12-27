// An open line of events to the window ("data: ...\n\n"), used by chats, jobs, live pictures and the browser pane.
// Linux: WebKitGTK (libsoup 3) reads 8 KB at a time and does not look at the rest of what has come until something new comes.
// The end of an HTTP chunk waits the same way. So on Linux the bytes are sent without chunks, and a long message is
// followed by a few empty comments, one for each 8 KB, which every reader here skips. Measured in 2.111 (t111_stream.js).
'use strict';
const READ = 8192, STEP = 8, QUIET = 50;                 // bytes per read; ms between comments; ms after which all was read

function openStream(res, linux = process.platform === 'linux') {
  if (linux) res.removeHeader('Transfer-Encoding');       // Node then sends the bytes as they are and ends by closing
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', ...(linux ? {} : { 'Connection': 'keep-alive' }) });
  if (!linux) return;
  const write = res.write.bind(res);
  let sent = 0, at = 0, timer = null, given = 0;
  const stop = () => { clearInterval(timer); timer = null; sent = 0; given = 0; };
  res.write = (data, ...more) => {
    const now = Date.now();
    if (!timer && now - at > QUIET) sent = 0;
    at = now; sent += Buffer.byteLength(data);
    const ok = write(data, ...more);
    if (sent > READ && !timer) timer = setInterval(() => {
      if (res.writableEnded || res.destroyed || given > sent / READ + 1) return stop();
      given++; write(': \n\n');
    }, STEP);
    return ok;
  };
  res.on('close', stop);
}

module.exports = { openStream };
