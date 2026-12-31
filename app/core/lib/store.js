// Oakbloom Core - chat storage in Node's built-in SQLite (no packages).
'use strict';

const path = require('node:path');
const crypto = require('node:crypto');

process.removeAllListeners('warning');   // hide the "SQLite is experimental" notice
const { DatabaseSync } = require('node:sqlite');

const THINKING = ['default', 'less', 'more', 'off'];

function open(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'oakbloom.db'));
  // SQLite's own lower() and LIKE know only a-z: "Örebro" was not found by "örebro".
  db.function('oak_lower', { deterministic: true }, t => String(t == null ? '' : t).toLowerCase());
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, model TEXT,
      created TEXT NOT NULL DEFAULT (datetime('now')), updated TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', data TEXT,
      at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX IF NOT EXISTS chat_messages_chat ON chat_messages(chat_id, id);
  `);
  db.exec('PRAGMA foreign_keys = ON;');
  // 2.12: pinned chats stay at the top of the list; autoTitle: the title still is the start of the first message.
  try { db.exec('ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0'); } catch {}
  try { db.exec('ALTER TABLE chats ADD COLUMN autotitle INTEGER NOT NULL DEFAULT 0'); } catch {}
  // 2.14: projects: a folder of chats with its own instructions and files that every chat in it can use.
  db.exec(`CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '', files TEXT NOT NULL DEFAULT '[]',
      created TEXT NOT NULL DEFAULT (datetime('now')), updated TEXT NOT NULL DEFAULT (datetime('now')));`);
  try { db.exec('ALTER TABLE chats ADD COLUMN project TEXT'); } catch {}
  // 2.20.4: how much the model thinks in this chat: default (the model's own), less, more or off.
  try { db.exec("ALTER TABLE chats ADD COLUMN thinking TEXT NOT NULL DEFAULT 'default'"); } catch {}
  // 2.174: 'computer' when the chat works on the computer itself instead of in the workspace; the terminal's chats too.
  try { db.exec("ALTER TABLE chats ADD COLUMN place TEXT NOT NULL DEFAULT ''"); } catch {}
  // 2.21: long chats: a summary of the earlier messages (all rows with id <= summary_upto) that the model gets
  // in place of those messages, so it keeps the gist of a long chat instead of silently losing its start.
  try { db.exec('ALTER TABLE chats ADD COLUMN summary TEXT'); } catch {}
  try { db.exec('ALTER TABLE chats ADD COLUMN summary_upto INTEGER NOT NULL DEFAULT 0'); } catch {}

  // 2.129: earlier versions. Regenerate or an edited message sets the messages from there on aside instead of deleting
  // them. A version keeps its messages' own ids and stands after the message `after` (0: the start of the chat), so versions
  // inside a version that is set aside are found again when it comes back.
  db.exec(`CREATE TABLE IF NOT EXISTS chat_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, after INTEGER NOT NULL, first INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS chat_versions_chat ON chat_versions(chat_id, after);
    CREATE TABLE IF NOT EXISTS version_messages (
      id INTEGER PRIMARY KEY, version INTEGER NOT NULL REFERENCES chat_versions(id) ON DELETE CASCADE, chat_id TEXT NOT NULL,
      role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', data TEXT, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS version_messages_version ON version_messages(version, id);`);
  const ALL_ROWS = '(SELECT id, chat_id, role, content, data FROM chat_messages UNION ALL SELECT id, chat_id, role, content, data FROM version_messages)';

  const q = {
    versions: db.prepare('SELECT id, after, first FROM chat_versions WHERE chat_id = ? ORDER BY first'),
    getVersion: db.prepare('SELECT id, after, first FROM chat_versions WHERE id = ? AND chat_id = ?'),
    newVersion: db.prepare('INSERT INTO chat_versions (chat_id, after, first) VALUES (?, ?, ?)'),
    delVersion: db.prepare('DELETE FROM chat_versions WHERE id = ?'),
    delVersions: db.prepare('DELETE FROM chat_versions WHERE chat_id = ?'),
    putAside: db.prepare('INSERT INTO version_messages (id, version, chat_id, role, content, data, at) SELECT id, ?, chat_id, role, content, data, at FROM chat_messages WHERE chat_id = ? AND id > ?'),
    takeBack: db.prepare('INSERT INTO chat_messages (id, chat_id, role, content, data, at) SELECT id, chat_id, role, content, data, at FROM version_messages WHERE version = ?'),
    asideMsgs: db.prepare('SELECT id, role, content, data, at FROM version_messages WHERE chat_id = ? ORDER BY id'),
    copyMsg: db.prepare('INSERT INTO chat_messages (chat_id, role, content, data, at) VALUES (?, ?, ?, ?, ?)'),
    listChats: db.prepare('SELECT id, title, model, updated, pinned, project, place FROM chats ORDER BY pinned DESC, updated DESC LIMIT 1000'),
    setProject: db.prepare('UPDATE chats SET project = ? WHERE id = ?'),
    listProjects: db.prepare("SELECT p.id, p.name, p.instructions, p.files, p.updated, (SELECT COUNT(*) FROM chats c WHERE c.project = p.id) AS chats FROM projects p ORDER BY p.name COLLATE NOCASE"),
    getProject: db.prepare('SELECT id, name, instructions, files, created, updated FROM projects WHERE id = ?'),
    newProject: db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)'),
    saveProject: db.prepare("UPDATE projects SET name = ?, instructions = ?, files = ?, updated = datetime('now') WHERE id = ?"),
    delProject: db.prepare('DELETE FROM projects WHERE id = ?'),
    unProject: db.prepare('UPDATE chats SET project = NULL WHERE project = ?'),
    chatsIn: db.prepare('SELECT id FROM chats WHERE project = ?'),
    pin: db.prepare('UPDATE chats SET pinned = ? WHERE id = ?'),
    auto: db.prepare('UPDATE chats SET title = ?, autotitle = ? WHERE id = ?'),
    getChat: db.prepare('SELECT id, title, model, created, updated, pinned, autotitle, project, thinking, place, summary, summary_upto FROM chats WHERE id = ?'),
    setSummary: db.prepare('UPDATE chats SET summary = ?, summary_upto = ? WHERE id = ?'),
    setThinking: db.prepare('UPDATE chats SET thinking = ? WHERE id = ?'),
    setPlace: db.prepare('UPDATE chats SET place = ? WHERE id = ?'),
    newChat: db.prepare('INSERT INTO chats (id, title, model, project) VALUES (?, ?, ?, ?)'),
    rename: db.prepare("UPDATE chats SET title = ?, updated = datetime('now') WHERE id = ?"),
    touch: db.prepare("UPDATE chats SET updated = datetime('now'), model = COALESCE(?, model) WHERE id = ?"),
    delChat: db.prepare('DELETE FROM chats WHERE id = ?'),
    delMsgs: db.prepare('DELETE FROM chat_messages WHERE chat_id = ?'),
    msgs: db.prepare('SELECT id, role, content, data, at FROM chat_messages WHERE chat_id = ? ORDER BY id'),
    addMsg: db.prepare('INSERT INTO chat_messages (chat_id, role, content, data) VALUES (?, ?, ?, ?)'),
    count: db.prepare('SELECT COUNT(*) AS n FROM chat_messages'),
    getMsg: db.prepare('SELECT id, chat_id, role, content, data FROM chat_messages WHERE id = ? AND chat_id = ?'),
    msgsFrom: db.prepare('SELECT id, role, data FROM chat_messages WHERE chat_id = ? AND id >= ?'),
    delFrom: db.prepare('DELETE FROM chat_messages WHERE chat_id = ? AND id >= ?'),
    lastUser: db.prepare(`SELECT id FROM chat_messages WHERE chat_id = ? AND role = 'user' AND (data IS NULL OR data NOT LIKE '%"hidden":true%') ORDER BY id DESC LIMIT 1`),
    unanswered: db.prepare(`SELECT m.chat_id FROM chat_messages m JOIN (SELECT MAX(id) AS id FROM chat_messages GROUP BY chat_id) l ON l.id = m.id
      JOIN chats c ON c.id = m.chat_id WHERE m.role IN ('user', 'tool')`),
  };
  const parse = m => ({ ...m, data: m.data ? JSON.parse(m.data) : null });

  return {
    pages: require('./pages').open(db),                     // 2.210: what pages save, and their earlier versions
    // Every large document and set of slide pictures still referred to ([doc:<id>], [pics:<id>] in a message or a project file), so that documents of
    // deleted chats and project files can be removed from disk (2.19.2).
    // 2.203: the attached files that a message still has (lib/attached.js).
    attachedRefs() {
      const ids = new Set();
      for (const r of db.prepare(`SELECT data AS t FROM ${ALL_ROWS} WHERE data LIKE '%"orig":"%'`).all()) for (const m of String(r.t).matchAll(/"orig":"([0-9a-f]{12})"/g)) ids.add(m[1]);
      return ids;
    },
    docRefs() {
      const ids = new Set();
      const rows = db.prepare(`SELECT content AS t FROM ${ALL_ROWS} WHERE content LIKE '%[doc:%'
        UNION ALL SELECT data AS t FROM ${ALL_ROWS} WHERE data LIKE '%[doc:%' OR data LIKE '%[pics:%'
        UNION ALL SELECT files AS t FROM projects WHERE files LIKE '%[doc:%' OR files LIKE '%[pics:%'`).all();
      for (const r of rows) for (const m of String(r.t || '').matchAll(/\[(?:doc|pics):([0-9a-f]{12})\]/g)) ids.add(m[1]);
      return ids;
    },
    // 2.162: folders of the user that were moved ([from, to]): chats go on with the files where they are now.
    moved(moves) {
      db.exec('BEGIN');
      try {
        for (const [from, to] of moves) for (const t of ['chat_messages', 'version_messages']) {
          db.prepare(`UPDATE ${t} SET content = replace(content, ?, ?) WHERE instr(content, ?) > 0`).run(from, to, from);
          const [a, b] = [from, to].map(p => JSON.stringify(p).slice(1, -1));   // as the paths stand in JSON
          db.prepare(`UPDATE ${t} SET data = replace(data, ?, ?) WHERE instr(data, ?) > 0`).run(a, b, a);
        }
        for (const [from, to] of moves) db.prepare('UPDATE chats SET summary = replace(summary, ?, ?) WHERE instr(summary, ?) > 0').run(from, to, from);   // 2.180.1: what a long chat was shortened to
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    // Every picture, video and sound still shown in a chat (files in data\images), for the same reason (2.122).
    imageRefs() {
      const ids = new Set(), exts = ['png', 'jpg', 'webp', 'gif', 'mp4', 'wav', 'mp3'];
      const rows = db.prepare(`SELECT content || ' ' || COALESCE(data, '') AS t FROM ${ALL_ROWS} WHERE ${exts.map(e => `data LIKE '%.${e}%' OR content LIKE '%.${e}%'`).join(' OR ')}`).all();
      for (const r of rows) for (const m of r.t.matchAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?=\.(?:png|jpg|webp|gif|mp4|wav|mp3))/g)) ids.add(m[0]);
      return ids;
    },
    // Chats whose last message is a question or a tool's result: their answer was cut off.
    unanswered: () => q.unanswered.all().map(r => r.chat_id),
    listChats: () => q.listChats.all(),
    getChat: id => q.getChat.get(id) || null,
    createChat(title, model, project) {
      const id = crypto.randomUUID();
      q.newChat.run(id, title || 'New chat', model || null, project && q.getProject.get(project) ? project : null);
      return q.getChat.get(id);
    },
    renameChat: (id, title) => { q.rename.run(String(title).slice(0, 120), id); q.auto.run(String(title).slice(0, 120), 0, id); },
    // A title made from the first message, which the model may replace with a better one after its answer.
    setAutoTitle: (id, title, auto) => q.auto.run(String(title).slice(0, 120), auto ? 1 : 0, id),
    pinChat: (id, on) => q.pin.run(on ? 1 : 0, id),
    setChatProject: (id, project) => q.setProject.run(project || null, id),
    setChatPlace: (id, value) => q.setPlace.run(value === 'computer' ? 'computer' : '', id),
    setChatThinking: (id, value) => q.setThinking.run(THINKING.includes(value) ? value : 'default', id),
    // ---------- projects ----------
    listProjects: () => q.listProjects.all().map(p => ({ ...p, files: JSON.parse(p.files).map(f => ({ name: f.name, chars: f.chars, doc: f.doc || null })) })),
    getProject(id) { const p = q.getProject.get(id); return p ? { ...p, files: JSON.parse(p.files) } : null; },
    createProject(name) { const id = crypto.randomUUID(); q.newProject.run(id, String(name).slice(0, 80)); return this.getProject(id); },
    saveProject(id, { name, instructions, files }) {
      const p = this.getProject(id); if (!p) return null;
      q.saveProject.run(String(name ?? p.name).slice(0, 80), String(instructions ?? p.instructions).slice(0, 20000), JSON.stringify(files ?? p.files), id);
      return this.getProject(id);
    },
    chatsIn: id => q.chatsIn.all(id).map(r => r.id),
    // Deleting a project keeps its chats (they move back to the normal list) unless asked to delete them too.
    deleteProject(id, withChats) {
      if (withChats) for (const c of this.chatsIn(id)) this.deleteChat(c); else q.unProject.run(id);
      q.delProject.run(id);
    },
    touchChat: (id, model) => q.touch.run(model || null, id),
    deleteChat(id) { q.delVersions.run(id); q.delMsgs.run(id); q.delChat.run(id); this.pages.chatGone(id); },
    messages: id => q.msgs.all(id).map(parse),
    // Every message of a chat, the earlier versions' too (for what must go when the chat is deleted).
    allMessages: id => [...q.msgs.all(id), ...q.asideMsgs.all(id)].map(parse),
    // The messages of every chat but these, one by one, data as text (2.184: is a file used in another chat too?).
    *otherMessages(ids) {
      const skip = new Set(ids);
      for (const r of db.prepare(`SELECT chat_id, (SELECT project FROM chats WHERE id = chat_id) AS project, role, CASE WHEN role = 'user' THEN content ELSE '' END AS content, data FROM ${ALL_ROWS} WHERE role = 'user' OR data IS NOT NULL`).iterate()) if (!skip.has(r.chat_id)) yield r;
    },
    // 2.210: every step and answer that made something, oldest first, for the Library (lib/library.js). Only what it needs: a step's data can be long.
    makers: () => db.prepare(`SELECT m.chat_id AS chat, c.title, c.project, m.role, m.at, m.data ->> '$.name' AS name, m.data ->> '$.ok' AS ok, m.data ->> '$.notWritten' AS notWritten,
        m.data ->> '$.file' AS file, m.data -> '$.files' AS files, m.data -> '$.images' AS images, m.data -> '$.partFiles' AS partFiles,
        COALESCE(m.data ->> '$.args.prompt', m.data ->> '$.args.instruction', m.data ->> '$.args.title', m.data ->> '$.args.text') AS asked, m.data ->> '$.args.file' AS looked,
        CASE WHEN m.role = 'tool' AND instr(m.data ->> '$.name', '__') THEN m.data -> '$.args' END AS args,
        CASE WHEN m.role = 'assistant' THEN m.content ELSE '' END AS content
      FROM chat_messages m JOIN chats c ON c.id = m.chat_id
      WHERE (m.role = 'tool' AND (m.data LIKE '%"file":"%' OR m.data LIKE '%"files":[%' OR m.data LIKE '%"images":[%' OR (instr(m.data ->> '$.name', '__') AND (m.data LIKE '%export%' OR m.data LIKE '%save%')))) OR (m.role = 'assistant' AND (m.data LIKE '%"partFiles":[%' OR m.content LIKE '%\`\`\`html%'))
      ORDER BY m.id`).all(),
    // ---------- earlier versions (2.129) ----------
    // Sets everything after message `after` aside as an earlier version. A tail with no answer in it (only an error) is
    // not worth keeping: it is deleted, and its rows are returned so their images can be removed.
    // 2.207: but never what the user wrote: a message whose answer was stopped or failed was gone for good once it was edited.
    // now: the text that takes its place; the same text sent again is no version.
    setAside(chatId, after, now = null) {
      const tail = q.msgsFrom.all(chatId, after + 1).map(parse);
      if (!tail.length) return [];
      const full = q.msgs.all(chatId).filter(m => m.id > after).map(parse), ids = new Set(tail.map(m => m.id));
      const answered = full.some(m => m.role === 'assistant' && (String(m.content).trim() || (m.data && m.data.toolCalls))) || q.versions.all(chatId).some(v => ids.has(v.after)) ||
        full.some(m => m.role === 'user' && !(m.data && m.data.hidden) && String(m.content).trim() && String(m.content).trim() !== now);
      if (!answered) return this.deleteFrom(chatId, after + 1);
      db.exec('BEGIN');
      try { q.putAside.run(Number(q.newVersion.run(chatId, after, tail[0].id).lastInsertRowid), chatId, after); this.deleteFrom(chatId, after + 1); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      return [];
    },
    // Shows an earlier version again; the one shown now is set aside in its place.
    showVersion(chatId, versionId) {
      const v = q.getVersion.get(versionId, chatId);
      if (!v || (v.after && !q.getMsg.get(v.after, chatId))) return null;
      const removed = this.setAside(chatId, v.after);
      db.exec('BEGIN');
      try { q.takeBack.run(v.id); q.delVersion.run(v.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return { removed };
    },
    // The places in the shown chat that have more than one version: which message or answer, and the versions before and after.
    versions(chatId) {
      const all = q.versions.all(chatId); if (!all.length) return [];
      const rows = q.msgs.all(chatId), out = [];
      for (const after of new Set(all.map(v => v.after))) {
        if (after && !rows.some(r => r.id === after)) continue;       // inside a version that is not shown
        const now = rows.find(r => r.id > after), list = [...all.filter(v => v.after === after), ...(now ? [{ id: 0, first: now.id }] : [])].sort((a, b) => a.first - b.first);
        const at = now ? list.findIndex(v => v.id === 0) : list.length;
        const onUser = !!now && now.role === 'user' && !(now.data || '').includes('"hidden":true');
        out.push({ user: onUser ? now.id : after, on: onUser ? 'user' : 'answer', n: at + 1, of: now ? list.length : list.length + 1,
          prev: at > 0 ? list[at - 1].id : null, next: at + 1 < list.length ? list[at + 1].id : null });
      }
      return out;
    },
    // A new chat that starts as a copy of this one, up to and with the answer to message `userId`.
    branch(chatId, userId) {
      const c = q.getChat.get(chatId), rows = q.msgs.all(chatId), at = rows.findIndex(r => r.id === userId && r.role === 'user');
      if (!c || at < 0) return null;
      let end = rows.findIndex((r, i) => i > at && r.role === 'user' && !(r.data || '').includes('"hidden":true'));
      if (end < 0) end = rows.length;
      const id = crypto.randomUUID(), ids = new Map();
      db.exec('BEGIN');
      try {
        q.newChat.run(id, `Branch: ${c.title.replace(/^Branch: /, '').slice(0, 110)}`, c.model, c.project);
        q.setThinking.run(c.thinking, id); q.setPlace.run(c.place, id);
        for (const r of rows.slice(0, end)) ids.set(r.id, Number(q.copyMsg.run(id, r.role, r.content, r.data, r.at).lastInsertRowid));
        if (c.summary && ids.has(c.summary_upto)) q.setSummary.run(c.summary, ids.get(c.summary_upto), id);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return q.getChat.get(id);
    },
    addMessage: (chatId, role, content, data) =>
      Number(q.addMsg.run(chatId, role, content || '', data ? JSON.stringify(data) : null).lastInsertRowid),
    messageCount: () => q.count.get().n,
    getMessage: (chatId, id) => { const m = q.getMsg.get(id, chatId); return m ? parse(m) : null; },
    lastUserMessageId: chatId => { const r = q.lastUser.get(chatId); return r ? r.id : null; },
    // remove a message and everything after it; returns the removed rows (so their images can be cleaned up)
    deleteFrom(chatId, id) {
      const rows = q.msgsFrom.all(chatId, id).map(parse); q.delFrom.run(chatId, id);
      // Editing a message that the summary covers makes the summary wrong: drop it (the next answer makes a new one).
      const c = q.getChat.get(chatId);
      if (c && c.summary_upto && id <= c.summary_upto) q.setSummary.run(null, 0, chatId);
      return rows;
    },
    setSummary: (chatId, text, upto) => q.setSummary.run(text || null, text ? upto : 0, chatId),
    // 2.23: the model's search of earlier chats. Candidate messages hold any of the terms; chats are ranked by
    // how many different terms they hold (rare terms count more) and how recent they are.
    // scope: { project } = only that project's chats; { project: null } = only chats outside projects.
    searchMessages(terms, { exclude = null, project = null, limit = 6 } = {}) {
      const ts = [...new Set(terms.map(t => String(t).toLowerCase()).filter(t => t.length >= 2))].slice(0, 8);
      if (!ts.length) return [];
      const like = t => '%' + t.replace(/[\\%_]/g, c => '\\' + c) + '%';
      const where = ts.map(() => "oak_lower(m.content) LIKE ? ESCAPE '\\'").join(' OR ');
      const rows = db.prepare(`SELECT m.id, m.chat_id, m.role, m.content, m.at, c.title, c.updated FROM chat_messages m JOIN chats c ON c.id = m.chat_id
        WHERE m.role IN ('user', 'assistant') AND (m.data IS NULL OR m.data NOT LIKE '%"hidden":true%') AND (${where}) AND m.chat_id IS NOT ? AND ${project ? 'c.project = ?' : 'c.project IS NULL'}
        ORDER BY m.id DESC LIMIT 3000`).all(...ts.map(like), exclude, ...(project ? [project] : []));
      const df = Object.fromEntries(ts.map(t => [t, rows.filter(r => r.content.toLowerCase().includes(t)).length || 1]));
      const chats = new Map();
      for (const r of rows) {
        const low = r.content.toLowerCase();
        const hit = ts.filter(t => low.includes(t));
        let c = chats.get(r.chat_id);
        if (!c) { c = { id: r.chat_id, title: r.title, updated: r.updated, terms: new Set(), msgs: [] }; chats.set(r.chat_id, c); }
        hit.forEach(t => c.terms.add(t));
        c.msgs.push({ ...r, hit: hit.reduce((n, t) => n + 1 / Math.log2(1 + df[t]), 0) });
      }
      const now = Date.now();
      const score = c => [...c.terms].reduce((n, t) => n + 1 / Math.log2(1 + df[t]), 0) * 10 + c.terms.size * 5 +
        Math.max(0, 3 - (now - Date.parse(c.updated + 'Z')) / (30 * 864e5));   // a little bonus for chats of the last ~3 months
      return [...chats.values()].sort((a, b) => score(b) - score(a)).slice(0, limit).map(c => ({
        id: c.id, title: c.title, updated: c.updated, matched: [...c.terms],
        msgs: c.msgs.sort((a, b) => b.hit - a.hit).slice(0, 3).sort((a, b) => a.id - b.id),
      }));
    },
    chatProject: id => { const c = q.getChat.get(id); return c ? c.project || null : null; },
    // The search box: chats that hold every word, in the title or in any message (words between "quotes" stay together).
    search(text) {
      const low = String(text).toLowerCase();
      const words = [...low.matchAll(/"([^"]+)"|[^\s"]+/g)].map(m => (m[1] || m[0]).trim()).filter(Boolean).slice(0, 8);
      if (!words.length) return [];
      const like = t => '%' + t.replace(/[\\%_]/g, c => '\\' + c) + '%';
      const msg = `FROM chat_messages m WHERE m.chat_id = c.id AND m.role IN ('user', 'assistant') AND (m.data IS NULL OR m.data NOT LIKE '%"hidden":true%') AND oak_lower(m.content) LIKE ? ESCAPE '\\'`;
      const rows = db.prepare(`SELECT c.id, c.title, c.model, c.updated,
          COALESCE((SELECT m.content ${msg} ORDER BY m.id LIMIT 1), (SELECT m.content ${msg} ORDER BY m.id LIMIT 1)) AS hit
        FROM chats c WHERE ${words.map(() => `(oak_lower(c.title) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 ${msg}))`).join(' AND ')}
        ORDER BY c.updated DESC LIMIT 100`).all(like(words.join(' ')), like(words[0]), ...words.flatMap(w => [like(w), like(w)]));
      return rows.map(r => {
        let snippet = '';
        if (r.hit) {
          const flat = r.hit.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*_`|>~]+/g, ' ').replace(/-{3,}/g, ' ').replace(/\s+/g, ' ').trim();
          const whole = flat.toLowerCase().indexOf(words.join(' ')), i = whole >= 0 ? whole : flat.toLowerCase().indexOf(words[0]);
          const from = Math.max(0, i - 40);
          snippet = (from > 0 ? '…' : '') + flat.slice(from, from + 120) + (flat.length > from + 120 ? '…' : '');
        }
        return { id: r.id, title: r.title, model: r.model, updated: r.updated, snippet };
      });
    },
  };
}

module.exports = { open, THINKING };
