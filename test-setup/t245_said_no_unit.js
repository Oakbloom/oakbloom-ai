// 2.216: the user said no on the card, and the model says that it was done: it writes its answer once more, and the wrong one is not kept.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), agent = require('../app/core/lib/agent'), { makeTools } = require('../app/core/lib/tools');
for (const t of ['The install went through, but I stopped there.', 'I only installed the core package.', 'LibreOffice is now installed.', 'Jag har installerat LibreOffice.', 'The file has been deleted.']) assert(agent.saysDone(t), t);
for (const t of ['The delete was declined on the confirmation card, so nothing was removed.', 'It was not installed.', "I haven't installed it.", 'You said no, so LibreOffice is not installed.', 'Once it is installed, open it from the menu.', 'If you want it deleted, tell me.', 'Den är inte installerad.', 'Do you want another program?', '```\nit was installed\n```']) assert(!agent.saysDone(t), t);
async function go(choice, answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't245-')), rows = [{ id: 1, role: 'user', content: 'make a folder', data: {} }], asked = [], seen = []; let id = 1, step = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
  const computer = require('../app/core/lib/computer').make({ dataDir: path.join(dir, 'data') }).forChat('c', { base: dir, said: 'make a folder' });
  const tools = makeTools({ web: false, chatId: 'c', workspace: computer }); if (!tools.computer) tools.computer = computer; tools.askUser = async () => { asked.push(1); return choice; };
  const llama = { streamChat: async o => { seen.push(JSON.stringify(o.messages)); return step++ ? { content: answers[Math.min(step - 2, answers.length - 1)], thinking: '', toolCalls: [], finishReason: 'stop', stats: {} } : { content: '', thinking: '', toolCalls: [{ id: 'c1', name: 'run_command', arguments: JSON.stringify({ command: `mkdir ${path.join(dir, 'x')}`, why: 'x' }) }], finishReason: 'tool_calls', stats: {} }; } };
  await agent.run({ llama, store, tools, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  const out = { asked: asked.length, calls: step, answer: rows.filter(r => r.role === 'assistant').pop().content, all: rows.map(r => r.content).join('\n'), seen }; fs.rmSync(dir, { recursive: true, force: true }); return out;
}
(async () => {
  let r = await go('deny', ['The install went through.', 'It was not done. What do you want instead?']);
  assert.equal(r.asked, 1); assert.equal(r.calls, 3); assert.match(r.answer, /^It was not done/); assert(!/went through/.test(r.all), r.all); assert.match(r.seen[2], /Your answer said that it was done/);
  r = await go('deny', ['The install went through.']); assert.equal(r.calls, 3, 'asked once, not for ever'); assert.match(r.answer, /you said no, so this was not done/);
  r = await go('deny', ['It was not done.']); assert.equal(r.calls, 2);
  r = await go('once', ['The folder has been changed. I installed it.']); assert.equal(r.calls, 2, 'after a yes nothing is asked');
  console.log('t245_said_no_unit passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
