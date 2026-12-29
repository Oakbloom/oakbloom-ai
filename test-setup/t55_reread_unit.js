// 2.55: fewer full re-reads of a long job by the engine.  node t55_reread_unit.js
//   1. llama.settle waits until the engine has let go of a request Oakbloom stopped (or a short while if it has no slot list).
//   2. After Oakbloom stops a looping answer, the retry is sent only after settle.
//   3. A request with pictures does not teach characters-per-token (it made the history budget shrink after every picture).
'use strict';
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeClient } = require('../app/core/lib/llama.js');
const agent = require('../app/core/lib/agent.js');
const ctx = require('../app/core/lib/ctx.js');

const serve = handler => new Promise(res => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); });

(async () => {
  // 1a. Slot list: busy twice, then free.
  let asks = 0, asked = '';
  const s1 = await serve((req, res) => { asks++; asked = req.url; res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify([{ id: 0, is_processing: asks <= 2 }, { id: 1, is_processing: false }])); });
  const c1 = makeClient(`http://127.0.0.1:${s1.address().port}`);
  let t0 = Date.now();
  assert.strictEqual(await c1.settle('unsloth/Qwen4:Q5'), true, 'settle sees the slots free');
  assert(asks === 3, `asked until free (${asks})`);
  assert(/^\/slots\?model=unsloth%2FQwen4%3AQ5$/.test(asked), 'asks for this model: ' + asked);
  assert(Date.now() - t0 >= 400, 'waited while busy');
  s1.close();

  // 1b. No slot list (older engine, or turned off): one short wait, then on.
  const s2 = await serve((req, res) => { res.statusCode = 404; res.end('no'); });
  const c2 = makeClient(`http://127.0.0.1:${s2.address().port}`);
  t0 = Date.now();
  assert.strictEqual(await c2.settle('m'), false);
  const waited = Date.now() - t0;
  assert(waited >= 900 && waited < 2500, `short wait without a slot list (${waited} ms)`);
  s2.close();

  // 2. A looping answer is stopped; the retry comes after settle.
  const quiet = console.log; console.log = () => {};
  const order = [];
  {
    const stored = []; let id = 0;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
    stored.push({ id: ++id, role: 'user', content: 'Tell me about bearings.', data: {} });
    const tools = { definitions: () => [], label: n => n, execute: async () => ({ ok: true, text: '' }) };
    let calls = 0;
    const llama = {
      settle: async () => { order.push('settle'); return true; },
      streamChat: async ({ signal, onEvent }) => {
        calls++; order.push('request ' + calls);
        if (calls === 1) {
          for (let i = 0; i < 200 && !signal.aborted; i++) onEvent({ type: 'text', text: 'the bearing turns and turns. ' });
          if (signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        }
        onEvent({ type: 'text', text: 'A bearing lets a shaft turn with little friction.' });
        return { content: 'A bearing lets a shaft turn with little friction.', thinking: '', toolCalls: [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 };
      },
    };
    await agent.run({ llama, store, tools, connectors: null, chatId: 'loop', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  }
  assert.deepStrictEqual(order, ['request 1', 'settle', 'request 2'], 'retry after settle: ' + order.join(', '));

  // 2b. 2.204: the same inside a step: the engine sends each piece of it, the loop is stopped long before the memory is full, and the step is
  // asked for again with the tools still there. A long table that does not repeat is let through.
  {
    const line = i => `ws.cell(row=${i}, column=2).value = 'a line of a longer program, ${'number '.repeat(8)}'\\n`, reqs = [], ran = []; let sent = 0;
    const s3 = await serve((req, res) => { if (/slots/.test(req.url)) { res.setHeader('Content-Type', 'application/json'); return res.end('[{"id":0,"is_processing":false}]'); }
      let b = ''; req.on('data', d => { b += d; }); req.on('end', async () => {
        reqs.push(JSON.parse(b)); const n = reqs.length; res.setHeader('Content-Type', 'text/event-stream'); let open = true; res.on('close', () => { open = false; });
        const ev = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`), args = t => ev({ tool_calls: [{ index: 0, function: { arguments: t } }] });
        if (n === 3) { ev({ content: 'It is done.' }, 'stop'); return res.end('data: [DONE]\n\n'); }
        ev({ tool_calls: [{ index: 0, id: 'c' + n, type: 'function', function: { name: 'run_it', arguments: '{"code":"' } }] });
        for (let i = 0; open && i < (n === 1 ? 4000 : 150); i++) { args(line(n === 1 ? i % 6 : i)); if (n === 1) sent++; if (i % 20 === 0) await new Promise(r => setTimeout(r, 1)); }
        if (open) { args('"}'); ev({}, 'tool_calls'); res.end('data: [DONE]\n\n'); } }); });
    const stored = [{ id: 1, role: 'user', content: 'Work out the hours.', data: {} }]; let id = 1;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
    const tools = { definitions: () => [{ type: 'function', function: { name: 'run_it', description: 'x', parameters: { type: 'object', properties: { code: { type: 'string' } } } } }], label: n => n, execute: async (n, a) => { ran.push(a.code.length); return { ok: true, text: 'fine', summary: 'ok' }; } };
    await agent.run({ llama: makeClient(`http://127.0.0.1:${s3.address().port}`), store, tools, connectors: null, chatId: 'step', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null }); s3.close(); s3.closeAllConnections();
    assert(sent < 400, `stopped early (${sent} lines sent)`); assert.strictEqual(ran.length, 1, 'the good step ran, the repeating one did not'); assert(ran[0] > 12000);
    assert(/run_it\) repeated the same text/.test(reqs[1].messages.pop().content) && reqs[1].tools.length, 'asked for the step again, with tools'); assert(!/repeated the same text/.test(JSON.stringify(reqs[2].messages))); assert(/It is done/.test(stored.pop().content));
  }

  // 2c. 2.204: the same refusal a third time, whatever numbers it was tried with, says so; two, or different ones, do not.
  for (const [text, want] of [[() => 'Error: a cut cannot be added to this part here', [false, false, true, true]], [i => `Error: ${['no such edge', 'no plane', 'bad size', 'no sketch'][i]}`, [false, false, false, false]]]) {
    const stored = [{ id: 1, role: 'user', content: 'Cut a slot in it.', data: {} }]; let id = 1, n = 0, ran = 0;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
    const tools = { definitions: () => [{ type: 'function', function: { name: 'cut_it', description: 'x', parameters: { type: 'object', properties: { depth: { type: 'number' } } } } }], label: x => x, execute: async () => ({ ok: false, text: text(ran++), summary: 'refused' }) };
    const llama = { streamChat: async ({ onEvent }) => { n++; const base = { thinking: '', stats: {}, requestChars: 1, promptTokens: 1 }; if (n <= 4) return { ...base, content: '', toolCalls: [{ id: 'k' + n, name: 'cut_it', arguments: `{"depth":${n}}` }], finishReason: 'tool_calls' }; onEvent({ type: 'text', text: 'It cannot be cut.' }); return { ...base, content: 'It cannot be cut.', toolCalls: [], finishReason: 'stop' }; } };
    await agent.run({ llama, store, tools, connectors: null, chatId: 'cut', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
    assert.deepStrictEqual(stored.filter(r => r.role === 'tool').map(r => /the same answer for the [34]/.test(r.content)), want);
  }

  // 3. Characters per token are learned only from requests without pictures.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't55-'));
  ctx.configure(dir);
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  {
    const stored = []; let id = 0;
    const store = { messages: () => stored, addMessage: (c, role, content, data) => { stored.push({ id: ++id, role, content, data: data || {} }); return id; }, getChat: () => null };
    stored.push({ id: ++id, role: 'user', content: 'Look at the part.', data: {} });
    const def = n => ({ type: 'function', function: { name: n, description: 'x', parameters: { type: 'object', properties: {} } } });
    const tools = { definitions: () => [def('view_part')], label: n => n, execute: async () => ({ ok: true, text: 'Drew the part. The picture follows.', summary: 'ok', picture: PNG, image: PNG }) };
    let n = 0;
    const llama = { streamChat: async ({ messages }) => {
      n++;
      const pic = messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
      // text-only rounds: 3 characters a token; picture rounds would say ~1.5 (the picture's tokens have no characters)
      const calls = n <= 2 ? [{ id: 'v' + n, name: 'view_part', arguments: '{}' }] : [];
      return { content: calls.length ? 'Looking.' : 'It is a plate.', thinking: '', toolCalls: calls, finishReason: 'stop', stats: {}, requestChars: 30000, promptTokens: pic ? 20000 : 10000 };
    } };
    await agent.run({ llama, store, tools, connectors: null, chatId: 'pic', model: 'pm', signal: new AbortController().signal, emit: () => {},
      dataUrl: () => 'data:image/png;base64,' + PNG.toString('base64'), saveImage: () => ({ id: 'img' }) });
    const sentPictures = stored.some(r => r.role === 'tool' && r.data && r.data.images && r.data.images.length);
    assert(sentPictures, 'the test sent pictures');
  }
  const cpt = ctx.info('pm').cpt;
  assert(Math.abs(cpt - 3) < 0.01, `learned from text-only rounds only: ${cpt}`);
  console.log = quiet;
  console.log('T55 RE-READ TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
