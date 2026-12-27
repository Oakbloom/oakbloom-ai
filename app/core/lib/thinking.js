// Oakbloom Core - how much a model thinks (2.20.4).
//
// The choice is made per chat and works for any model: Oakbloom keeps no list of model names. The engine
// reports, for a loaded model, which thinking levels the model's own chat template accepts
// (chat_template_caps.reasoning_effort_levels in /props, ordered from least to most), and Oakbloom
// remembers that per model on disk, because the engine only knows it while the model is loaded.
//
//   default  send nothing: the model thinks as its makers set it up
//   less     the model's lowest level   (Qwen4: low)
//   more     the model's highest level  (Qwen4: xhigh)
//   off      no thinking; the engine turns it off for any model that can stop. A model that always thinks (2.117, Muse
//            Glimmer 1.5) gets its lowest level instead: sent "none", the engine left it at its own setting, its highest.
'use strict';
const fs = require('fs');

const OFF_NAMES = new Set(['none', 'off']);
let file = null;
let known = {};   // model id -> { levels: [...], canThink: bool|null, at }

function configure(cacheFile) {
  file = cacheFile;
  try { known = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { known = {}; }
}
function save() { if (file) try { require('./safefile').write(file, JSON.stringify(known, null, 1)); } catch { /* best effort */ } }

// The levels a model offers for Less and More (the names that only mean "off" are not levels).
const usable = levels => (levels || []).filter(l => !OFF_NAMES.has(l));

// What the window needs to show the control for one model.
function info(model) {
  const k = known[model];
  if (!k) return { known: false, canThink: null, less: null, more: null };
  const lv = usable(k.levels);
  return { known: true, canThink: k.canThink, less: lv.length > 1 ? lv[0] : null, more: lv.length > 1 ? lv[lv.length - 1] : null, always: !!alwaysThinks(model) };
}
// The lowest level of a model whose chat template has levels but no way to stop thinking; '' for every other model.
function alwaysThinks(model) {
  const k = known[model];
  return k && k.noSwitch === true && !(k.levels || []).some(l => OFF_NAMES.has(l)) ? usable(k.levels)[0] || '' : '';
}
function all() { const out = {}; for (const id of Object.keys(known)) out[id] = info(id); return out; }

// Read what the engine says about a loaded model (never loads it). Returns true when something was learned.
async function learn(llama, model) {
  const p = await llama.props(model).catch(() => null);
  if (!p || !p.chat_template_caps) return false;
  const caps = p.chat_template_caps;
  const levels = Array.isArray(caps.reasoning_effort_levels) ? caps.reasoning_effort_levels.map(String) : [];
  const tmpl = String(p.chat_template || '');
  const old = known[model] || {};
  // A template that mentions thinking can think; one that never does keeps what was seen in its answers.
  const saysThink = caps.supports_reasoning_effort === true || levels.length > 0 || /enable_thinking|reasoning|<think|thinking/i.test(tmpl);
  const noSwitch = levels.length > 0 && !/enable_thinking/.test(tmpl);
  known[model] = { levels, canThink: saysThink ? true : (old.canThink === true ? true : false), noSwitch, at: new Date().toISOString() };
  save();
  return true;
}

// An answer that came with thinking proves that the model can think, whatever its template looks like.
function sawThinking(model) {
  const k = known[model] || (known[model] = { levels: [], canThink: null });
  if (k.canThink !== true) { k.canThink = true; k.at = new Date().toISOString(); save(); }
}

// The fields to add to a chat request for this choice; undefined = send nothing (the model's default).
function requestFields(choice, model) {
  if (choice === 'off') { const least = alwaysThinks(model); return least ? { reasoning_effort: least } : { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } }; }
  if (choice !== 'less' && choice !== 'more') return undefined;
  const i = info(model);
  const level = choice === 'less' ? i.less : i.more;
  return level ? { reasoning_effort: level } : undefined;   // a model without levels: its default
}

// For Oakbloom's own short jobs (titles, summaries, notes): no thinking, or as little as the model can with room for it.
const THINK_ROOM = 500;
const quick = (model, max) => ({ ...requestFields('off', model), max_tokens: max + (alwaysThinks(model) ? THINK_ROOM : 0) });

module.exports = { configure, info, all, learn, sawThinking, requestFields, alwaysThinks, quick, off: model => requestFields('off', model) };
