// Oakbloom Core - long chats (2.21): when a chat no longer fits the model's context, the model writes a summary
// of its earlier part. The summary goes into the system prompt in place of those messages, so the model keeps the
// gist of the whole chat instead of silently losing its start. The user still sees every message.
'use strict';
const { toModelMessages } = require('./agent');
const { quick } = require('./thinking');

const START_AT = 0.85;   // summarize when the history is over 85 % of the budget…
const START_LARGE = 0.95; // …later with a context the user made larger (2.225): a long job is then worth keeping word for word
const KEEP = 0.4;        // …and keep the newest ~40 % of the budget as real messages
const CHUNK = 30000;     // chars of old chat per summary call (fits a 32k-token context with room to write)
const MAX_WORDS = 900;

const sizeOf = msgs => msgs.reduce((n, m) => n + (Array.isArray(m.content)
  ? m.content.reduce((k, p) => k + (p.type === 'text' ? p.text.length : 6000), 0) : (m.content || '').length) + JSON.stringify(m.tool_calls || '').length, 0);

// One row as plain transcript text (thinking left out, tool results short: their gist is in the answers).
function line(r) {
  const d = r.data || {};
  const cut = (t, n) => { t = String(t || '').trim(); return t.length > n ? t.slice(0, n * 0.7) + ' […] ' + t.slice(-n * 0.3) : t; };
  if (r.role === 'user' && d.hidden) return '(The user pressed Continue and the answer went on.)';
  if (r.role === 'user') {
    const extra = [...(d.files || []).map(f => `[attached file: ${f.name}]`), ...((d.images || []).length ? [`[${d.images.length} image(s)]`] : [])].join(' ');
    return `USER: ${cut(r.content, 6000)}${extra ? ' ' + extra : ''}`;
  }
  if (r.role === 'assistant') {
    const calls = (d.toolCalls || []).map(c => `${c.name}(${cut(c.arguments, 200)})`).join(', ');
    const text = cut(r.content, 5000);
    return text || calls ? `ASSISTANT: ${text}${calls ? `${text ? ' ' : ''}[used tools: ${calls}]` : ''}` : '';
  }
  if (r.role === 'tool') return `TOOL RESULT (${d.name || 'tool'}${d.summary ? `: ${d.summary}` : ''}): ${cut(r.content, 400)}`;
  if (r.role === 'error') return `(An answer failed: ${cut(r.content, 200)})`;
  return '';
}

// Which rows to summarize: everything before the newest user message that still leaves ~KEEP of the budget
// as real messages. Returns the id of the last row to summarize, or 0 when nothing can be cut.
function cutPoint(rows, budget, dataUrl, wide) {
  const users = rows.map((r, i) => (r.role === 'user' && !(r.data && r.data.hidden) ? i : -1)).filter(i => i > 0);
  for (const i of users) {
    const rest = toModelMessages(rows.slice(i), dataUrl, { budget: Infinity, wide });
    if (sizeOf(rest) <= budget * KEEP) return rows[i - 1].id;
  }
  // Even the latest exchange alone is big: summarize everything before the latest user message.
  return users.length ? rows[users[users.length - 1] - 1].id : 0;
}

async function ask(llama, model, previous, transcript, signal) {
  let out = '';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 180000);
  const stop = () => ctl.abort();
  signal && signal.addEventListener('abort', stop, { once: true });
  try {
    await llama.streamChat({
      model, signal: ctl.signal,
      messages: [
        { role: 'system', content: 'You write the summary of the earlier part of a long chat between a user and an AI assistant, so that the assistant can continue the chat without seeing those messages. ' +
          `Write at most ${MAX_WORDS} words, in the language the user writes in. Keep what matters later: the user's goals and requests, facts they gave about themselves and their situation, ` +
          'decisions and conclusions, important numbers, names, links and file names, what the assistant made or promised, and open questions. Leave out small talk and long explanations. ' +
          'Use short Markdown bullet points under a few headings. Write only the summary, with no introduction.' },
        { role: 'user', content: (previous ? `Summary of the chat so far:\n${previous}\n\nThe chat continued like this; write one updated summary that covers both:\n` : 'The chat:\n') + transcript },
      ],
      extra: { ...quick(model, 1800), temperature: 0.2 },
      onEvent: ev => { if (ev.type === 'text') out += ev.text; },
    });
  } finally { clearTimeout(timer); signal && signal.removeEventListener('abort', stop); }
  if (signal && signal.aborted) throw new Error('stopped');
  out = out.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (out.length < 40) throw new Error('the summary came back empty');
  return out.slice(0, 12000);
}

// Makes or extends the chat's summary when its messages no longer fit. Returns true when it wrote one.
// On any problem it gives up quietly: the older behaviour (oldest messages left out) still applies.
async function ensure({ llama, store, chatId, model, budget, dataUrl, emit, signal, chunkChars = CHUNK }) {
  const chat = store.getChat(chatId);
  if (!chat) return false;
  const upto = chat.summary ? chat.summary_upto : 0;
  const rows = store.messages(chatId).filter(r => r.id > upto);
  const wide = require('./ctx').isLarge(model), all = toModelMessages(rows, dataUrl, { budget: Infinity, wide });
  const room = budget - (chat.summary ? chat.summary.length : 0);
  if (sizeOf(all) <= room * (wide ? START_LARGE : START_AT)) return false;
  const until = cutPoint(rows, budget, dataUrl, wide);
  if (!until) return false;
  const old = rows.filter(r => r.id <= until).map(line).filter(Boolean);
  if (!old.length) return false;
  emit({ type: 'status', text: 'This chat is long. Summarizing its earlier part so the model keeps it in mind…' });
  const t0 = Date.now();
  try {
    let summary = chat.summary || '';
    let chunk = [];
    let n = 0;
    for (const l of [...old, null]) {
      if (l !== null && (n + l.length <= chunkChars || !chunk.length)) { chunk.push(l.slice(0, chunkChars)); n += Math.min(l.length, chunkChars); continue; }
      summary = await ask(llama, model, summary, chunk.join('\n\n'), signal);
      chunk = l === null ? [] : [l]; n = l === null ? 0 : l.length;
    }
    store.setSummary(chatId, summary, until);
    console.log(`[summary] chat ${chatId}: ${old.length} rows up to #${until} -> ${summary.length} chars in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    emit({ type: 'summary', upto: until, summary });
    return true;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    console.error('[summary] failed:', e.message);
    emit({ type: 'status', text: '' });
    return false;
  }
}

// 2.46 (idea from the Pi agent: compaction in the middle of a run, with a fixed form). A long job inside ONE answer
// (scan-to-CAD: dozens of tool steps) fills the context before the answer ends, and the between-messages summary above
// never runs. Then the earlier steps of this answer are written down as notes in a fixed form, keeping every value,
// and the model gets the notes instead of those steps. Returns the notes text, or null on any problem.
const JOB_WORDS = 300;   // short: each note is a model call (36-121 s on the test PC)
async function jobNotes({ llama, model, request, previous, rows, signal }) {
  const cut = (t, n) => { t = String(t || '').trim(); return t.length > n ? t.slice(0, n * 0.7) + ' […] ' + t.slice(-n * 0.3) : t; };
  const steps = rows.map(r => {
    const d = r.data || {};
    if (r.role === 'assistant') {
      const calls = (d.toolCalls || []).map(c => `${c.name}(${cut(c.arguments, 300)})`).join(', ');
      const text = cut(r.content, 2000);
      return text || calls ? `ASSISTANT: ${text}${calls ? `${text ? ' ' : ''}[called: ${calls}]` : ''}` : '';
    }
    if (r.role === 'tool') return `RESULT of ${d.name || 'tool'}${d.ok === false ? ' (failed)' : ''}: ${cut(r.content, 2000)}`;
    return '';
  }).filter(Boolean);
  let transcript = steps.join('\n\n');
  if (transcript.length > 40000) transcript = transcript.slice(0, 26000) + '\n[…]\n' + transcript.slice(-14000);
  let out = '';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 180000);
  const stop = () => ctl.abort();
  signal && signal.addEventListener('abort', stop, { once: true });
  try {
    await llama.streamChat({
      model, signal: ctl.signal,
      messages: [
        { role: 'system', content: 'You write working notes for an AI assistant that is in the middle of a task with tools, so it can go on without seeing its earlier steps. ' +
          `Write at most ${JOB_WORDS} words, in English, in exactly this form:\n` +
          '## Goal\n(what the user asked for, one or two lines)\n## Done\n- (each step that worked, briefly)\n## Values found\n- (EVERY number, size, position, count, name, path and file name found so far, exactly as found, with what it is; also what was looked for and NOT found)\n' +
          '## Did not work\n- (failed steps and why, so they are not repeated)\n## Next steps\n1. (what is left to do, in order)\n' +
          'Never round or change a value. Write only the notes.' },
        { role: 'user', content: `The user's request:\n${cut(request, 3000)}\n\n` + (previous ? `Notes so far:\n${previous}\n\nThe steps after those notes (write one set of notes that covers both):\n` : 'The steps so far:\n') + transcript },
      ],
      extra: { ...quick(model, 1000), temperature: 0.2 },
      onEvent: ev => { if (ev.type === 'text') out += ev.text; },
    });
  } catch (e) {
    if (signal && signal.aborted) throw e;
    console.error('[notes] failed:', e.message); return null;
  } finally { clearTimeout(timer); signal && signal.removeEventListener('abort', stop); }
  out = out.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return out.length >= 40 ? out.slice(0, 6000) : null;
}

module.exports = { ensure, line, cutPoint, jobNotes };
