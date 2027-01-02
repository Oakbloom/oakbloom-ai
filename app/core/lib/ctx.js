// Oakbloom Core - how much a model can read at once (2.24.1). Characters are only a rough stand-in for
// tokens: Swedish Wikipedia text with lists came to ~2.5 characters a token and overflowed Gemma 12B's 32,768
// tokens. So the Core learns, per model, its real context size (n_ctx, from the engine) and how many
// characters make a token (from the token counts the engine reports for every request), and sizes the chat
// history from that. Kept in data/model-ctx.json.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_CTX = 32768;    // the size Oakbloom's presets use; the real one is learned
const DEFAULT_CPT = 2.6;      // characters per token when nothing is known yet (careful: dense text)
const MIN_SHARE = 0.20;       // of the context, at least, for the chat history
const PROMPT_SHARE = 0.75;    // of the context for what is sent; the rest for thinking and the answer (0.68 until 2.46)
const LARGE_SHARE = 0.85;     // the same with a context the user made larger: what is left (19,600 tokens of 131,072) is still more than at 65,536
let file = null, known = {}, large = () => false, more = () => false;

// isLarge(model): the user gave this model a larger context than Oakbloom's own (2.225, setup.LARGE_CTX). canGrow(model): Setup offers one and it is
// not chosen; said where a chat does not fit.
function configure(dataDir, isLarge, canGrow) {
  if (isLarge) large = isLarge;
  if (canGrow) more = canGrow;
  file = path.join(dataDir, 'model-ctx.json');
  try { known = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { known = {}; }
}
function save() { if (!file) return; try { require('./safefile').write(file, JSON.stringify(known, null, 1)); } catch {} }
const entry = model => (known[model] = known[model] || {});

function info(model) {
  const k = known[model] || {};
  return { nCtx: k.nCtx || DEFAULT_CTX, cpt: k.cpt || DEFAULT_CPT, learned: !!(k.nCtx && k.cpt) };
}

// The size the engine has told, 0 when it never has.
const told = model => (known[model] || {}).nCtx || 0;

// Setup changed the size: counted with from now on, until the engine has loaded the model and tells its own.
function expect(model, nCtx) { entry(model).nCtx = nCtx; save(); }

const hint = model => (more(model) ? ' This model can also be given a larger context: Setup → Model, "Context size".' : '');

// After a request: chars sent vs the prompt tokens the engine counted. Smoothed, and leaning to the denser
// side so one airy chat does not make the next dense one overflow.
function learnUsage(model, chars, promptTokens) {
  if (!model || !(promptTokens > 200) || !(chars > 500)) return;
  const r = Math.min(6, Math.max(1.2, chars / promptTokens));
  const e = entry(model);
  e.cpt = e.cpt ? +(r < e.cpt ? r : e.cpt * 0.8 + r * 0.2).toFixed(3) : +r.toFixed(3);
  save();
}
// The engine said no: it tells both its context size and how many tokens the request had.
function learnOverflow(model, chars, promptTokens, nCtx) {
  const e = entry(model);
  if (nCtx > 0) e.nCtx = nCtx;
  if (promptTokens > 0 && chars > 0) e.cpt = +Math.min(e.cpt || 99, chars / promptTokens).toFixed(3);
  save();
}
// The engine's /props for a loaded model (never loads one) gives its context size.
async function learnProps(llama, model) {
  const p = await llama.props(model).catch(() => null);
  const n = p && ((p.default_generation_settings && p.default_generation_settings.n_ctx) || p.n_ctx);
  if (n > 0 && entry(model).nCtx !== n) { entry(model).nCtx = n; save(); }
  return n > 0;
}

// How many characters of chat history fit, after the instructions and tool descriptions (overheadChars),
// never more than cap (the older fixed budgets), except with
// a context the user made larger: that is asked for to keep more of a long job, so all of its share is used (2.225).
function historyChars(model, overheadChars, cap) {
  const { nCtx, cpt } = info(model);
  const room = Math.floor(nCtx * (large(model) ? LARGE_SHARE : PROMPT_SHARE) * cpt) - overheadChars;
  // 2.47: never less than a fifth of the model's memory for the chat itself. The old floor of 6,000 characters was reached
  // whenever the instructions and tools alone took two thirds of the memory, and the model then worked from scraps.
  return Math.max(Math.floor(nCtx * MIN_SHARE * cpt), large(model) ? room : Math.min(cap, room));
}

// "request (35419 tokens) exceeds the available context size (32768 tokens)"
function isOverflow(e) {
  return !!e && (e.type === 'exceed_context_size_error' || /exceed_context_size|exceeds the available context size|context size has been exceeded|context length/i.test(String(e.message)));
}

module.exports = { configure, isLarge: m => large(m), expect, hint, info, told, learnUsage, learnOverflow, learnProps, historyChars, isOverflow, DEFAULT_CTX };
