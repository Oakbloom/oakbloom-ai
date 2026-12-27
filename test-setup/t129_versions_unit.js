// 2.129: earlier versions and branches of a chat, facts that say the same thing, and totals in Excel files.
//   node test-setup/t129_versions_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak129-'));
const s = require('../app/core/lib/store').open(dir);
const PIC = n => ({ images: [{ id: `0000000${n}-0000-4000-8000-000000000000`, ext: 'png' }], name: `0000000${n}-0000-4000-8000-000000000000.png` });
const id = s.createChat('Boats', 'm').id;
const texts = c => s.messages(c || id).map(m => m.content).join(' | ');
const at = (on, i = 0) => s.versions(id).filter(v => v.on === on)[i];
const u1 = s.addMessage(id, 'user', 'q1', null); s.addMessage(id, 'assistant', 'a1', PIC(1));
const u2 = s.addMessage(id, 'user', 'q2', null); s.addMessage(id, 'assistant', 'a2', {});

// Regenerate the last answer: 2/2, back and forth.
a.deepEqual(s.versions(id), []);
a.deepEqual(s.setAside(id, u2), []); s.addMessage(id, 'assistant', 'a2b', {});
a.deepEqual({ ...at('answer'), prev: !!at('answer').prev }, { user: u2, on: 'answer', n: 2, of: 2, prev: true, next: null });
s.showVersion(id, at('answer').prev); a.equal(texts(), 'q1 | a1 | q2 | a2'); a.equal(at('answer').n, 1); a.ok(at('answer').next);

// Edit the first message: the rest of the chat, with its own versions, is set aside and comes back whole.
s.setAside(id, 0); s.addMessage(id, 'user', 'q1 new', null); s.addMessage(id, 'assistant', 'a1 new', {});
a.equal(texts(), 'q1 new | a1 new'); a.equal(s.versions(id).length, 1, 'only the versions of what is shown');
a.equal(at('user').n, 2); a.ok(s.imageRefs().has('00000001-0000-4000-8000-000000000000'), 'its picture is still needed');
s.showVersion(id, at('user').prev); a.equal(texts(), 'q1 | a1 | q2 | a2'); a.equal(s.versions(id).length, 2); a.equal(at('answer').of, 2);
a.equal(s.messages(id)[0].id, u1, 'messages keep their ids');

// An answer that only failed is not a version. Unknown versions, and those of other chats, are refused.
const x = s.createChat('x').id, xu = s.addMessage(x, 'user', 'q', null); s.addMessage(x, 'error', 'no', null);
a.equal(s.setAside(x, xu).length, 1); a.deepEqual(s.versions(x), []);
a.equal(s.showVersion(x, at('user').next), null); a.equal(s.showVersion(id, 999), null);

// A branch: a copy up to that answer; the first chat keeps everything, and so does the branch when that one is deleted.
s.setSummary(id, 'sum', u1); s.setChatThinking(id, 'off');
const b = s.branch(id, u1); a.equal(b.title, 'Branch: Boats'); a.equal(texts(b.id), 'q1 | a1'); a.equal(b.thinking, 'off'); a.equal(b.summary, 'sum');
a.equal(b.summary_upto, s.messages(b.id)[0].id); a.equal(s.branch(b.id, s.messages(b.id)[0].id).title, 'Branch: Boats'); a.equal(s.branch(id, 12345), null);
a.equal(s.allMessages(id).length, 7); s.deleteChat(id); a.deepEqual(s.allMessages(id), []); a.deepEqual(s.versions(id), []);
a.ok(s.imageRefs().has('00000001-0000-4000-8000-000000000000'), 'the branch still shows the picture');

// Facts.
const M = require('../app/core/lib/memory'); M.configure(dir);
for (const [p, q, want] of [["The user's dog is called Örjan.", "The user's dog's name is Örjan and they live in Östersund.", 'fuller'], ['Likes sailing at sea', 'User likes sailing at sea', 'known'],
  ['Likes coffee', 'Does not like coffee', ''], ['Born 1980 in Kiruna', 'Born 1981 in Kiruna', ''], ['Works as an electrician', 'Wife works as an electrician in Umeå', ''], ['Works at Volvo', 'No longer works at Volvo', ''],
  ['Bor i Umeå', 'Bor inte i Umeå', ''], ['Allergic', 'Allergic to nuts', '']]) a.equal(M.overlap(p, q), want, `${p} / ${q}`);
M.add('Dog is called Örjan'); a.equal(M.add("The user's dog is a labrador called Örjan").existed, false);
a.equal(M.add('The dog is named Örjan').existed, true); a.equal(M.list().length, 1); a.match(M.list()[0].text, /labrador/);

// Totals.
const O = require('../app/core/lib/office'), zlib = require('node:zlib');
const sheet = rows => sheet.of(O.makeXlsx([{ name: 'S', rows }]));
sheet.of = z => { const out = [];
  for (let i = 0; i + 30 < z.length && z.readUInt32LE(i) === 0x04034b50;) { const n = z.readUInt16LE(i + 26), e = z.readUInt16LE(i + 28), len = z.readUInt32LE(i + 18), body = z.subarray(i + 30 + n + e, i + 30 + n + e + len);
    if (/sheet1\.xml$/.test(z.toString('utf8', i + 30, i + 30 + n))) out.push((z.readUInt16LE(i + 8) ? zlib.inflateRawSync(body) : body).toString('utf8')); i += 30 + n + e + len; }
  return out.join(''); };
const good = sheet([['Item', 'Cost', '2024'], ['Rent', 8200, 1], ['Food', 4000.5, 2], ['Total', 12200.5, '3']]);
a.ok(good.includes('<f>SUM(B2:B3)</f><v>12200.5</v>') && good.includes('<f>SUM(C2:C3)</f><v>3</v>'), good); a.ok(good.includes('autoFilter ref="A1:C3"'));
for (const rows of [[['Q', 'v'], ['a', 1], ['b', 2], ['Total', 4]], [['Q', 'v'], ['a', 1], ['b', 2], ['c', 3]], [['Q', 'v'], ['a', 3], ['Total', 3]]]) a.ok(!sheet(rows).includes('<f>'), JSON.stringify(rows));
const note = rows => O.build({ path: 'a.xlsx', sheets: [{ name: 'S', rows }] }).note;
a.match(note([['Rent', 8200], ['Food', 4000], ['Travel', 900], ['Total', 9100]]), /B4 says 9100, but the numbers above it add up to 13100 \(=SUM\(B1:B3\)\)/); a.equal(note([['Rent', 8200], ['Food', 4000], ['Total', 12200]]), 'Totals written as formulas: B3 =SUM(B1:B2).');
const typed = O.build({ path: 'a.xlsx', typedTotals: true, sheets: [{ name: 'S', rows: [['Rent', 8200], ['Food', 4000], ['Total', 12200]] }] });
a.equal(typed.note, ''); a.ok(!sheet.of(typed.buffer).includes('<f>')); a.ok(sheet.of(typed.buffer).includes('<v>12200</v>'));

// The user spoke of formulas: the typed total stays. Notes to itself in front of a step are not an answer.
const G = require('../app/core/lib/agent'), said = t => [{ role: 'user', content: t }, { role: 'assistant', content: 'formula' }, { role: 'user', content: 'formula', data: { auto: 'continue' } }];
for (const t of ['type the plain number 13100, not a formula', 'skriv siffran, ingen formel', 'utan formler']) a.ok(G.speaksOfFormulas(said(t)), t);
a.equal(G.speaksOfFormulas(said('an Excel file with my costs and a total')), false);
const step = [{ name: 'remember' }];
for (const t of ['The user wants me to remember that his wife does not like oysters.', "Okay, the user's wife…"]) { a.ok(G.isNotes(t, step), t); a.equal(G.isNotes(t, []), false); }
for (const t of ['I will save that.', 'The users table is empty.', 'Noted, the user guide is next.', '']) a.equal(G.isNotes(t, step), false, t);
// The same through a whole answer: what is saved, shown and handed to the tool.
async function answer(ask, first) {
  const stored = [{ id: 1, role: 'user', content: ask, data: {} }], seen = [], got = []; let calls = 0;
  const one = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: stored.length + 1, role, content, data: data || {} }); return stored.length; }, getChat: () => null };
  const tools = { definitions: () => [{ type: 'function', function: { name: first.name, description: '', parameters: { type: 'object', properties: {} } } }], label: n => n,
    execute: async (name, args) => { got.push(args); return { ok: true, text: 'Done.', summary: '', sources: [] }; } };
  const llama = { settle: async () => true, streamChat: async ({ onEvent }) => {
    const text = calls++ ? 'All done.' : first.text; onEvent({ type: 'text', text });
    return { content: text, thinking: '', toolCalls: calls === 1 ? [{ id: 'c1', name: first.name, arguments: JSON.stringify(first.args) }] : [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
  } };
  await G.run({ llama, store: one, tools, connectors: null, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: e => seen.push(e), dataUrl: null });
  return { stored, seen, got };
}
(async () => {
  const log = console.log; console.log = () => {};
  const notes = 'The user wants me to remember that he sails.';
  const m = await answer('Remember that I sail.', { name: 'remember', args: { fact: 'Sails' }, text: notes });
  a.equal(m.stored[1].content, ''); a.equal(m.stored[1].data.thinking, notes); a.equal(m.stored.at(-1).content, 'All done.');
  const at = m.seen.findIndex(e => e.type === 'discard'); a.ok(at > 0); a.deepEqual(m.seen[at + 1], { type: 'thinking', text: notes });
  const file = { name: 'create_document', args: { path: 'a.xlsx', sheets: [] }, text: 'Making it.' };
  const plain = await answer('An Excel file, type the plain number, not a formula.', file);
  a.equal(plain.got[0].typedTotals, true); a.equal(plain.stored[2].data.args.typedTotals, undefined); a.equal(plain.stored[1].content, 'Making it.');
  a.equal((await answer('An Excel file with a total.', file)).got[0].typedTotals, undefined);
  console.log = log;
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('t129 versions unit passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
