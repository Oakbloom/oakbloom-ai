// Oakbloom Core - talks to the engine's OpenAI-compatible API (llama.cpp in router mode).
'use strict';

// 2.100: "X of Y GB in use" when less than 6 % (at most 2 GiB) of the memory is free, else ''. OAK_TEST_FREEMEM: tests.
function memoryFull() {
  const os = require('os'), total = os.totalmem(), free = process.env.OAK_TEST_FREEMEM ? Number(process.env.OAK_TEST_FREEMEM) : os.freemem();
  if (!total || free > Math.min(0.06 * total, 2 * 1024 ** 3)) return '';
  const gb = b => (b / 1e9).toFixed(1);
  return `${gb(total - free)} of ${gb(total)} GB in use`;
}

const STALL_MS = +process.env.OAK_STALL_MS || 90000;              // 2.39: silence after the model started writing
const STALL_FIRST_MS = +process.env.OAK_STALL_FIRST_MS || 600000; // silence before its first word (reading a long chat)
// 2.203: while it reads, the engine is heard from once per batch of 2,048 tokens. At 17 tokens a second (a computer without a
// graphics card) that is two minutes, and a healthy engine was stopped. So the limit follows the speed it has read with; not
// known yet: 5 minutes.
const BATCH = 2048;
const readingLimit = speed => (process.env.OAK_STALL_MS ? STALL_MS : speed ? Math.min(STALL_FIRST_MS, Math.max(STALL_MS, 2000 * BATCH / speed)) : 300000);

// Characters of what is sent (text only: pictures are a few hundred tokens whatever their data URL's length),
// to learn how many characters make a token for each model (2.24.1).
function charsOf(messages, tools) {
  let n = tools && tools.length ? JSON.stringify(tools).length : 0;
  for (const m of messages || []) {
    if (typeof m.content === 'string') n += m.content.length;
    else if (Array.isArray(m.content)) for (const p of m.content) n += p.type === 'text' ? String(p.text || '').length : 0;
    if (m.tool_calls) n += JSON.stringify(m.tool_calls).length;
  }
  return n;
}

function makeClient(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  let readSpeed = 0;                       // tokens a second, the last time it read 32 or more

  async function models() {
    const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`The engine answered HTTP ${r.status}`);
    const j = await r.json();
    // Llama's own app reads the router list (/models), which also says whether a model can be removed.
    const removable = new Map();
    try {
      const rr = await fetch(`${base}/models`, { signal: AbortSignal.timeout(5000) });
      if (rr.ok) for (const m of ((await rr.json()).data || [])) if (typeof m.can_remove === 'boolean') removable.set(m.id, m.can_remove);
    } catch { /* older engines: unknown */ }
    return (j.data || []).map(m => {
      const known = typeof m.can_remove === 'boolean' ? m.can_remove : removable.get(m.id);
      const outputs = m.architecture && Array.isArray(m.architecture.output_modalities) ? m.architecture.output_modalities : null;
      return { id: m.id, state: (m.status && m.status.value) || null, canRemove: known === undefined ? null : known,   // null = unknown, let Llama decide
        outputsText: outputs ? outputs.includes('text') : null };
    });
  }

  // What the engine says about one model (its chat template and what that template can do). Only for a
  // model that is loaded already: autoload=false, so asking never loads a model.
  async function props(model) {
    const r = await fetch(`${base}/props?model=${encodeURIComponent(model)}&autoload=false`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return r.json();
  }

  // How many tokens the engine has written in the request it works on, or null when it does not say.
  async function written(model) {
    try {
      const r = await fetch(`${base}/slots${model ? `?model=${encodeURIComponent(model)}` : ''}`, { signal: AbortSignal.timeout(3000) }), j = r.ok ? await r.json() : null, s = Array.isArray(j) && j.find(x => x && x.is_processing);
      const t = s && (Array.isArray(s.next_token) ? s.next_token[0] : s.next_token); return t && Number.isFinite(t.n_decoded) ? t.n_decoded : null;
    } catch { return null; }
  }

  // One streamed model call. Calls onEvent({type:'text'|'thinking'|'speed', ...}) while it runs and
  // resolves to { content, thinking, toolCalls, finishReason, stats }.
  async function streamChat({ model, messages, tools, signal, onEvent, extra }) {
    // return_progress (2.39.1): llama.cpp reports its reading progress, so a hang while reading is noticed quickly too.
    const body = { model, messages, stream: true, stream_options: { include_usage: true }, return_progress: true, ...(extra || {}) };
    if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }

    // 2.39: a hung engine (seen when a graphics driver stops responding) keeps the connection open and sends nothing.
    // Once it has started writing, a minute and a half of silence ends the call; before the first word it may
    // still be reading a long chat, so that wait is much longer.
    let first = null, reading = false;
    const stall = new AbortController();
    let stallTimer = null, stalled = false;
    let limit = 0, unread = 0, over = false;
    const arm = ms => { limit = ms; clearTimeout(stallTimer); const t = stallTimer = setTimeout(async () => {
      // 2.204: nothing comes, but is the engine writing? It holds back a tool call that it cannot make sense of (seen: 3,776 tokens written
      // evenly while the user read that the graphics driver may be stuck). Then once more as long, and after that it is a step that could not be read.
      const n = await written(model); let writes = false;
      if (n !== null && t === stallTimer && !over) { await new Promise(r => setTimeout(r, Math.min(1500, ms / 3))); const m = await written(model); writes = m !== null && m > n; }
      if (t !== stallTimer || over) return;                  // something came in the meantime
      if (writes && ++unread < 2) return arm(ms);
      stalled = true; stall.abort();
    }, ms); };
    arm(STALL_FIRST_MS);
    const both = signal ? AbortSignal.any([signal, stall.signal]) : stall.signal;
    const stalledError = () => {
      const secs = Math.round(limit / 1000);
      if (unread > 1) return Object.assign(new Error(`Failed to parse tool call: the engine wrote for ${2 * secs} seconds and nothing of it could be read`), { unread: true });
      // 2.100: with the memory full, Windows moves the model to the disk and the engine crawls; that is not the graphics
      // driver (seen on an 8 GB / 32 GB laptop with QuickSurface open: 96 % memory, 494 tokens read in 71 s).
      const mem = memoryFull();
      const e = new Error(mem
        ? `The engine went silent for ${secs} seconds and was stopped: the computer's memory is full (${mem}). Close other programs, especially big ones like CAD programs, and try again.`
        : `The engine went silent for ${secs} seconds and was stopped. Try again; if it happens again, restart the computer (the graphics driver may be stuck).`);
      e.stalled = true; e.memoryFull = !!mem; return e;
    };
    let r;
    try {
      // 2.207: Node's own fetch gives up after 5 minutes without an answer, long before our limit (seen: a model that took more than 5
      // minutes from a slow disk ended in "fetch failed"). The engine goes on loading, so the question is asked again until our limit is up.
      for (;;) {
        try {
          r = await fetch(`${base}/v1/chat/completions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: both,
          });
          break;
        } catch (e) { if (both.aborted || !(e && e.cause && e.cause.code === 'UND_ERR_HEADERS_TIMEOUT')) throw e; console.log('[engine] no answer for 5 minutes (a slow disk?): asked again'); }
      }
    } catch (e) { over = true; clearTimeout(stallTimer); throw stalled ? Object.assign(stalledError(), { stalled: true }) : e; }
    if (!r.ok || !r.body) {
      over = true; clearTimeout(stallTimer);
      const text = await r.text().catch(() => '');
      // The engine's own words instead of its JSON (2.24.1), with its numbers kept for the Core.
      let j = null; try { j = JSON.parse(text).error || null; } catch {}
      const err = new Error(j && j.message ? String(j.message) : `The engine answered HTTP ${r.status}: ${text.slice(0, 300)}`);
      err.status = r.status;
      if (j) { err.type = j.type; err.nCtx = j.n_ctx; err.nPrompt = j.n_prompt_tokens; }
      err.requestChars = charsOf(messages, tools);
      throw err;
    }

    const started = Date.now();
    let tokens = 0, lastSpeed = 0;
    let content = '', thinking = '', finishReason = null, timings = null, usage = null, done = false;
    const calls = [];   // accumulated by index

    const decoder = new TextDecoder();
    let buf = '';
    try {
    for await (const chunk of r.body) {
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;   // also skips the engine's keep-alive pings, which come even when it is stuck
        // Only real data counts as a sign of life. Once the engine reports reading progress or writes, the short limit applies.
        unread = 0; arm(first !== null ? STALL_MS : reading ? readingLimit(readSpeed) : STALL_FIRST_MS);
        const data = line.slice(5).trim();
        if (data === '[DONE]') { done = true; continue; }
        if (!data) continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(j.error.message || String(j.error));
        if (j.prompt_progress && !reading) { reading = true; arm(readingLimit(readSpeed)); }
        if (j.timings) { timings = j.timings; if (timings.prompt_n >= 32 && timings.prompt_per_second > 0) readSpeed = timings.prompt_per_second; }
        if (j.usage) usage = j.usage;
        const choice = j.choices && j.choices[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const d = choice.delta || {};

        let counted = false;
        if (d.content) { content += d.content; onEvent({ type: 'text', text: d.content }); counted = true; }
        const th = d.reasoning_content || d.reasoning;
        if (th) { thinking += th; onEvent({ type: 'thinking', text: th }); counted = true; }
        if (Array.isArray(d.tool_calls)) {
          for (const tc of d.tool_calls) {
            const i = typeof tc.index === 'number' ? tc.index : calls.length;
            const c = calls[i] || (calls[i] = { id: '', name: '', arguments: '' });
            if (tc.id) c.id = tc.id;
            if (tc.function && tc.function.name) c.name += tc.function.name;
            if (tc.function && tc.function.arguments) { c.arguments += tc.function.arguments; onEvent({ type: 'step', name: c.name, text: tc.function.arguments }); }
          }
          counted = true;
        }
        if (counted) {
          if (first === null) { first = Date.now(); arm(STALL_MS); }
          tokens++;
          const secs = (Date.now() - first) / 1000;
          if (secs > 0.5 && Date.now() - lastSpeed > 700) {
            lastSpeed = Date.now();
            onEvent({ type: 'speed', tokensPerSecond: +(tokens / secs).toFixed(1), tokens });
          }
        }
      }
    }
    } catch (e) { throw stalled ? Object.assign(stalledError(), { stalled: true }) : e; }
    finally { over = true; clearTimeout(stallTimer); }

    // 2.38: the engine died in the middle (e.g. the graphics driver reset): the stream just ends. Not a finished answer.
    if (!done && !finishReason && !(signal && signal.aborted)) {
      const e = new Error('The engine stopped in the middle of the answer (connection terminated).');
      e.partial = true; throw e;
    }
    const toolCalls = calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${Date.now()}_${i}`, name: c.name, arguments: c.arguments }));
    const stats = timings && timings.predicted_n ? {
      tokensPerSecond: +(timings.predicted_per_second || 0).toFixed(1), wrote: timings.predicted_n,
      read: timings.prompt_n || 0, readSeconds: +((timings.prompt_ms || 0) / 1000).toFixed(1),
      // 2.64: how much of the request the engine took from its saved copy instead of reading it (for the [speed] log only).
      ...(timings.cache_n != null ? { cached: timings.cache_n } : {}),
      ...(timings.draft_n ? { guessed: timings.draft_n, guessedRight: timings.draft_n_accepted || 0 } : {}),
    } : { tokensPerSecond: first ? +(tokens / Math.max((Date.now() - first) / 1000, 0.001)).toFixed(1) : 0, wrote: tokens, read: 0, readSeconds: 0 };
    stats.seconds = +((Date.now() - started) / 1000).toFixed(1);
    const promptTokens = (usage && usage.prompt_tokens) || (timings && timings.cache_n != null && timings.prompt_n != null ? timings.cache_n + timings.prompt_n : 0);
    return { content, thinking, toolCalls, finishReason, stats, promptTokens, requestChars: charsOf(messages, tools) };
  }

  // 2.55: after Oakbloom itself stopped a request (long thinking, a loop), wait until the engine has really let go of it.
  // Seen on a test PC: the retry arrived 0.4 ms before the engine cancelled the old request, so it got another, empty slot,
  // could not load its saved copy of the chat (no free room), and read all 12,655 tokens again (53 s).
  async function settle(model, maxMs = 5000) {
    const until = Date.now() + maxMs;
    await new Promise(r => setTimeout(r, 150));
    while (Date.now() < until) {
      let busy = null;
      try {
        const r = await fetch(`${base}/slots${model ? `?model=${encodeURIComponent(model)}` : ''}`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) { const j = await r.json(); if (Array.isArray(j)) busy = j.some(x => x && x.is_processing); }
      } catch { /* no slot list: fall back to a short wait */ }
      if (busy === null) { await new Promise(r => setTimeout(r, 850)); return false; }
      if (!busy) return true;
      await new Promise(r => setTimeout(r, 150));
    }
    return false;
  }

  // 2.70: keeps a loaded model from going to sleep (the engine runs with --sleep-idle-seconds 300) while Oakbloom itself
  // works between two model calls, e.g. building a scanned part for 6 minutes. Checked on the test PC (round 270, llama
  // b12970): only GET /slots?model= restarts the idle timer (/health, /props, /v1/models, /models do not); it answers in
  // about 2 ms and keeps the cached chat. It also wakes or loads a model, so it is sent only while such work runs.
  async function keepAwake(model) {
    try { await fetch(`${base}/slots?model=${encodeURIComponent(model)}`, { signal: AbortSignal.timeout(3000) }); } catch {}
  }
  return { models, props, streamChat, settle, keepAwake };
}

module.exports = { memoryFull, makeClient, readingLimit };
