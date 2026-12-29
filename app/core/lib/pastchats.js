// Oakbloom Core - searching the user's earlier chats (2.23), like Claude's chat search: the model can look up
// what was said or decided in another conversation. Inside a project it searches that project's chats only;
// outside projects, only chats that are not in a project. Everything stays on this computer.
'use strict';

const STOP = new Set(('the a an and or of to in on for with about what when where who how why did do does was were is are be been we i you me my our ' +
  'that this these those it its from at by as can could would should said say talk talked chat chats earlier last week before previous discussed remember ' +
  'och att det som en ett är var vad hur när där vi jag du mig min mitt vår om på för med av till den detta de har hade sa pratade tidigare förra veckan innan').split(/\s+/));

function terms(query) {
  const words = String(query || '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.\-_]*/gu) || [];
  const out = words.map(w => w.replace(/[.\-_]+$/, '')).filter(w => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w));
  return [...new Set(out)].slice(0, 8);
}

const flat = t => String(t || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/```[\s\S]*?```/g, ' [code] ').replace(/[#*_`|>~]+/g, ' ').replace(/\s+/g, ' ').trim();
function excerpt(text, ts, n = 320) {
  const f = flat(text);
  const low = f.toLowerCase();
  const at = Math.min(...ts.map(t => low.indexOf(t)).filter(i => i >= 0), f.length);
  const from = Math.max(0, (at === f.length ? 0 : at) - Math.round(n / 3));
  return (from > 0 ? '…' : '') + f.slice(from, from + n) + (f.length > from + n ? '…' : '');
}
const day = s => { const d = new Date(String(s).replace(' ', 'T') + 'Z'); return Number.isNaN(+d) ? '' : d.toISOString().slice(0, 10); };

const DEFS = [
  { type: 'function', function: { name: 'search_chats',
    description: "Search the user's earlier chats (not this one). Returns matching chats with excerpts and ids.",
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'A few important words (names, topics, file names) in the language of that chat, e.g. "heat pump quote Enköping"' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'read_chat',
    description: 'Read an earlier chat found with search_chats (a long chat comes in parts).',
    parameters: { type: 'object', properties: {
      chat_id: { type: 'string', description: 'The id from search_chats' },
      from: { type: 'integer', description: 'Message number to start at, for the next part' },
    }, required: ['chat_id'] } } },
];

function make(store, chatId) {
  const project = store.chatProject(chatId);
  const where = project ? 'in this project' : 'outside projects';
  const said = id => store.messages(id).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content && m.content.trim() && !(m.data && m.data.hidden));
  // 2.208: what the chat came to, when the excerpts are from before it. (Seen: 14,850 kr left in the first answer, 14,401 after "add a row
  // for internet": the words of the search stood in the first answer only, and the old number was given as the result.)
  function ending(h, ts) {
    const all = said(h.id), last = all[all.length - 1]; if (!last || h.msgs.some(m => m.id >= last.id)) return '';
    const ask = last.role === 'assistant' && all[all.length - 2]; const seen = Math.max(0, ...h.msgs.map(m => m.id));
    return `\n   The chat went on after that, so numbers above may be out of date. It ends with:` + (ask && ask.role === 'user' && ask.id > seen ? `\n   User: ${excerpt(ask.content, [], 160)}` : '') + `\n   ${last.role === 'user' ? 'User' : 'Assistant'}, ${day(last.at)}: ${excerpt(last.content, ts)}`;
  }
  return {
    DEFS,
    label(name, a) {
      if (name === 'search_chats') return `Searching past chats: ${String(a.query || '').slice(0, 80)}`;
      if (name === 'read_chat') { const c = store.getChat(String(a.chat_id || '')); return `Reading past chat: ${c ? c.title.slice(0, 80) : 'a chat'}`; }
      return null;
    },
    execute(name, args) {
      if (name === 'search_chats') {
        const ts = terms(args.query);
        if (!ts.length) return { ok: false, text: 'Error: give a few specific words to search for (names, topics, file names).', summary: 'no search words', sources: [] };
        const hits = store.searchMessages(ts, { exclude: chatId, project, limit: 6 });
        if (!hits.length) return { ok: true, text: `No earlier chats ${where} contain ${ts.map(t => `"${t}"`).join(', ')}. Say so if it matters; do not guess what was said.`, summary: 'nothing found', sources: [], chats: [] };
        const text = `Earlier chats ${where} that match ${ts.map(t => `"${t}"`).join(', ')} (best first). Use read_chat with an id to read one.\n\n` +
          hits.map((h, i) => `${i + 1}. "${h.title}" (id ${h.id}, last used ${day(h.updated)}; matches: ${h.matched.join(', ')})\n` +
            h.msgs.map(m => `   ${m.role === 'user' ? 'User' : 'Assistant'}, ${day(m.at)}: ${excerpt(m.content, ts)}`).join('\n') + (i < 3 ? ending(h, ts) : '')).join('\n\n');
        return { ok: true, text, summary: `${hits.length} chat${hits.length === 1 ? '' : 's'} found`, sources: [], chats: hits.map(h => ({ id: h.id, title: h.title })) };
      }
      if (name === 'read_chat') {
        const id = String(args.chat_id || '').trim();
        const c = /^[0-9a-f-]{36}$/.test(id) ? store.getChat(id) : null;
        if (!c || id === chatId) return { ok: false, text: 'Error: no such earlier chat. Use an id from search_chats.', summary: 'not found', sources: [] };
        if ((c.project || null) !== project) return { ok: false, text: `Error: that chat is not ${where}.`, summary: 'not available here', sources: [] };
        const msgs = said(id);
        const from = Math.max(1, parseInt(args.from, 10) || 1);
        let room = 14000; const parts = []; let i = from - 1;
        for (; i < msgs.length && room > 0; i++) {
          const m = msgs[i];
          let t = String(m.content).trim();
          if (t.length > 4000) t = t.slice(0, 2800) + ' […] ' + t.slice(-1000);
          if (t.length > room && parts.length) break;
          parts.push(`[${i + 1}] ${m.role === 'user' ? 'User' : 'Assistant'} (${day(m.at)}): ${t}`);
          room -= t.length;
        }
        const head = `Chat "${c.title}" (last used ${day(c.updated)}), messages ${from}–${i} of ${msgs.length}:` + (from === 1 && c.summary ? `\n(Summary of its early part: ${c.summary.slice(0, 2000)})` : '');
        const more = i < msgs.length ? `\n\n(${msgs.length - i} more messages: read_chat with from=${i + 1}.)` : '';
        return { ok: true, text: `${head}\n\n${parts.join('\n\n')}${more}`, summary: `${require('./plainsteps').cut(c.title, 60)}, ${i - from + 1} messages`, sources: [], chats: [{ id: c.id, title: c.title }] };
      }
      return null;
    },
  };
}

module.exports = { make, terms, DEFS };
