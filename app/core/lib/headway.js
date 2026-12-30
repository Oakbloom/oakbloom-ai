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
// 2.210: "make the holes 6 mm" in a later message, and the model builds the whole part again beside the old one, in the same design (seen:
// two brackets in one STEP, "unknown body Body2", 17 minutes). Said once per message, with the result of the step that starts the second
// body, and only when an earlier message built one and no new design was started since. Any CAD program with these command names.
const cadSteps = a => (Array.isArray(a && a.commands) ? a.commands : a && a.id ? [a] : []).filter(c => c && typeof c === 'object').map(c => ({ cmd: String(c.command || c.id || ''), p: c.params && typeof c.params === 'object' ? c.params : {} }));
const newBody = s => /^solid\.(?:extrude|revolve|loft|sweep)$/.test(s.cmd) && s.p.operation === 'new', newDesign = s => s.cmd === 'file.new';
// A program that takes a whole script in one call (seen: the second bracket made with solid.box in run_script) tells the number of bodies.
const BOX = /^solid\.(?:box|cylinder|sphere|cone|torus|extrude|revolve|loft|sweep)$/, inScript = a => (typeof (a && a.source) === 'string' ? a.source.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '') : '');
const counted = t => { const all = [...String(t || '').replace(/"expect(?:ed)?"\s*:\s*\{[^{}]*\}/g, '').matchAll(/\bbodies\\?"?\s*:\s*(\d+)/g)]; return all.length ? Number(all[all.length - 1][1]) : null; };
const dry = a => /^true$/i.test(String((a && a.dry_run) || ''));      // tried only: nothing of it stays
function look(args, text) {
  const steps = cadSteps(args), src = inScript(args), fresh = steps.findIndex(newDesign), at = steps.findIndex(newBody);
  const made = at >= 0, may = made || steps.some(s => BOX.test(s.cmd)) || /\bsolid\.(?:box|cylinder|sphere|cone|torus|extrude|revolve|loft|sweep)\s*\(/.test(src);
  return { made, may, fresh: (fresh >= 0 && (at < 0 || fresh < at)) || /\bfile\.new\s*\(/.test(src), cad: steps.length > 0 || !!src, n: counted(text) };
}
function besideOld(rows, name, args, text = '') {
  const prog = String(name || '').split('__')[0], now = look(args, text); if (!/__/.test(name || '') || !now.may || now.fresh || dry(args)) return '';
  const user = rows.map(r => r.role === 'user' && !(r.data && r.data.hidden)).lastIndexOf(true); let had = 0, said = false;   // had: bodies left by the earlier messages
  rows.forEach((r, i) => {
    const d = r.data || {}; if (r.role !== 'tool' || !String(d.name || '').startsWith(prog + '__') || d.ok === false) return;
    if (/__new_design$/.test(d.name)) { had = 0; return; }
    const s = look(d.args, r.content); if (!s.cad || dry(d.args)) return;
    if (s.fresh) had = 0;
    if (i < user) { if (s.n !== null) had = s.n; else if (s.made) had = Math.max(had, 1); }
    else if (s.n !== null ? s.may && s.n > had : s.made) said = true;     // one in this message: said already, or meant
  });
  const old = had > 0 && !said && (now.n !== null ? now.n > had : now.made);
  return old ? '\n[Oakbloom note: the body from the earlier message is still in this design, and this one stands beside it. To change the old part, change its own sizes or steps. To build it again, start with file.new. If a second body is what the user wants, go on.]' : '';
}

module.exports = { besideOld, errorOf, make, onlyLooks, EVERY, MOST, SAME };
