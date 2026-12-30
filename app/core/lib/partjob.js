// Oakbloom Core - a part made in a CAD program, step by step: did a step work, does the job get closer, what are the files called.
// Used by the tool loop (agent.js) and by the add-on Scan to CAD. Until 2.213 these stood in bestpart.js, which is part of that
// add-on now (addons/scan-to-cad/lib).
'use strict';
const fs = require('node:fs'), path = require('node:path');

// Did the program do it? Its own error, or a JSON answer that says it failed.
const failed = r => !r || r.ok === false || /^\s*Error\b/.test(String(r.text || '')) || /"(success|ok)"\s*:\s*false/i.test(String(r.text || ''));

// File names next to the scan's: "<scan>-best.step", "<scan>-pieces.step".
// 2.215: n 2, 3 … for a part that would otherwise take the place of another chat's: "<scan>-levels-2.step".
// The add-on Scan to CAD 1.0.0 asks without a number: it gets the one the app set for this scan just before the build (setNumber).
const numbers = new Map(), setNumber = (dir, scan, n) => { numbers.set(`${dir}|${scan}`, n); };
function nameFor(dir, scan, tag, ext, n = numbers.get(`${dir}|${scan}`) || 1) {
  return path.join(dir, `${stemOf(scan)}-${tag}${n > 1 ? `-${n}` : ''}.${ext}`);
}
const stemOf = scan => path.basename(String(scan || 'part')).replace(/\.[^.]+$/, '');

// 2.215: the first number whose files are not there yet, or are this chat's own (mine: file names; a part built again in
// its own chat keeps its name). Seen: a new chat with the same scan wrote over the part that an earlier chat had built
// and the user had changed, without a word.
function numberFor(dir, scan, mine = []) {
  let files = []; try { files = fs.readdirSync(dir); } catch { return 1; }
  const own = new Set([...mine].map(f => path.basename(String(f)).toLowerCase())), stem = `${stemOf(scan)}-`.toLowerCase(), taken = new Set();
  const owned = new Set();
  for (const f of files.map(x => x.toLowerCase())) {
    const m = f.startsWith(stem) && f.slice(stem.length).match(/^(?:levels|sides|skin|pieces|best)(?:-(\d+))?\.(?:step|stl|py|sc)$/);
    if (m) (own.has(f) ? owned : taken).add(+(m[1] || 1));
  }
  if (owned.size) return Math.max(...owned);
  let n = 1; while (taken.has(n)) n++;
  return n;
}

// Progress of one scan job in one answer. A compare that is better than every earlier one (by at least GAIN points of
// scan-within-0.3 plus model-within-0.3) is progress: it gives the job MORE_ROUNDS more rounds (up to MAX_ROUNDS).
// The job is asked to finish when two compares in a row since the best were no better and a few rounds have passed,
// or when its steps keep failing (FAIL_RUN rounds in a row with every step failed, or the same error SAME_ERROR times).
const GAIN = 1, MORE_ROUNDS = 20, MAX_ROUNDS = 120, NO_GAIN_COMPARES = 2, NO_GAIN_ROUNDS = 6, FAIL_RUN = 6, SAME_ERROR = 5;
function progress(baseRounds) {
  const p = { best: null, bestAt: 0, since: 0, last: null, limit: baseRounds, failRun: 0, errors: new Map(), stop: '' };
  return {
    get best() { return p.best; }, get last() { return p.last; }, get stop() { return p.stop; },
    limit: () => Math.min(MAX_ROUNDS, p.limit),
    // A compare result's score ({ w03, b03, scan, model }); true when it is the best so far.
    compared(score, round) {
      if (!score || typeof score.w03 !== 'number') return false;
      const m = score.w03 + (typeof score.b03 === 'number' ? score.b03 : score.w03);
      p.last = { ...score, m };
      if (!p.best || m >= p.best.m + GAIN) { p.best = { ...score, m }; p.bestAt = round; p.since = 0; p.limit = Math.max(p.limit, round + MORE_ROUNDS); return true; }
      p.since++;
      if (p.since >= NO_GAIN_COMPARES && round - p.bestAt >= NO_GAIN_ROUNDS) p.stop = p.stop || 'no closer';
      return false;
    },
    // One round's tool results: [{ name, ok, text }].
    round(results) {
      const real = results.filter(r => !r.notWritten);
      if (!real.length) return;
      if (real.every(r => r.ok === false)) p.failRun++; else p.failRun = 0;
      for (const r of real) if (r.ok === false) {
        const k = r.name + ' ' + String(r.text || '').split('\n')[0].slice(0, 160).replace(/-?\d+(\.\d+)?/g, '#');
        const n = (p.errors.get(k) || 0) + 1; p.errors.set(k, n);
        if (n >= SAME_ERROR) p.stop = p.stop || 'same error';
      }
      if (p.failRun >= FAIL_RUN) p.stop = p.stop || 'failing';
    },
  };
}

module.exports = { failed, nameFor, numberFor, setNumber, progress, GAIN, MORE_ROUNDS, MAX_ROUNDS, FAIL_RUN, SAME_ERROR };
