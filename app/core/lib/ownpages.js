// Oakbloom Core - looking at pages the model made on the computer itself (2.188, "This computer"). The hidden browser of
// lib/preview.js opens them there too, but behind a fence, because this folder is not a sealed one:
//   - Files: only those the model may read without asking (lib/readonly.js), also inside the page (frames, pictures).
//   - Network: everything the browser sends, this computer's own addresses too, goes through a small proxy here. It lets
//     through the public internet and the ports of servers that a command of the same chat started. Nothing else on this
//     computer or in the home network can be reached, whatever name or address a page uses.
// Also: a script that cannot even start (a name declared twice) is found without a browser, when the file is saved.
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const dns = require('node:dns/promises');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { privateIp } = require('./tools');

const MARK = 'OAKBLOOM_CHAT';                              // in the environment of what a chat starts
const isLocal = h => /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1?\]?)$/i.test(String(h || ''));

// The ports on which something this chat started listens: port -> the address to reach it on. Linux: a program's
// environment tells which chat started it. Windows does not show that, so there no port counts as the chat's.
function portsOf(chat, proc = '/proc') {
  const out = new Map(); if (process.platform !== 'linux' || !chat) return out;
  const open = new Map();
  for (const f of ['tcp', 'tcp6']) {
    let t = ''; try { t = fs.readFileSync(`${proc}/net/${f}`, 'utf8'); } catch { continue; }
    for (const l of t.split('\n').slice(1)) {
      const w = l.trim().split(/\s+/); if (w[3] !== '0A') continue;                                   // 0A: it listens
      const [ip, port] = w[1].split(':');
      open.set(w[9], { port: parseInt(port, 16), at: f === 'tcp6' && /^0{24}01000000$/.test(ip) ? '::1' : '127.0.0.1' });
    }
  }
  if (!open.size) return out;
  for (const pid of fs.readdirSync(proc).filter(x => /^\d+$/.test(x))) {
    try {
      if (!`\0${fs.readFileSync(`${proc}/${pid}/environ`, 'latin1')}`.includes(`\0${MARK}=${chat}\0`)) continue;
      for (const fd of fs.readdirSync(`${proc}/${pid}/fd`)) {
        let l = ''; try { l = fs.readlinkSync(`${proc}/${pid}/fd/${fd}`); } catch { continue; }
        const m = /^socket:\[(\d+)\]$/.exec(l), o = m && open.get(m[1]); if (o) out.set(o.port, o.at);
      }
    } catch { /* another user's, or gone */ }
  }
  return out;
}

// The proxy. ports(): the chat's own, asked at every connection.
async function fence({ ports, lookup = h => dns.lookup(h, { all: true }) }) {
  async function where(host, port) {
    host = String(host || '').replace(/^\[|\]$/g, '');
    if (isLocal(host)) { const at = ports().get(port); return at ? { address: at } : null; }
    const all = net.isIP(host) ? [{ address: host }] : await lookup(host).catch(() => []);
    return all.length && !all.some(a => privateIp(a.address)) ? all[0] : null;                      // and connected to exactly that address
  }
  const socks = new Set();
  const srv = http.createServer(async (req, res) => {
    const no = code => { if (!res.headersSent) res.writeHead(code); res.end(); };
    let u; try { u = new URL(req.url); } catch { return no(400); }
    if (u.protocol !== 'http:') return no(400);
    const port = Number(u.port) || 80, to = await where(u.hostname, port); if (!to) return no(403);
    const headers = { ...req.headers }; delete headers['proxy-connection'];
    const up = http.request({ host: to.address, port, method: req.method, path: u.pathname + u.search, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => no(502)); res.on('close', () => up.destroy()); req.pipe(up);
  });
  srv.on('connect', async (req, sock, head) => {
    sock.on('error', () => {});
    const m = /^(.*):(\d+)$/.exec(req.url || ''), to = m && await where(m[1], Number(m[2]));
    if (!to) return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const up = net.connect(Number(m[2]), to.address, () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on('error', () => sock.destroy()); sock.on('close', () => up.destroy()); up.on('close', () => sock.destroy());
  });
  srv.on('upgrade', (q, s) => s.destroy());
  srv.on('connection', s => { socks.add(s); s.on('close', () => socks.delete(s)); });
  await new Promise((ok, no) => { srv.on('error', no); srv.listen(0, '127.0.0.1', ok); });
  return { port: srv.address().port, close: () => { srv.close(); for (const s of socks) s.destroy(); } };
}

// What stops a page's or a script's code from starting at all, as "line 12: ...". Compiled, never run. '' when nothing, or
// when this can't tell (parts of modules).
function broken(file, text) {
  const parts = [];
  if (/\.html?$/i.test(file)) {
    for (const m of String(text).matchAll(/<script\b([^>]*)>([^]*?)<\/script\s*>/gi)) {
      const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]) || [])[1] || '';
      if (/\bsrc\s*=/i.test(m[1]) || !/^(|module|(text|application)\/(java|ecma)script)$/i.test(type)) continue;
      parts.push({ code: m[2], line: text.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1, module: /module/i.test(type) });
    }
  } else if (/\.m?js$/i.test(file)) parts.push({ code: String(text), line: 0, module: /\.mjs$/i.test(file) || /^\s*(import|export)\b/m.test(text) });
  for (const p of parts) {
    // The lines that only a module may have are taken out; the line numbers stay.
    const code = p.module ? p.code.replace(/^[ \t]*import\b(?!\s*[.(])[^;'"]*(['"])[^'"\n]*\1[^\n;]*;?/gm, x => x.replace(/[^\n]/g, '')).replace(/^([ \t]*)export\s+(default\s+)?(?=(async|function|class|const|let|var)\b)/gm, '$1') : p.code;
    try { new vm.Script(code, { filename: 'page', lineOffset: p.line }); } catch (e) {
      if (!(e instanceof SyntaxError) || /outside a module|\bawait\b|'export'|'import'|\bimport\b|Illegal return/i.test(e.message)) continue;
      const at = (/^page:(\d+)/.exec(String(e.stack)) || [])[1]; return `${at ? `line ${at}: ` : ''}${e.message}`;
    }
  }
  return '';
}

// 2.190: is page `out` built from the file `src` (most of its longer lines are in it)? A template with its data filled in.
function madeFrom(src, out) {
  try {
    if (fs.statSync(src).size > 5e6 || fs.statSync(out).size > 60e6) return false;
    const long = f => fs.readFileSync(f, 'utf8').split('\n').map(l => l.trim()).filter(l => l.length > 15), a = long(src), b = new Set(long(out));
    return a.length > 0 && a.filter(l => b.has(l)).length >= a.length * 0.6;
  } catch { return false; }
}

module.exports = { madeFrom, MARK, isLocal, portsOf, fence, broken };
