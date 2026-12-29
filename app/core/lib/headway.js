// Oakbloom Core - does a job with files and commands get anywhere? (2.194) An answer had 14 steps, whatever they brought. Now one
// that gets somewhere goes on by itself, EVERY steps at a time and MOST in all, and one that goes in circles is asked to finish.
// Nothing here is sent to the model.
//   A step that gets somewhere: what was written or changed was then run or opened and works; a command that made files; a change to
//   the computer that the user allowed; a new file, as long as the last thing that was tried worked.
//   Not one: looking around, installing things, reading, and the next script while the last one still fails.
'use strict';
const path = require('node:path');
const readonly = require('./readonly');
const EVERY = 6, MOST = 40, SAME = 5, HELD = 3;
const INSTALLS = /\b(pip3?|uv|npm|pnpm|yarn|conda|dnf5?|apt(-get)?|flatpak|winget|cargo|gem)\b[^\n;&|]*\b(install|add|i|ci|update|upgrade)\b/i;
const onlyLooks = c => { try { return readonly.onlyLooks(c, path.sep); } catch { return false; } };
// The last line of a failure, without its numbers: the same mistake looks the same.
const errorOf = r => `${r.name} ${(String(r.text || '').split('\n').map(l => l.trim()).filter(l => l && !/^\[|^\(/.test(l)).pop() || '').slice(0, 200).replace(/\d+(\.\d+)?/g, '#')}`;

function make() {
  const s = { at: -99, changed: false, trouble: false, files: new Set(), results: new Set(), errors: new Map(), circles: false, again: 0 };
  const good = step => { s.at = step; s.changed = false; s.trouble = false; s.errors.clear(); };
  function one(step, r) {
    if (r.notWritten) return;                                        // a no from the user, or a step that was not run
    const a = r.args || {}, ok = r.ok !== false, cmd = String(a.command || '');
    if (/^run_/.test(r.name) && (r.setup || (cmd && onlyLooks(cmd)))) return;      // looked around, or a program came onto the computer
    if (r.name === 'look_at_page') { if (!ok) return; if (r.bad) s.trouble = true; else if (s.changed) good(step); return; }
    if (!ok) {
      if (!/^(run_|write_file|edit_file|create_document)/.test(r.name)) return;
      if (/^run_/.test(r.name)) s.trouble = true;
      const k = errorOf(r), n = (s.errors.get(k) || 0) + 1; s.errors.set(k, n); if (n >= SAME) s.circles = true;
      return;
    }
    if (/^(write_file|edit_file|create_document)$/.test(r.name)) {
      const f = String(a.path || ''), fresh = !s.files.has(f); s.files.add(f); s.changed = true;
      if (fresh && !s.trouble) s.at = step;
      return;
    }
    if (!/^run_/.test(r.name)) return;
    if (INSTALLS.test(cmd)) return;
    // The command alone: its result has times and new names in it (seen: the same loop four times, each called a step that got somewhere).
    const { why, timeout_seconds, ...what } = a, k = JSON.stringify(what), again = s.results.has(k); s.results.add(k);
    if (/^\[?This went wrong: /m.test(String(r.text || ''))) return;              // names or files that came out wrong (lib/wayback.js)
    if (s.changed || (!again && (r.made || r.onComputer))) good(step);
  }
  return {
    round(step, results) { for (const r of results) one(step, r); },
    get circles() { return s.circles; },
    get repeats() { return s.again >= HELD; },
    again: () => { if (++s.again >= HELD) s.circles = true; },   // 2.204: a step held back because it was done twice already
    // Steps still to be given at the limit: EVERY when one of the last EVERY steps got somewhere, never beyond MOST.
    more: (step, limit) => (!s.circles && step - s.at < EVERY && limit + EVERY <= MOST ? EVERY : 0),
  };
}
module.exports = { errorOf, make, onlyLooks, EVERY, MOST, SAME };
