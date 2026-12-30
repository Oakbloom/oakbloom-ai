// 2.127, found by using Oakbloom as a normal user: Continue inside a stopped answer, a tool call written as text, and the
// chat search with å, ä and ö and with several words. node test-setup/t127_user_unit.js
'use strict';
const a = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { run, spelledCall, continuesText, missedRemember, idleMemory, SENT_COPY, sentTag } = require('../app/core/lib/agent');
const defs = [{ function: { name: 'remember', parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } } },
  { function: { name: 'read_web_page', parameters: { type: 'object', properties: { url: { type: 'string' }, part: { type: 'integer' } }, required: ['url'] } } }];
a.deepEqual(spelledCall('I will remember that.\nremember(fact="The dog is called \\"Örjan\\", 3 years.")', defs), { name: 'remember', args: { fact: 'The dog is called "Örjan", 3 years.' }, rest: 'I will remember that.' });
a.deepEqual(spelledCall("Ok\n```tool_code\nremember(fact='A (b)')\n```", defs), { name: 'remember', args: { fact: 'A (b)' }, rest: 'Ok' });
a.deepEqual(spelledCall('read_web_page(url="https://a.se/x", part=2)', defs), { name: 'read_web_page', args: { url: 'https://a.se/x', part: 2 }, rest: '' });
for (const t of ['', 'Done.', 'remember(fact="x") saves a fact.', 'Use remember(fact="x")', 'print("x")', 'remember()', 'remember(note="x")', 'remember(fact=x)', 'remember(fact="x")\nThat is how.'])
  a.equal(spelledCall(t, defs), null, t);

const ask = { role: 'user', data: { auto: 'continue', hidden: true } }, stopped = (content, more) => ({ role: 'assistant', content, data: { stopped: true, ...more } });
a.equal(continuesText([stopped('The sea is'), ask]), true);
a.equal(continuesText([stopped('  '), ask]), false, 'stopped while thinking: nothing to write on in');
a.equal(continuesText([stopped('x', { toolCalls: [{}] }), ask]), false);
a.equal(continuesText([{ role: 'assistant', content: 'x', data: {} }, { role: 'user', data: null }]), false);

{ const en = sentTag('2026-12-23 20:33:00', 'Remind me tomorrow at 9 to call the dentist.'); a.ok(/answer in English, the language/.test(en)); a.equal(('Sure.' + en).replace(SENT_COPY, ''), 'Sure.');
  for (const t of ['Påminn mig i morgon klockan 9 att ringa tandläkaren.', 'Hallo', 'x '.repeat(300) + 'the and to of it']) a.ok(!/English/.test(sentTag('2026-12-23 20:33:00', t)), t.slice(0, 40)); }
a.equal(('Sure.' + sentTag('2026-12-23 20:33:00')).replace(SENT_COPY, ''), 'Sure.', 'the copied time note goes');
a.equal('Nature is great. [sent 20:18;]'.replace(SENT_COPY, ''), 'Nature is great.');
a.equal('The mail was [sent 20:18] to Bo'.replace(SENT_COPY, ''), 'The mail was [sent 20:18] to Bo');

const asked = (t, ...after) => missedRemember([{ role: 'user', content: 'x' }, { role: 'user', content: t }, ...after]);
for (const t of ['Remember that my dog is called Örjan.', 'Hej, kom ihåg att jag är allergisk mot nötter', 'Can you remember my name is Bo?', 'please remember: metric units']) a.equal(asked(t), true, t);
for (const t of ['Remember when we talked about the sea?', 'What do you remember?', 'Kommer du ihåg min hund?', 'Remembering is hard', 'I cannot remember the name of that film']) a.equal(asked(t), false, t);
a.equal(asked('Remember this', { role: 'tool', data: { name: 'remember', ok: true } }), false);

const mem = [{ name: 'remember' }], story = [{ role: 'user', content: 'Write a story' }, stopped('Once'), ask];
a.equal(idleMemory(story, mem), true, 'nobody spoke of memory');
a.equal(idleMemory(story, [...mem, { name: 'web_search' }]), false); a.equal(idleMemory(story, []), false);
a.equal(idleMemory([{ role: 'user', content: 'Skriv en saga och kom ihåg att jag heter Bo' }, stopped('En'), ask], mem), false);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak125-')), st = require('../app/core/lib/store').open(dir);
const c = st.createChat('Resa', 'm'), id = c.id || c;
st.addMessage(id, 'user', 'Åk till Örebro och köp 100% bomull i Östersund', {});
const n = q => st.search(q).length;
for (const q of ['örebro', 'ÅK', 'ÖSTERSUND bomull', '100%', 'resa örebro', '"till örebro"']) a.equal(n(q), 1, q);
for (const q of ['kiruna', 'örebro kiruna', '"köp örebro"', '"', '  ', '1_0%']) a.equal(n(q), 0, q);
a.equal(st.searchMessages(['örebro'], { exclude: 'x' }).length, 1, 'the model finds it too');

// Stop pressed before the engine was asked: the request must start as stopped, and nothing is answered.
(async () => {
  const rows = [{ id: 1, role: 'user', content: 'Hi', data: {} }], events = [], stop = new AbortController(); stop.abort();
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: rows.length + 1, role, content, data: data || {} }); return rows.length; }, getChat: () => null };
  const llama = { settle: async () => true, streamChat: async ({ signal }) => { if (signal.aborted) throw new Error('aborted'); return { content: 'the whole answer', thinking: '', toolCalls: [], stats: {}, finishReason: 'stop' }; } };
  await run({ llama, store, tools: { definitions: () => [], label: n => n, execute: async () => ({ ok: true, text: '' }) }, chatId: 'c', model: 'm', emit: e => events.push(e.type), signal: stop.signal });
  a.equal(rows.length, 1, 'nothing answered after an early Stop'); a.equal(events.pop(), 'stopped');
  console.log('t127 user unit passed');
})().catch(e => { console.error(e); process.exit(1); });
