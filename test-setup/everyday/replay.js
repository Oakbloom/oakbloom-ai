// Looks at saved answers of real models again with the checks of lib/proof.js, without a model: what would be put right, sent back or said?
// Every hit has to be read: a check that stops a right answer does more harm than good.
//   BOOKS=FOLDER (where the workbooks a database speaks of lie) node replay.js OUT.json FOLDER_OR_DB [...]      folders with chat.json (everyday/run.py, compare.js) or Oakbloom's own oakbloom.db
'use strict';
const fs = require('node:fs'), path = require('node:path'), proof = require('../../app/core/lib/proof');
const [out, ...from] = process.argv.slice(2), hits = [], count = { chats: 0, answers: 0, numbers: 0, hits: {} }, seen = new Set();
const walk = d => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { /* none */ } return l.flatMap(e => (e.isSymbolicLink() ? [] : e.isDirectory() ? (/^(node_modules|engine|pyodide|tools|\.cache)$/.test(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)])); };
function note(kind, where, what, answer) { const k = `${kind}|${JSON.stringify(what)}`; count.hits[kind] = (count.hits[kind] || 0) + 1; if (!seen.has(k)) { seen.add(k); hits.push({ kind, where, what, answer: String(answer || '').slice(0, 1500) }); } }
function chat(rows, where, find) {
  count.chats++;
  rows = rows.map(r => ({ ...r, data: typeof r.data === 'string' ? JSON.parse(r.data || '{}') : r.data || {} }));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], d = r.data; if (r.role === 'tool' && d.name === 'create_document' && d.args && d.ok !== false) {
      const md = String(d.args.markdown || d.args.content || ''), ask = rows.slice(0, i).filter(x => x.role === 'user').pop(), day = proof.daysNote(md); if (day) note('day in a file', where, day, md);
      const src = ((ask && ask.data.files) || []).map(f => f.text || '').join('\n'), lost = src ? proof.lostNumbers(src, md, ask.content) : []; if (lost.length) note('number lost', where, lost, md);
    }
    if (r.role !== 'assistant' || (d.toolCalls || []).length || !String(r.content || '').trim()) continue;
    count.answers++; const before = rows.slice(0, i), at = before.map(x => x.role).lastIndexOf('user'), names = new Set();
    for (const t of before.slice(at + 1)) if (t.role === 'tool' && t.data.ok !== false) for (const f of [t.data.file, ...(t.data.files || []), t.data.args && t.data.args.path]) { const n = f && String(typeof f === 'string' ? f : f.path || f.name || ''); if (/\.xlsx$/i.test(n || '')) names.add(n); }
    const books = [...names].map(n => ({ name: path.basename(n), buffer: find(n) })).filter(b => b.buffer); if (books.length) count.numbers++;
    const got = proof.check({ text: r.content, rows: before, books });
    if (got.mended.length) note('put right', where, got.mended, r.content); for (const w of got.wrong) note('sent back', where, w.tell, r.content); if (got.fill) note('to fill in', where, got.fill, r.content);
  }
}
for (const f of from) {
  if (/\.db$/.test(f)) {
    const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(f), files = walk(process.env.BOOKS || path.dirname(f)).filter(x => /\.xlsx$/i.test(x));
    for (const { id } of db.prepare('select id from chats').all()) chat(db.prepare('select role, content, data from chat_messages where chat_id = ? order by id').all(id), `${path.basename(path.dirname(f))} ${id.slice(0, 8)}`, n => { const x = files.find(y => path.basename(y) === path.basename(n)); return x && fs.readFileSync(x); });
    continue;
  }
  for (const c of walk(f).filter(x => path.basename(x) === 'chat.json')) try { const dir = path.dirname(c); let rows = JSON.parse(fs.readFileSync(c, 'utf8')); if (!Array.isArray(rows)) rows = rows.messages || []; chat(rows, path.relative(f, dir), n => { const x = path.join(dir, path.basename(n)); return fs.existsSync(x) ? fs.readFileSync(x) : null; }); } catch (e) { console.log(`${c}: ${e.message}`); }
}
fs.writeFileSync(out, JSON.stringify({ count, hits }, null, 1)); console.log(JSON.stringify(count)); for (const h of hits) console.log(`\n[${h.kind}] ${h.where}: ${JSON.stringify(h.what)}`);
