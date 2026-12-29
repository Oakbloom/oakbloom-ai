// 2.208: search_chats gives what an earlier chat came to, not only the first place where the words stand.   node t214_chat_end_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-end-')), store = require('../app/core/lib/store').open(T);
const chat = (title, ...msgs) => { const c = store.createChat(title, 'm'), id = c.id || c; msgs.forEach((t, i) => store.addMessage(id, i % 2 ? 'assistant' : 'user', t, null)); return id; };
chat('Family budget', 'Make a family budget for January, income 32000.', 'The family budget for January leaves **14,850 kr**.', 'Add a row for internet, 449 kr.', 'Done. After internet there is 14,401 kr left.');
const now = chat('New', 'What did we work out?'), past = require('../app/core/lib/pastchats').make(store, now);
let t = past.execute('search_chats', { query: 'family budget' }).text;
assert.match(t, /14,850[\s\S]*went on after that[\s\S]*User: Add a row for internet, 449 kr\.\n   Assistant, [\d-]+: Done\. After internet there is 14,401 kr left\./);
chat('Boats', 'Which boat is best?', 'The wooden boat.'); t = past.execute('search_chats', { query: 'wooden boat' }).text; assert.ok(!/went on after/.test(t), t);
fs.rmSync(T, { recursive: true, force: true }); console.log('chat end unit passed'); process.exit(0);
