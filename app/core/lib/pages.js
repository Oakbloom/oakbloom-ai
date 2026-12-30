// Oakbloom Core - what makes a page the model made an app of its own (2.210): it keeps what it saves, and its earlier versions.
//  - A page runs in a sandboxed frame with no storage of its own. It gets a localStorage that starts with what the page saved before (written
//    into the page as it is served) and tells the window about each change; the window, which has the key, hands them to the Core. The page
//    itself never gets the key, and nothing it can send names another page: the window goes by which frame spoke.
//  - Versions: after each step that writes a page, the page is kept as it then is, with the files beside it that it loads. One version for each
//    answer. Going back writes the old files in place of the new ones; nothing is lost, since the newest is a version too.
// A page is known by its file's name as the chats write it ("ws:todo.html", "ws:../Projects/Home/todo.html"), a page that is only in an answer by
// its chat and its title ("chat:<id>:To-do"), so that a mended one finds what the one before it saved.
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const MAX_DATA = 5 * 1024 * 1024;        // characters for one page, as in a browser
const MAX_VERSIONS = 50, MAX_FILES = 4e6; // for one page; all the files of one version together, in bytes
const PAGE = /\.(html?|svg)$/i, BESIDE = /\.(css|m?js|json|svg)$/i;

function open(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pages (page TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS page_data (page TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (page, k)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS page_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT NOT NULL, chat TEXT, run TEXT, said TEXT NOT NULL DEFAULT '',
      hash TEXT NOT NULL, refs TEXT NOT NULL DEFAULT '[]', files BLOB NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS page_versions_page ON page_versions(page, id);
    CREATE TABLE IF NOT EXISTS page_back (chat TEXT NOT NULL, page TEXT NOT NULL, PRIMARY KEY (chat, page)) WITHOUT ROWID;`);
  const q = {
    seen: db.prepare('INSERT INTO pages (page, at) VALUES (?, ?) ON CONFLICT (page) DO UPDATE SET at = excluded.at'),
    all: db.prepare('SELECT page, at FROM pages'),
    data: db.prepare('SELECT k, v FROM page_data WHERE page = ? ORDER BY k'),
    size: db.prepare('SELECT COALESCE(SUM(length(k) + length(v)), 0) AS n FROM page_data WHERE page = ?'),
    set: db.prepare('INSERT INTO page_data (page, k, v) VALUES (?, ?, ?) ON CONFLICT (page, k) DO UPDATE SET v = excluded.v'),
    del: db.prepare('DELETE FROM page_data WHERE page = ? AND k = ?'),
    clear: db.prepare('DELETE FROM page_data WHERE page = ?'),
    withData: db.prepare('SELECT DISTINCT page FROM page_data'),
    list: db.prepare('SELECT id, chat, run, said, hash, refs, at FROM page_versions WHERE page = ? ORDER BY id'),
    files: db.prepare('SELECT files FROM page_versions WHERE id = ? AND page = ?'),
    add: db.prepare('INSERT INTO page_versions (page, chat, run, said, hash, refs, files, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    put: db.prepare('UPDATE page_versions SET hash = ?, refs = ?, files = ?, at = ? WHERE id = ?'),
    drop: db.prepare('DELETE FROM page_versions WHERE id = ?'),
    dropAll: db.prepare('DELETE FROM page_versions WHERE page = ?'),
    lasts: db.prepare('SELECT page, refs FROM page_versions WHERE id IN (SELECT MAX(id) FROM page_versions GROUP BY page)'),
    back: db.prepare('INSERT OR IGNORE INTO page_back (chat, page) VALUES (?, ?)'),
    notBack: db.prepare('DELETE FROM page_back WHERE page = ?'),
    backs: db.prepare('SELECT page FROM page_back WHERE chat = ? ORDER BY page'),
    told: db.prepare('DELETE FROM page_back WHERE chat = ?'),
    forget: db.prepare('DELETE FROM pages WHERE page = ?'),
    chatPages: db.prepare("SELECT page FROM pages WHERE substr(page, 1, ?) = ?"),
  };
  const all = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const forget = page => { for (const k of ['clear', 'dropAll', 'notBack', 'forget']) q[k].run(page); };
  return {
    // ---------- what a page saves ----------
    data: page => q.data.all(page).map(r => [r.k, r.v]),
    // ops: [[name, text]] sets, [[name, null]] removes, [[null]] removes everything; in order. What does not fit is refused whole.
    save(page, ops) {
      if (!Array.isArray(ops) || ops.length > 20000 || !ops.every(o => Array.isArray(o) && (o[0] === null || (typeof o[0] === 'string' && (o[1] === null || typeof o[1] === 'string'))))) return false;
      return all(() => {
        for (const [k, v] of ops) if (k === null) q.clear.run(page); else if (v === null) q.del.run(page, k); else q.set.run(page, k, v);
        if (q.size.get(page).n > MAX_DATA) throw new Error('too much');
        q.seen.run(page, Date.now()); return true;
      });
    },
    erase: page => { q.clear.run(page); },
    withData: () => new Set(q.withData.all().map(r => r.page)),
    // ---------- versions ----------
    versions: page => q.list.all(page).map(({ refs, ...v }) => v),
    // { name: Buffer } of one version, or null.
    files(page, id) { const r = q.files.get(id, page); return r ? unpack(r.files) : null; },
    // The page as it is now ({ files, refs }, from read()). from: { chat, run, said }: one answer has one version, its last.
    // before: this is how the page was before a step: kept only when no version is like it.
    keep(page, now, from = {}, before = false) {
      const hash = hashOf(now.files), had = q.list.all(page), last = had[had.length - 1];
      if (before ? had.some(v => v.hash === hash) : last && last.hash === hash) return false;
      const refs = JSON.stringify(now.refs), files = pack(now.files), at = Date.now();
      return all(() => {
        q.seen.run(page, at);
        if (!before && last && from.run && last.run === from.run) q.put.run(hash, refs, files, at, last.id);
        else { q.add.run(page, from.chat || null, from.run || null, String(from.said || '').slice(0, 200), hash, refs, files, at); if (had.length >= MAX_VERSIONS) q.drop.run(had[0].id); }
        if (!before) q.notBack.run(page);
        return true;
      });
    },
    hashOf,
    // Pages that load this file (named as the chats write it).
    loading: name => q.lasts.all().filter(r => JSON.parse(r.refs).some(x => path.posix.join(path.posix.dirname(nameOf(r.page)), x) === name)).map(r => r.page),
    // The user went back to version id: the chats that work on the page are told with the user's next message. Not when it is the newest one.
    wentBack(page, id) {
      q.notBack.run(page); const had = q.list.all(page);
      if (had.length && had[had.length - 1].id !== id) for (const c of new Set(had.map(v => v.chat).filter(Boolean))) q.back.run(c, page);
    },
    backs(chat) { const r = q.backs.all(chat).map(x => nameOf(x.page)); if (r.length) q.told.run(chat); return r; },
    // ---------- tidying ----------
    forget,
    chatGone(chat) { const p = `chat:${chat}:`; q.told.run(chat); for (const r of q.chatPages.all(p.length, p)) forget(r.page); },
    // Pages whose file has been gone for a month (one in the trash may come back). gone(page): true when it is surely not there.
    tidy(gone, days = 30, now = Date.now()) { let n = 0; for (const r of q.all.all()) if (now - r.at > days * 864e5 && gone(r.page)) { forget(r.page); n++; } return n; },
  };
}

const nameOf = page => page.slice(page.indexOf(':') + 1);
const hashOf = files => { const h = crypto.createHash('sha1'); for (const n of Object.keys(files).sort()) h.update(`${n}\0${files[n].length}\0`).update(files[n]); return h.digest('hex'); };
const pack = files => zlib.deflateRawSync(Buffer.from(JSON.stringify(Object.entries(files).map(([n, b]) => [n, b.toString('base64')]))));
const unpack = b => Object.fromEntries(JSON.parse(zlib.inflateRawSync(b).toString()).map(([n, t]) => [n, Buffer.from(t, 'base64')]));

// The files beside a page that it loads (scripts, styles, data), as it names them; those that are not there yet too.
function refsOf(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/\b(?:src|href)\s*=\s*["']?([^"'\s>]+)|\b(?:from|import|fetch\()\s*["'`]([^"'`\n]+)["'`]/gi)) {
    let n = (m[1] || m[2]).split(/[?#]/)[0]; try { n = decodeURIComponent(n); } catch { /* as it stands */ }
    n = path.posix.normalize(n);
    if (BESIDE.test(n) && !/^(?:[a-z][a-z0-9+.-]*:|\/|\.\.)/i.test(n) && !n.includes('\\')) out.add(n);
  }
  return [...out].slice(0, 40);
}
// A page and what it loads, as they are now: { files: { name: Buffer }, refs }; null when it is not there or too large. get(name): a file beside it, or null.
function read(base, get) {
  const own = get(base); if (!own) return null;
  const files = { [base]: own }, refs = /\.svg$/i.test(base) ? [] : refsOf(own.toString('utf8')); let size = own.length;
  for (let i = 0; i < refs.length; i++) {
    if (refs[i] === base) continue;
    const b = get(refs[i]); if (!b) continue;
    size += b.length; files[refs[i]] = b;
    // A script may load others beside itself.
    if (/\.m?js$/i.test(refs[i])) for (const r of refsOf(b.toString('utf8'))) { const n = path.posix.join(path.posix.dirname(refs[i]), r); if (!refs.includes(n) && refs.length < 40) refs.push(n); }
  }
  return size > MAX_FILES ? null : { files, refs };
}

// The name of a page that is only in an answer: its title, or else its own text.
function answerPage(chat, html) {
  const t = (/<title[^>]*>([^<]{1,200})<\/title>/i.exec(html) || ['', ''])[1].replace(/\s+/g, ' ').trim();
  return `chat:${chat}:${t || crypto.createHash('sha1').update(html).digest('hex').slice(0, 16)}`;
}

// ---------- inside the page ----------
// Runs in the page before its own scripts. saved: [[name, text]]; keeps: false for an earlier version that is only looked at.
/* global window, document, parent, Proxy, DOMException, addEventListener */
function shim(saved, keeps, max) {
  let used = false, ops = [];
  for (const n of ['pointerdown', 'keydown']) addEventListener(n, e => { if (e.isTrusted) used = true; }, true);
  const send = parent.postMessage.bind(parent), tell = op => {
    if (!ops.length) queueMicrotask(() => { send({ oakSave: ops, used }, '*'); ops = []; });
    ops.push(op);
  };
  const store = (start, tell) => {
    const d = new Map(start); let size = 0; for (const [k, v] of d) size += k.length + v.length;
    const own = {
      getItem: k => (d.has(k = String(k)) ? d.get(k) : null),
      setItem: (k, v) => {
        k = String(k); v = String(v); const was = d.get(k), now = size + v.length + (was === undefined ? k.length : -was.length);
        if (now > max) throw new DOMException('The page has no room left to save in.', 'QuotaExceededError');
        if (was === v) return;
        size = now; d.set(k, v); tell([k, v]);
      },
      removeItem: k => { if (d.has(k = String(k))) { size -= k.length + d.get(k).length; d.delete(k); tell([k, null]); } },
      clear: () => { if (d.size) { d.clear(); size = 0; tell([null]); } },
      key: i => [...d.keys()][i] ?? null,
    };
    // As in a browser: localStorage.score = 3 and Object.keys(localStorage) work too.
    return new Proxy({}, {
      get: (t, p) => (typeof p !== 'string' ? t[p] : p === 'length' ? d.size : Object.hasOwn(own, p) ? own[p] : d.has(p) ? d.get(p) : t[p]),
      set: (t, p, v) => { own.setItem(p, v); return true; },
      has: (t, p) => p in own || p === 'length' || d.has(p),
      deleteProperty: (t, p) => { own.removeItem(p); return true; },
      ownKeys: () => [...d.keys()],
      getOwnPropertyDescriptor: (t, p) => (d.has(p) ? { value: d.get(p), writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  const put = (o, n, how) => { try { Object.defineProperty(o, n, { configurable: true, ...how }); } catch { /* as it is */ } };
  put(window, 'localStorage', { value: store(saved, keeps ? tell : () => {}) });
  put(window, 'sessionStorage', { value: store([], () => {}) });
  try { document.cookie; } catch { put(document, 'cookie', { get: () => '', set: () => {} }); }
}
const SHIM = shim.toString().replace(/^\s*\/\/.*\n/gm, '');
// The page with that script in it: after its doctype, or the browser would draw it by the rules of 1998.
function serve(html, data, keeps = true) {
  const text = Buffer.isBuffer(html) ? html : Buffer.from(html, 'utf8'), json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const head = /^(?:\xef\xbb\xbf)?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(text.toString('latin1', 0, 4000)), at = head ? head[0].length : 0;
  return Buffer.concat([text.subarray(0, at), Buffer.from(`<script>(${SHIM})(${json},${!!keeps},${MAX_DATA})</script>`), text.subarray(at)]);
}

module.exports = { open, read, refsOf, answerPage, serve, nameOf, PAGE, MAX_DATA };
