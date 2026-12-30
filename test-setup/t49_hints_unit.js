// 2.49: rules that left every chat's instructions are said by the tools when they apply.  node t49_hints_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const L = f => require('../app/core/lib/' + f);
const ws = L('lightws.js'), agent = L('agent.js'), toolsLib = L('tools.js'), office = L('office.js');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak49-'));
  ws.state.folder = dir;
  const page = await ws.execute('write_file', { path: 'game.html', content: '<h1>hi</h1>' });
  assert(page.ok && /shown in the chat/.test(page.text), 'a page says that it is shown in the chat');
  const txt = await ws.execute('write_file', { path: 'notes.txt', content: 'hi' });
  assert(txt.ok && !/shown in the chat/.test(txt.text), 'a text file gets no extra words');

  // 2.204: a program that repeats the workspace's own path hears which name to use
  ws.state.root = path.join(dir, 'root'); fs.mkdirSync(path.join(dir, 'root', 'packages'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Oakbloom', 'Workspace'), { recursive: true }); ws.state.folder = path.join(dir, 'Oakbloom', 'Workspace'); fs.mkdirSync(path.join(ws.state.folder, 'attached')); fs.writeFileSync(path.join(ws.state.folder, 'attached', 'sales.csv'), 'a');
  for (const [f, hint] of [['Oakbloom/Workspace/x.csv', true], ['/attached/sales.csv', 'attached/sales\\.csv'], ['x.csv', false]]) { await ws.execute('write_file', { path: 'r.cjs', content: `const fs = require('fs'); fs.readFileSync('${f}', 'utf8');` }); const r = await ws.execute('run_javascript', { file: 'r.cjs' }); assert.strictEqual(/The file's name there: x\.csv\]/.test(r.text) || (typeof hint === 'string' && new RegExp(`there: ${hint}\\]`).test(r.text) && hint), hint, r.text); }
  ws.state.folder = dir;

  // 2.209: a drawing with a heading, a fence and words around it is written as the drawing alone
  { const t = toolsLib.makeTools({ web: false, workspace: ws }), svg = '<svg viewBox="0 0 9 9"><rect width="9" height="9"/></svg>', put = async (name, key, path_, body) => { const r = await t.execute(name, { path: path_, [key]: body }); return r.ok ? fs.readFileSync(path.join(dir, path_), 'utf8') : r.text; };
    assert.strictEqual(await put('create_document', 'markdown', 'plan.svg', '# Plan\n\n```svg\n' + svg + '\n```\n\nThe rooms.'), svg); assert.strictEqual(await put('write_file', 'content', 'b.svg', '<?xml version="1.0"?>\n' + svg + '\n'), '<?xml version="1.0"?>\n' + svg + '\n', 'a whole file stays as it is');
    assert(/not a whole|not written/i.test(await put('write_file', 'content', 'c.svg', '<svg viewBox="0 0 9 9"><rect')) && !fs.existsSync(path.join(dir, 'c.svg')));
    assert.strictEqual(await put('write_file', 'content', 'd.html', 'Here:\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```'), '<!DOCTYPE html><html><body>x</body></html>'); assert.strictEqual(await put('write_file', 'content', 'e.html', '<p>a</p>'), '<p>a</p>'); }
  // 2.209: a picture it made can be looked at
  { const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); fs.writeFileSync(path.join(dir, 'qr.png'), png); fs.writeFileSync(path.join(dir, 'bad.png'), 'hello');
    const r = await ws.execute('look_at_page', { file: 'qr.png' }); assert(r.ok && r.image.equals(png) && /1×1/.test(r.text), r.text); assert(!(await ws.execute('look_at_page', { file: 'bad.png' })).ok); assert(!(await ws.execute('look_at_page', { file: 'none.png' })).ok); }
  // The instructions no longer hold the long workspace and document rules, but still name every ability.
  const defs = [...toolsLib.makeTools({ web: true, memory: L('memory.js'), workspace: ws }).definitions(), agent.READ_RESULT, agent.APP_HELP];
  const names = defs.map(d => d.function.name);
  for (const n of ['web_search', 'read_web_page', 'run_python', 'run_javascript', 'write_file', 'edit_file', 'read_file', 'list_files', 'create_document', 'remember', 'forget', 'oakbloom_help'])
    assert(names.includes(n), `${n} is still offered`);
  const sys = agent.systemPrompt(defs, new Date(2026, 11, 15, 12), null, [], false, 'unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS');
  for (const w of ['language of the user', 'write_file', 'edit_file', 'create_document', 'remember', 'web_search', 'Markdown links', 'matplotlib', 'HTML file', 'never repeat that tag'])
    assert(sys.includes(w), `instructions still mention: ${w}`);
  assert(!/About Oakbloom AI/.test(sys), 'the app text is read with oakbloom_help, not sent');
  // every argument the tools had is still there
  const doc = office.DEF.function.parameters.properties;
  assert.deepStrictEqual(Object.keys(doc), ['path', 'markdown', 'title', 'sheets']);
  for (const w of ['.docx', '.pptx', '.xlsx', '# Title', 'Notes:', '=SUM(']) assert(office.DEF.function.description.includes(w), `create_document still explains ${w}`);
  const look = defs.find(d => d.function.name === 'look_at_page');
  if (look) assert.deepStrictEqual(Object.keys(look.function.parameters.properties), ['file', 'keys', 'click', 'wait_seconds']);
  // Thinking that goes on and on with nothing done is stopped once, and the step is asked again without thinking.
  const runWith = async (chat, extraArgs = {}) => {
    const stored = [{ id: 1, role: 'user', content: 'draw a diagram', data: {} }]; let id = 1;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data }); return id; }, getChat: () => chat };
    const reqs = [], events = [];
    const llama = { streamChat: async ({ messages, extra, signal, onEvent }) => {
      reqs.push({ last: messages[messages.length - 1].content, extra });
      if (reqs.length === 1) {
        for (let i = 0; i < 140; i++) { if (signal.aborted) throw new Error('aborted'); onEvent({ type: 'thinking', text: `The box could go at x=${i * 7}, or maybe a little further to the right, let me work that out again. ` }); }
        return { content: 'slow answer', thinking: 'long', toolCalls: [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
      }
      return { content: 'Here is the diagram.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
    } };
    const q = console.log; console.log = () => {};
    await agent.run({ llama, store, tools: toolsLib.makeTools({ web: false }), chatId: 'h', model: 'm', signal: new AbortController().signal, emit: e => events.push(e), dataUrl: null, ...extraArgs });
    console.log = q;
    return { reqs, events, answer: stored.filter(x => x.role === 'assistant').pop().content };
  };
  const h = await runWith(null);
  assert.strictEqual(h.reqs.length, 2, 'the long thinking was stopped and the step asked again');
  assert(/thought for a long time/.test(h.reqs[1].last) && h.answer === 'Here is the diagram.');
  assert(h.events.some(e => e.type === 'discard') && h.reqs[1].extra === undefined, 'the first re-ask keeps the thinking setting, so the engine need not read the chat again');
  const more = await runWith({ thinking: 'more' });
  assert.strictEqual(more.reqs.length, 1, 'not when the user chose More thinking'); assert.strictEqual(more.answer, 'slow answer');
  assert.strictEqual((await runWith(null, { research: true })).reqs.length, 1, 'not in Research');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('T49 HINTS TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
