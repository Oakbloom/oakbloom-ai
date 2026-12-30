'use strict';
// 2.58: always get a part. Oakbloom itself (not the model, so it costs the model no tokens) keeps the best part of a scan
// job and, when the model made none, builds the pieces from part_sketches' answer in the CAD program.
// - commands(data): the CAD commands (SolidCraft 0.65 shapes, as in SOLIDCRAFT_STEPS) that part_sketches' data describes.
// - run(call, cmds): runs them one by one with the program's call_command tool; a failed command is counted and skipped.
// - progress(): the job's progress, so an answer stops when the model no longer gets closer (not on a clock).
const path = require('path');

const r2 = v => Math.round(v * 100) / 100;
// A sketch point [u, v] on a plane at offset `off`, in 3D (the sketch axes in SOLIDCRAFT_STEPS).
function to3d(plane, [u, v], off) {
  if (plane === 'XZ') return [u, off, -v];
  if (plane === 'YZ') return [off, u, v];
  return [u, v, off];
}
const normalOf = plane => (plane === 'XZ' ? [0, 1, 0] : plane === 'YZ' ? [1, 0, 0] : [0, 0, 1]);

// named (2.59): the sizes go into the CAD program as named values (SolidCraft 0.65 parameters, checked on the test PC: names
// work in extrude distance, sketch offset, circle diameter, pattern count and inside line points, and a change rebuilds
// at once), so the part can be changed by name later: heights h1, h2, ... (bottom up; a piece runs from one to the next),
// p1_len / p1_wid for a straight rectangle, p1_dia for a round piece, hole1_dia ... (one per hole size), teeth and tip_dia
// for a gear. Names of the form d<number> are avoided (SolidCraft gives those to every feature input).
function inPoly(L, [x, y]) { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const [xi, yi] = L[i], [xj, yj] = L[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
// curves: true (curved edges as splines), false (straight lines only) or a Set of piece sketch names to draw straight
// (2.81: only the pieces whose step failed with curves, not the whole part; the cast cover lost its thin ribs when one
// failed join sent every outline back to straight lines)
function commands(d, { named = false, curves: curvesOn = true, plateRounds = true } = {}) {
  const opts = { plateRounds };
  const out = [];
  if (!d || !Array.isArray(d.levels) || !d.levels.length) return out;
  const plane = d.plane || 'XY';
  const params = [];   // { name, value, unit }
  const add = (name, value, unit = 'mm') => { params.push({ name, value, unit }); return name; };
  // Heights: every piece end, and every blind cut end that is not one already.
  const H = [];
  const height = v => { const x = r2(v); let h = H.find(q => Math.abs(q.v - x) < 0.011); if (!h) { h = { v: x }; H.push(h); } return h; };
  for (const lv of d.levels) { height(lv.from); height(lv.to); }
  for (const c of d.cuts || []) if (!c.through) { height(c.from); height(c.to); }
  H.sort((a, b) => a.v - b.v); H.forEach((h, i) => { h.name = `h${i + 1}`; });
  const at = v => (named ? height(v).name : r2(v));
  const thick = (a, b) => (named ? `${height(b).name} - ${height(a).name}` : r2(b - a));
  const holeNames = [];
  // Holes within 0.05 mm of each other share one name; its value is their mean (test round 260: the first hole's size moved the others by up to 0.03 mm).
  const holeDia = dd => {
    if (!named) return r2(dd);
    let h = holeNames.find(q => Math.abs(q.d - dd) < 0.05);
    if (!h) { h = { d: dd, sum: 0, n: 0, name: `hole${holeNames.length + 1}_dia` }; h.p = params[params.push({ name: h.name, value: 0, unit: 'mm' }) - 1]; holeNames.push(h); }
    h.sum += dd; h.n++; h.p.value = r2(h.sum / h.n);
    return h.name;
  };
  // A straight rectangle along the axes: its length and width named, its centre as numbers.
  const rectOf = pts => {
    if (!Array.isArray(pts) || pts.length !== 4) return null;
    const xs = [...new Set(pts.map(p => r2(p[0])))], ys = [...new Set(pts.map(p => r2(p[1])))];
    if (xs.length !== 2 || ys.length !== 2) return null;
    return { cx: r2((xs[0] + xs[1]) / 2), cy: r2((ys[0] + ys[1]) / 2), len: r2(Math.abs(xs[1] - xs[0])), wid: r2(Math.abs(ys[1] - ys[0])), pts };
  };
  // 2.69 (the guide's symmetry): round pieces and holes that mirror each other across a line along a sketch axis (same
  // size within 0.15 mm, the other coordinate within 0.1 mm) get their centres from one named mirror line (mirror_x or
  // mirror_y; pairs whose lines agree within 0.2 mm share it) and a named gap per pair, so one value moves both.
  const centreOf = new Map(), pairDia = new Map();   // (the data itself is not changed: it is kept and built again)
  if (named) {
    const rounds = [];
    for (const lv of d.levels) for (const o of lv.outlines || []) if (o.circle) rounds.push(o);
    for (const c of d.cuts || []) if (c.circle && !(c.cuts && c.cuts.length)) rounds.push(c);
    const pairs = [];
    for (let i = 0; i < rounds.length; i++) for (let j = i + 1; j < rounds.length; j++) {
      const a = rounds[i], b = rounds[j];
      if (centreOf.has(a) || centreOf.has(b) || Math.abs(a.d - b.d) > 0.15 || pairs.some(p => p.a === a || p.b === a || p.a === b || p.b === b)) continue;
      for (const k of [0, 1]) {
        const o = 1 - k;   // k: the axis the pair is spread along; o: the coordinate they share
        if (Math.abs(a.centre[o] - b.centre[o]) <= 0.1 && Math.abs(a.centre[k] - b.centre[k]) > 2) { pairs.push({ a, b, k, m: (a.centre[k] + b.centre[k]) / 2, gap: Math.abs(a.centre[k] - b.centre[k]), same: (a.centre[o] + b.centre[o]) / 2 }); break; }
      }
    }
    const lines = [];
    for (const p of pairs.sort((x, y) => x.m - y.m)) {
      // every pair on a shared line stays within 0.1 mm of it
      const fits = l => { const m = (l.list.reduce((s, q) => s + q.m, 0) + p.m) / (l.list.length + 1); return [...l.list, p].every(q => Math.abs(q.m - m) <= 0.1) ? m : null; };
      const L = lines.find(l => l.k === p.k && fits(l) !== null);
      if (L) { L.m = fits(L); L.list.push(p); } else lines.push({ k: p.k, m: p.m, list: [p] });
    }
    let np = 0;
    for (const L of lines) {
      const ln = add(`mirror_${L.k ? 'y' : 'x'}${lines.filter(x => x.k === L.k).length > 1 ? lines.filter(x => x.k === L.k).indexOf(L) + 1 : ''}`, r2(L.m));
      for (const p of L.list) {
        const g = add(`pair${++np}_gap`, r2(p.gap)), hi = p.a.centre[p.k] > p.b.centre[p.k] ? p.a : p.b;
        // a mirrored pair has one size: a pair of pieces one diameter name, a pair of holes one hole size
        if (!p.a.through && p.a.from === undefined) { const sd = { v: r2((p.a.d + p.b.d) / 2) }; pairDia.set(p.a, sd); pairDia.set(p.b, sd); }
        else { pairDia.set(p.a, (p.a.d + p.b.d) / 2); pairDia.set(p.b, (p.a.d + p.b.d) / 2); }
        for (const q of [p.a, p.b]) { const c = [0, 0]; c[1 - p.k] = r2(p.same); c[p.k] = `${ln} ${q === hi ? '+' : '-'} ${g}/2`; centreOf.set(q, c); }
      }
    }
  }
  let n = 0, first = true;
  const body = [];
  const draw = (name, o, pn) => {
    if (o.circle) body.push({ command: 'sketch.circle.center', params: { center: centreOf.get(o) || o.centre.map(r2), diameter: pn ? (named ? (typeof pairDia.get(o) === 'object' ? (pairDia.get(o).name = pairDia.get(o).name || add(`${pn}_dia`, pairDia.get(o).v)) : add(`${pn}_dia`, r2(o.d))) : r2(o.d)) : holeDia(typeof pairDia.get(o) === 'number' ? pairDia.get(o) : o.d), sketch: name } });
    else {
      const R = named && pn && !o.curves ? rectOf(o.points) : null;
      if (o.curves && (curvesOn instanceof Set ? !curvesOn.has(name.replace(/k\d+$/, '')) : curvesOn)) drawCurved(name, o);
      else if (R) {
        const L = add(`${pn}_len`, R.len), W = add(`${pn}_wid`, R.wid);
        const ex = (p, k, c, nm) => `${c} ${p[k] < c ? '-' : '+'} ${nm}/2`;
        body.push({ command: 'sketch.line', params: { points: R.pts.map(p => [ex(p, 0, R.cx, L), ex(p, 1, R.cy, W)]), closed: true, sketch: name } });
      } else body.push({ command: 'sketch.line', params: { points: o.points, closed: true, sketch: name } });
    }
    for (const c of o.cuts || []) body.push({ command: 'sketch.line', params: { points: c, closed: true, sketch: name } });
  };
  // 2.69: an outline with curved edges (lib/curves.js): its straight runs as lines, each curved edge as a smooth curve
  // through the scan's points, fitted within a few hundredths of a millimetre; they share their end points, so the
  // outline stays closed.
  const drawCurved = (name, o) => {
    const P = o.points, m = P.length; let run = [];
    const flush = () => { if (run.length >= 2) body.push({ command: 'sketch.line', params: { points: run, sketch: name } }); run = []; };
    for (let e = 0; e < m; e++) {
      const a = P[e], b = P[(e + 1) % m], c = o.curves[e];
      if (c) { flush(); body.push({ command: 'sketch.spline.fit_tolerance', params: { points: c, tolerance: 0.05, sketch: name } }); }
      else { if (!run.length) run.push(a); run.push(b); }
    }
    flush();
  };
  const piece = (lv, o) => {
    const name = `p${++n}`;
    body.push({ command: 'sketch.create', params: { name, plane, offset: at(lv.from) } });
    if (o.teeth) body.push({ command: 'sketch.circle.center', params: { center: o.centre.map(r2), diameter: named ? add('tip_dia', r2(2 * o.tip)) : r2(2 * o.tip), sketch: name } });
    else draw(name, o, name);
    // 2.77: a rounded piece takes the cuts that go right through it (windows) as holes of its own, so their edges are
    // rounded with it (the cut itself still follows; it then removes nothing more)
    if (lv.round && !o.teeth && opts.plateRounds !== false) for (const c of d.cuts || []) {
      if (c.through || c.from > lv.from + 0.05 || c.to < lv.to - 0.05 || (c.cuts && c.cuts.length)) continue;
      const cc = c.circle ? c.centre : c.points && c.points[0];
      // (2.81: inside a round piece too; before, a round piece took every such hole of the part, and each one outside
      // its circle was built as a solid disc that filled that hole: the cast cover's bosses)
      if (!cc || (o.points && !inPoly(o.points, cc)) || (o.circle && Math.hypot(cc[0] - o.centre[0], cc[1] - o.centre[1]) + (c.circle ? c.d / 2 : 0) > o.d / 2 - 0.05)) continue;
      if (!o.points && !o.circle) continue;
      const k0 = body.length; draw(name, c, null); for (let q = k0; q < body.length; q++) body[q].plateHole = true;
    }
    const rd = lv.round && !o.teeth && opts.plateRounds !== false ? { ...(lv.round.from ? { start: lv.round.from } : {}), ...(lv.round.to ? { end: lv.round.to } : {}) } : null;   // 2.77
    body.push({ command: 'solid.extrude', params: { sketch: name, distance: thick(lv.from, lv.to), operation: first ? 'new' : 'join', ...(rd ? { round: rd } : {}) } }); first = false;
    if (o.teeth && Array.isArray(o.gap) && o.gap.length >= 3) {
      // A gear: the disc at the tip diameter, one gap cut, repeated around the centre.
      const g = `g${n}`;
      body.push({ command: 'sketch.create', params: { name: g, plane, offset: at(lv.from) } });
      body.push({ command: 'sketch.line', params: { points: o.gap, closed: true, sketch: g } });
      body.push({ command: 'solid.extrude', params: { sketch: g, distance: thick(lv.from, lv.to), operation: 'cut', name: g } });
      body.push({ command: 'solid.pattern.circular', params: { features: [g], axis: { origin: to3d(plane, o.centre, lv.from).map(r2), dir: normalOf(plane) }, count: named ? add('teeth', o.teeth, '') : o.teeth } });
    }
  };
  // 2.81: tapers (drafted bosses, rims and ribs; lib/sketches.js), a loft per pair of neighbouring sections
  const taper = (t, i) => {
    const names = t.sections.map((sc, j) => { const nm = `t${i + 1}s${j + 1}`; body.push({ command: 'sketch.create', params: { name: nm, plane: t.plane, offset: r2(sc.offset) } }); body.push({ command: 'sketch.line', params: { points: sc.loop, closed: true, sketch: nm } }); return nm; });
    for (let j = 0; j + 1 < names.length; j++) body.push({ command: 'solid.loft', params: { sections: [{ sketch: names[j] }, { sketch: names[j + 1] }], operation: 'join' }, optional: true });
  };
  // A cut's extra loops (a keyway beside a bore) overlap its circle: each gets its own sketch and the same cut.
  const cutSteps = new Map();
  const cut = c => {
    const name = `c${++n}`; const mine = [];
    for (const [k, loop] of [[null, null], ...(c.cuts || []).map((x, i) => [i + 1, x])]) {
      const sk = k ? `${name}k${k}` : name;
      body.push({ command: 'sketch.create', params: { name: sk, plane, ...(c.through ? {} : { offset: at(c.from) }) } });
      if (k) body.push({ command: 'sketch.line', params: { points: loop, closed: true, sketch: sk } });
      else draw(sk, c.cuts && c.cuts.length ? { ...c, cuts: [] } : c, null);
      const st = { command: 'solid.extrude', params: c.through ? { sketch: sk, through_all: true, direction: 'symmetric', operation: 'cut' } : { sketch: sk, distance: thick(c.from, c.to), operation: 'cut' } };
      body.push(st); mine.push(st);
    }
    cutSteps.set(c, mine);
  };
  // 2.81: the order. Pieces, then the cuts, then islands (pieces standing inside an opening, such as a cast cover's
  // bosses inside its wall) and tapers, and last the cuts that lie inside those again (their own holes). Before,
  // the opening's cut came after everything and took the bosses inside it away.
  const outerLv = d.levels.filter(lv => !lv.island), islandLv = d.levels.filter(lv => lv.island);
  for (const lv of outerLv) for (const o of lv.outlines || []) piece(lv, o);
  for (const c of d.cuts || []) cut(c);
  for (const lv of islandLv) for (const o of lv.outlines || []) piece(lv, o);
  if (!first) (d.tapers || []).forEach(taper);
  const later = [...islandLv.flatMap(lv => (lv.outlines || []).map(o => ({ o, from: lv.from, to: lv.to }))), ...(d.tapers || []).map(t => ({ o: { points: t.sections[0].loop }, from: Math.min(...t.sections.map(q => q.offset)), to: Math.max(...t.sections.map(q => q.offset)) }))];
  if (later.length) for (const c of d.cuts || []) {
    const cc = c.circle ? c.centre : c.points && c.points[0]; if (!cc) continue;
    const within = later.some(({ o, from, to }) => (c.through || (c.from < to - 0.05 && c.to > from + 0.05)) && (o.points ? inPoly(o.points, cc) : o.circle && Math.hypot(cc[0] - o.centre[0], cc[1] - o.centre[1]) < o.d / 2));
    if (within) for (const st of cutSteps.get(c) || []) body.push({ command: st.command, params: { ...st.params } });
  }
  // 2.81: a step to fall back on, right where it fails, for each piece or cut drawn with curves or rounded on its own:
  // the same outline through the same traced points as straight lines, not rounded (before, one failed piece sent the
  // whole part back to be built again with every outline simplified; on the cast cover that took 4 extra minutes)
  const sketchOf = new Map();
  for (const c of body) if (c.command.startsWith('sketch.') && c.params.sketch) { if (!sketchOf.has(c.params.sketch)) sketchOf.set(c.params.sketch, []); sketchOf.get(c.params.sketch).push(c); }
  const created = new Map(body.filter(c => c.command === 'sketch.create').map(c => [c.params.name, c]));
  for (const c of body) {
    if (c.command !== 'solid.extrude' || !created.has(c.params.sketch) || c.fallback) continue;
    const items = sketchOf.get(c.params.sketch) || [], curved = items.some(q => q.command === 'sketch.spline.fit_tolerance');
    if (!curved && !c.params.round && !items.some(q => q.plateHole)) continue;
    const { round, ...rest } = c.params, base = created.get(c.params.sketch).params;
    const straight = (q, sk) => (q.command === 'sketch.spline.fit_tolerance' ? { command: 'sketch.line', params: { points: q.params.points, sketch: sk } } : { command: q.command, params: { ...q.params, sketch: sk } });
    const alt = `${c.params.sketch}s`, outer = `${c.params.sketch}t`, holes = `${c.params.sketch}th`;
    // first straight and not rounded with its holes; then (a rounded plate with many holes may still not join) the
    // outline alone, its holes cut afterwards (round 2.81 sandbox: leaving them out filled the cover's holes)
    c.fallback = [{ command: 'sketch.create', params: { ...base, name: alt } }, ...items.map(q => straight(q, alt)), { command: 'solid.extrude', params: { ...rest, sketch: alt } }];
    if (items.some(q => q.plateHole) && rest.operation !== 'cut') {
      c.fallback2 = [{ command: 'sketch.create', params: { ...base, name: outer } }, ...items.filter(q => !q.plateHole).map(q => straight(q, outer)), { command: 'solid.extrude', params: { ...rest, sketch: outer } },
        { command: 'sketch.create', params: { ...base, name: holes } }, ...items.filter(q => q.plateHole).map(q => straight(q, holes)), { command: 'solid.extrude', params: { ...rest, sketch: holes, operation: 'cut' } }];
    }
  }
  // The named values go in first (before the features, so their names stay as given).
  if (named) {
    for (const h of H) out.push({ command: 'parameters.add', params: { name: h.name, expression: `${h.v} mm` } });
    for (const p of params) out.push({ command: 'parameters.add', params: { name: p.name, expression: p.unit ? `${p.value} ${p.unit}` : String(p.value), ...(p.unit ? {} : { unit: '' }) } });
  }
  out.push(...body);
  // 2.81: a part with very many curved edges is drawn straight from the start: on the cast cover (287 curves) the
  // curved build took 10 minutes and matched worse (74 vs 79 % within 0.5 mm, 53 vs 75 % model to scan) than straight
  // lines in 2 minutes; the race bracket has 29, the gear 17.
  if (curvesOn === true && body.filter(c => c.command === 'sketch.spline.fit_tolerance').length > MAX_CURVES) return commands(d, { named, curves: false, plateRounds });
  return out;
}
const MAX_CURVES = Number(process.env.OAK_MAX_CURVES) || 120;

// Did the program do it? Its own error, or a JSON answer that says it failed.
const failed = r => !r || r.ok === false || /^\s*Error\b/.test(String(r.text || '')) || /"(success|ok)"\s*:\s*false/i.test(String(r.text || ''));

// call(command, params) -> a connector result. Returns how many ran and which failed.
// 2.81: { until } is a clock time: after it only steps marked tail (the cuts made again after lofts) still run.
// { check: { after, every, ok } }: after `after` ms (and again each `every` ms), ok() is asked whether the part so far is still worth going on with;
// when it says no, the rest is skipped the same way (the cover's lofts took 15 minutes and spoiled the part).
async function run(call, cmds, signal, { until = 0, check = null } = {}) {
  const bad = [], skipped = [], fellBack = [], leftOut = [], done = [], t0 = Date.now();
  let late = 0, stopped = false, next = check ? t0 + check.after : 0;
  for (const c of cmds) {
    if (signal && signal.aborted) break;
    if (check && next && !stopped && !c.tail && Date.now() > next) { try { stopped = !(await check.ok()); } catch {} next = check.every ? Date.now() + check.every : 0; }
    if (!c.tail && (stopped || (until && Date.now() > until))) { late++; continue; }
    done.push(c);
    let r; try { r = await call(c.command, c.params); } catch (e) { r = { ok: false, text: `Error: ${e.message}` }; }
    if (failed(r) && Array.isArray(c.fallback)) {   // 2.81: the piece again, straight and not rounded
      let ok = false;
      for (const alt of [c.fallback, c.fallback2].filter(Boolean)) {
        ok = true;
        for (const f of alt) { let q; try { q = await call(f.command, f.params); } catch (e) { q = { ok: false, text: `Error: ${e.message}` }; } if (failed(q)) { ok = false; r = q; break; } }
        if (ok) break;
      }
      if (ok) { fellBack.push(c.params.sketch); continue; }
      // straight it failed too: building the whole part again would not help (cover: 9 minutes for one cut), so it is left out
      if (!c.optional) { leftOut.push({ command: c.command, params: c.params, text: String((r && r.text) || '').slice(0, 200) }); continue; }
    }
    if (failed(r)) (c.optional ? skipped : bad).push({ command: c.command, params: c.params, text: String((r && r.text) || '').slice(0, 200) });
  }
  // (2.81: optional steps, a taper's loft, may fail without the part counting as failed)
  return { ran: done.length, failed: bad, skipped, fellBack, leftOut, late, stopped, done };
}

// File names next to the scan's: "<scan>-best.step", "<scan>-pieces.step".
function nameFor(dir, scan, tag, ext) {
  return path.join(dir, `${path.basename(String(scan || 'part')).replace(/\.[^.]+$/, '')}-${tag}.${ext}`);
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

// 2.61: the measured rounded edges, chamfers and fillets (part_sketches data.edges) as one command per point: one bad
// point fails a whole call in SolidCraft, so each edge is tried on its own and a refused one is simply left out.
// Fillets between pieces first (they change which edges a face has), then rounds and chamfers, as measured.
// named (2.62): one named size per kind and size (round1_r, fillet1_r, chamfer1_c, ...), added just before its first
// edge, so all edges of one size change together; each command also carries the plain number (plain) in case the
// program does not take a name there.
function edgeCommands(edges, { named = false } = {}) {
  const out = [], names = new Map(), count = { round: 0, fillet: 0, chamfer: 0 };
  for (const e of edges || []) {
    const kind = e.kind === 'chamfer' ? 'chamfer' : e.kind === 'fillet' ? 'fillet' : 'round', key = `${kind} ${e.size}`;
    const sizeKey = kind === 'chamfer' ? 'distance' : 'radius';
    for (const at of e.at || []) {
      let size = e.size;
      if (named) {
        if (!names.has(key)) { const name = `${kind}${++count[kind]}_${kind === 'chamfer' ? 'c' : 'r'}`; names.set(key, name); out.push({ command: 'parameters.add', params: { name, expression: `${e.size} mm` } }); }
        size = names.get(key);
      }
      const where = { [e.by === 'faces' ? 'faces' : 'edges']: [at.map(v => Math.round(v * 100) / 100)] };
      out.push({ command: kind === 'chamfer' ? 'solid.chamfer' : 'solid.fillet', kind: e.kind, params: { ...where, [sizeKey]: size },
        ...(named ? { plain: { ...where, [sizeKey]: e.size } } : {}) });
    }
  }
  return out;
}
// 2.62: the slabs that fill what the pieces miss (part_sketches data.fill, lib/fill.js), joined to the part. Each slab
// is a sketch s1, s2, ... on its own plane, drawn at its offset and extruded toward + by its thickness.
function fillCommands(slabs) {
  const out = [];
  (slabs || []).forEach((sl, i) => {
    if (sl.kind === 'ramp' || sl.kind === 'zone') { out.push(...rampCommands(sl, `${sl.kind[0]}${i + 1}`)); return; }
    const name = `s${i + 1}`;
    out.push({ command: 'sketch.create', params: { name, plane: sl.plane, offset: r2(sl.offset) } });
    for (const L of sl.loops) out.push({ command: 'sketch.line', params: { points: L, closed: true, sketch: name } });
    out.push({ command: 'solid.extrude', params: { sketch: name, distance: r2(sl.distance), operation: 'join' } });
  });
  return out;
}
// 2.63: one smooth loft per lump (lib/fill.js lofts): a sketch per section (l1s1, l1s2, ...) on its plane at its offset,
// then a loft from each section to the next, joined to the part.
// 2.80: recut = the pieces' hole cuts (recuts(cmds)), cut again after the lofts and ramps: a loft or ramp along another
// axis does not know the holes and can fill one (the race bracket's arm ends: the lower half of each end hole was solid).
// 2.81: the piece sketches a failed run's steps belong to (for commands' curves Set)
function failedSketches(failed) { return new Set((failed || []).map(f => f.params && (f.params.sketch || (f.params.sections && f.params.sections[0] && f.params.sections[0].sketch))).filter(n => /^[pc]\d+(k\d+)?$/.test(String(n)))); }
function recuts(cmds) { return (cmds || []).filter(c => c.command === 'solid.extrude' && c.params.operation === 'cut' && /^c\d+(k\d+)?$/.test(c.params.sketch)).map(c => ({ command: c.command, params: { ...c.params } })); }
function loftCommands(lofts, recut = []) {
  const out = [];
  (lofts || []).forEach((lf, i) => {
    if (lf.kind === 'ramp') { out.push(...rampCommands(lf, `r${i + 1}`)); return; }
    if (lf.kind === 'zone') { out.push(...rampCommands(lf, `z${i + 1}`)); return; }
    const names = [];
    lf.sections.forEach((sc, j) => {
      const name = `l${i + 1}s${j + 1}`; names.push(name);
      out.push({ command: 'sketch.create', params: { name, plane: lf.plane, offset: r2(sc.offset) } });
      out.push({ command: 'sketch.line', params: { points: sc.loop, closed: true, sketch: name } });
    });
    // one loft per pair of neighbouring sections (test round 266: SolidCraft's kernel refuses a loft through 3 or more
    // of these sections, "control net doubles back on itself"; pairs built 18 of 18 and 22 of 22 as one body)
    for (let j = 0; j + 1 < names.length; j++) out.push({ command: 'solid.loft', params: { sections: [{ sketch: names[j] }, { sketch: names[j + 1] }], operation: 'join' } });
  });
  if (out.length) out.push(...recut.map(c => ({ ...c, tail: true })));
  return out;
}
// 2.77: a ramp (lib/fill.js): its plan extruded and kept only inside its side view, joined to the part.
function rampCommands(r, name) {
  const out = [];
  for (const [n, v] of [[`${name}p`, r.plan], [`${name}s`, r.side]]) {
    out.push({ command: 'sketch.create', params: { name: n, plane: v.plane, offset: r2(v.offset) } });
    for (const L of v.loops) out.push({ command: 'sketch.line', params: { points: L, closed: true, sketch: n } });
  }
  if (r.kind === 'zone') out.push({ command: 'solid.zone', params: { plan: `${name}p`, plan_distance: r2(r.plan.distance), side: `${name}s`, side_distance: r2(r.side.distance), box: r.box } });
  else out.push({ command: 'solid.extrude', params: { sketch: `${name}p`, distance: r2(r.plan.distance), operation: 'join', within: { sketch: `${name}s`, distance: r2(r.side.distance) } } });
  return out;
}
// Runs edge commands; a named one the program refuses is tried once more with its plain number.
// The plain number is tried only when the program's refusal is about the name (round 270: geometry refusals such as
// "the blend failed" or "too large" came back the same with the number).
const NAME_REFUSED = /parameter|expression|unknown|not defined|undefined|unit/i;
async function runEdges(call, cmds, signal, { retry = true, groups = false } = {}) {
  let built = 0, tried = 0, rescued = 0; const named = [];
  const go = async (c, p) => { try { return await call(c.command, p); } catch (e) { return { ok: false, text: `Error: ${e.message}` }; } };
  // One edge on its own, as before 2.70.
  const one = async c => {
    let r = await go(c, c.params);
    if (!failed(r)) { built++; return; }
    // the plain number only when the program may not have taken the name; a round too big for its faces stays too big
    // as a number (round 270: 13 such calls, all refused again, about 90 s)
    if (c.plain && NAME_REFUSED.test(String((r && r.text) || ''))) { r = await go(c, c.plain); if (!failed(r)) { built++; return; } }
    // 2.69: a refused edge gets a second chance (the guide's "pitfalls" and test round 267: SolidCraft refused 10 of 35
    // rounds as too big for the faces beside them, naming a radius that builds). Tried in turn, each with the plain size:
    // the radius the program names (when at least half the measured one).
    // (2.80: the second try "only the picked edge" (tangent_chain off) was SolidCraft's; CadQuery has no such option, so
    // on the race bracket it repeated 10 refused rounds word for word, about 30 s, and rescued none)
    // (fit: reduce was dropped after round 269: 4 of the rounds it built had shrunk to almost nothing, down to 0.017 mm)
    // The part keeps them only when its match is not worse.
    if (retry) for (const p of retries(c, String((r && r.text) || ''))) { if (!failed(await go(c, p))) { built++; rescued++; return; } }
  };
  // 2.70, OFF by default (groups: true for tests): edges of one kind and size in one call, a refused group split in two
  // down to single edges. Round 270 on the test PC: much slower on the race bracket (edges 608 s vs about 300 s): a refused
  // group takes 27-40 s and with 8-11 bad edges among 26 the halving went almost down to single edges.
  const merge = list => { const k = list[0]; const m = p => ({ ...p, edges: list.flatMap(c => (c.plain && p === k.plain ? c.plain : c.params).edges) }); return { ...k, params: m(k.params), ...(k.plain ? { plain: m(k.plain) } : {}) }; };
  const group = async list => {
    if (signal && signal.aborted) return;
    if (list.length === 1) return one(list[0]);
    const g = merge(list);
    let r = await go(g, g.params);
    if (!failed(r)) { built += list.length; return; }
    if (g.plain && NAME_REFUSED.test(String((r && r.text) || ''))) { r = await go(g, g.plain); if (!failed(r)) { built += list.length; return; } }
    const h = Math.ceil(list.length / 2);
    await group(list.slice(0, h)); await group(list.slice(h));
  };
  const sizeOf = c => JSON.stringify([c.command, c.params.radius, c.params.distance, c.plain ? c.plain.radius ?? c.plain.distance : null]);
  for (let i = 0; i < cmds.length;) {
    if (signal && signal.aborted) break;
    const c = cmds[i];
    if (c.command === 'parameters.add') { if (!failed(await go(c, c.params))) named.push(c.params.name); i++; continue; }
    let j = i + 1;
    if (groups && Array.isArray(c.params.edges)) while (j < cmds.length && cmds[j].command === c.command && Array.isArray(cmds[j].params.edges) && sizeOf(cmds[j]) === sizeOf(c)) j++;
    const list = cmds.slice(i, j); tried += list.length; i = j;
    await group(list);
  }
  return { tried, built, named, rescued };
}
// The fallbacks for a refused fillet or chamfer (see runEdges), as parameter sets to try in order.
function retries(c, text) {
  const base = c.plain || c.params, key = c.command === 'solid.chamfer' ? 'distance' : 'radius', size = Number(base[key]);
  if (!Number.isFinite(size) || size <= 0) return [];
  const out = [], said = text.match(/(?:at a radius of|largest (?:radius )?that fits(?: is)?|up to)\s*(\d+(?:\.\d+)?)\s*mm/i), fit = said ? Number(said[1]) : NaN;
  if (key === 'radius' && fit >= 0.5 * size && fit < size) out.push({ ...base, radius: Math.floor(fit * 100) / 100 });
  return out;
}
// 2.69: the guide's final checks, by Oakbloom after it built the part (no model tokens): one solid body, its volume
// against the scan's (only when the scan is closed or nearly), and whether changing a named height still rebuilds
// (it is changed by 0.5 mm, measured, and set back). Returns { bodies, volume, scanVolume, flex: { name, ok } } with
// what could be read; any of them may be missing.
// (the JSON leads the reply: a headless SolidCraft adds a note after it, joined with a new line; round 269)
function readJson(r) {
  const t = String((r && r.text) || '').trim();
  try { return JSON.parse(t); } catch {}
  for (let i = t.indexOf('}\n'); i >= 0; i = t.indexOf('}\n', i + 1)) { try { return JSON.parse(t.slice(0, i + 1)); } catch {} }
  return null;
}
function bodiesOf(j) {
  if (!j) return null;
  const list = Array.isArray(j.bodies) ? j.bodies : null, total = j.total || {};
  const n = typeof j.body_count === 'number' ? j.body_count : list ? list.length : null;
  const vol = typeof total.volume_mm3 === 'number' ? total.volume_mm3 : list ? list.reduce((a, b) => a + (b.volume_mm3 || 0), 0) : null;
  return { n, vol, closed: list ? list.every(b => b.closed !== false) : null };
}
async function checks(call0, scanFile, cmds, { flex = true } = {}) {
  // each step may take a minute at most (a check must never hold up the answer)
  const out = {}, call = async (c, p) => { let t; try { return await Promise.race([call0(c, p), new Promise((_, no) => { t = setTimeout(() => no(new Error('no answer in 60 s')), 60000); })]); } catch (e) { return { ok: false, text: `Error: ${e.message}` }; } finally { clearTimeout(t); } };
  const now = bodiesOf(readJson(await call('inspect.measure', {})));
  if (now) { out.bodies = now.n; out.volume = now.vol; out.closed = now.closed; }
  // only a closed scan or nearly (round 269: the gear scan, open at its keyway, read 7 % off)
  try { const mv = require('./parts3d').meshVolume(require('./parts3d').outerOnly(require('./parts3d').readMesh(scanFile))); if (mv.open <= 0.0005) out.scanVolume = mv.volume; } catch {}
  // a height in the middle of the part (h1 is the bottom: moving it moves everything)
  const hs = (cmds || []).filter(c => c.command === 'parameters.add' && /^h\d+$/.test(c.params.name));
  const h = hs[Math.floor(hs.length / 2)];
  // judged only where the program can measure the part (otherwise a change cannot be told from a failed one)
  if (flex && h && hs.length > 1 && now && now.n) {
    const v = parseFloat(h.params.expression);
    const set = x => call('parameters.change', { changes: { [h.params.name]: `${x} mm` } });
    const r1 = await set(Math.round((v + 0.5) * 100) / 100);
    // a change that leaves features failing answers with an errors list (round 269: "Fillet15: the reference ... lost")
    const errs = (readJson(r1) || {}).errors, broke = failed(r1) || (Array.isArray(errs) && errs.length > 0);
    const m1 = broke ? null : bodiesOf(readJson(await call('inspect.measure', {})));
    const back = await set(v);
    out.flex = { name: h.params.name, ok: !!(m1 && m1.n === now.n && m1.vol > 0 && Math.abs(m1.vol - now.vol) > 1e-6) && !failed(back) };
  }
  return out;
}
// The checks as one sentence for the user: "Checks: one solid body; volume 121,500 mm³ (scan 119,400 mm³, +1.8 %);
// changing h3 rebuilds the part."
function checksNote(k, sv) {
  if (!k) return '';
  const fmt = v => Math.round(v).toLocaleString('en-US'), parts = [];
  if (sv) {
    const n = v => Math.round(v).toLocaleString('sv-SE'), d = k.scanVolume ? 100 * (k.volume - k.scanVolume) / k.scanVolume : 0;
    if (typeof k.bodies === 'number') parts.push(k.bodies === 1 && k.closed !== false ? 'en hel solid' : `${k.bodies} kroppar${k.closed === false ? ', inte alla slutna' : ''} (ska vara en solid)`);
    if (typeof k.volume === 'number' && k.volume > 0) parts.push(`volym ${n(k.volume)} mm³${k.scanVolume ? ` (skanningen ${n(k.scanVolume)} mm³, ${d >= 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} %)` : ''}`);
    if (k.flex) parts.push(k.flex.ok ? (k.extras ? `en ändring av ${k.flex.name} bygger om bitarna (de rundade kanterna och övergångarna som lagts till efteråt följer kanske inte med)` : `en ändring av ${k.flex.name} bygger om delen`) : `en ändring av ${k.flex.name} gick inte att bygga om utan fel`);
    return parts.length ? `Kontroller: ${parts.join('; ')}.` : '';
  }
  if (typeof k.bodies === 'number') parts.push(k.bodies === 1 && k.closed !== false ? 'one solid body' : `${k.bodies} bodies${k.closed === false ? ', not all closed' : ''} (should be one solid)`);
  if (typeof k.volume === 'number' && k.volume > 0) parts.push(`volume ${fmt(k.volume)} mm³${k.scanVolume ? ` (scan ${fmt(k.scanVolume)} mm³, ${k.volume >= k.scanVolume ? '+' : ''}${(100 * (k.volume - k.scanVolume) / k.scanVolume).toFixed(1)} %)` : ''}`);
  // (with rounds or lofts added after the pieces, the check ran on the pieces alone: rounds picked by points may not
  // follow a changed size, round 269)
  if (k.flex) parts.push(k.flex.ok ? (k.extras ? `changing ${k.flex.name} rebuilds the pieces (the rounded edges and lofts added after them may not follow a change)` : `changing ${k.flex.name} rebuilds the part`) : `changing ${k.flex.name} did not rebuild cleanly`);
  return parts.length ? `Checks: ${parts.join('; ')}.` : '';
}
// Better or as good: scan and model within 0.3 mm (both ways) first, then within 0.1 mm.
const sum3 = s => s.w03 + (typeof s.b03 === 'number' ? s.b03 : s.w03), sum1 = s => (s.w01 || 0) + (s.b01 || 0);
function notWorse(a, b) {
  if (!a || !b) return false;
  // neither side may drop by more than a point (round 265: slabs raised scan-to-model and lowered model-to-scan)
  if (a.w03 < b.w03 - 1 || (typeof a.b03 === 'number' && typeof b.b03 === 'number' && a.b03 < b.b03 - 1)) return false;
  return sum3(a) > sum3(b) + 0.5 || (sum3(a) >= sum3(b) - 0.5 && sum1(a) >= sum1(b) - 0.5);
}

// 2.84: which of two finished builds stays, the pieces (editable, named sizes) or the skin (two smooth surfaces, not
// editable). The pieces stay when they are about as close (within 2 points of the scan within 0.5 mm, both directions
// added); a.score / b.score are compare scores.
const sum5 = x => (x ? x.w05 + (typeof x.b05 === 'number' ? x.b05 : x.w05) : -1);
function skinWins(skin, pieces) {
  if (!skin) return false;
  if (!pieces) return true;
  return sum5(skin) > sum5(pieces) + 4;
}
// 2.87: the levels build (oak_levels.py: flat levels, upright walls, round holes and rounds; every face a plane, a
// cylinder or a round, sizes named) against the other finished build. It is the file one can change and machine from, so
// it stays when it is about as close: within 2 points per direction of pieces unless the pieces have fewer faces, and
// within 4 points per direction of a skin (a skin copies the scan, wear and warp included).
function levelsWin(levels, other, kind, faces) {
  if (!levels) return false;
  if (!other) return true;
  // 2.106 (better a bit off the scan, but a real part with a logical design):
  // against a skin the clean part is the answer when the scan lies on it (85 % within 0.5 mm), whatever the way back
  // says: the clean part closes what a scan leaves open (the demo part's back: 88 % and 68 %, 60 real faces).
  if (kind === 'skin') return sum5(levels) >= sum5(other) - 8 || levels.w05 >= 85;
  if (sum5(levels) > sum5(other) + 4) return true;
  // 2.93: with less than half the pieces' faces it may be as far behind as behind a skin (the race bracket from its
  // sides: 699 flat and round faces against 2,074 faces, half of them splines; closer to the TRUE part than the pieces
  // are, and the one whose sizes can be changed)
  const half = !!(faces && faces.pieces && faces.levels && 2 * faces.levels <= faces.pieces);
  if (sum5(levels) < sum5(other) - (half ? 8 : 4)) return false;
  return !(faces && faces.pieces && faces.levels && faces.pieces < faces.levels);
}
// Close enough on its own that no other build is tried (the stepped block: 8 seconds instead of 7 minutes).
// 2.99: a part that IS flat levels along one direction but has openings from the side that are not round (a slot, a
// window) builds as levels with those openings filled. Built from its sides as well, the sides build takes over when
// scan and part lie clearly closer to each other (both ways, within 0.5 mm).
// Not with many times the faces (round 299, the demo box: 3,993 faces of thin strips took the place of 141).
// 2.116: with more faces than the levels build and only a little closer at 0.5 mm, not when the levels build lies far
// closer at 0.1 mm (a plate with a boss: 65 % against 34 % within 0.1 mm, the sides build 4 points ahead at 0.5).
// 2.152: the many-faces bar does not hold for a sides build of at most 300 faces that lies far closer (15 points
// within 0.5 mm, both ways together): an X end idler's levels build, 52 faces at 75/83 %, had lost its belt window and
// channels, and the sides build that has them, 249 faces at 91/88 %, was turned down for one face over the bar.
// 2.161: and a sides build of real faces only takes over from a levels build with a free-form patch when it is no
// further off (within 0.5 and within 0.1 mm) and has at most twice the faces: clean faces beat a patch.
const sidesCleaner = (sides, levels, faces) => !!sides && !!levels && !!faces && faces.patch === true && sum5(sides) >= sum5(levels) && sum1(sides) >= sum1(levels) && faces.sides <= 2 * faces.levels + 20;
// 2.196: and from a levels build whose sloping faces were cut into its blocks afterwards (it draws a part along one
// direction that has faces along none), when the sides build is no further off within 0.5 mm, closer within 0.1 mm
// (3 points, both ways together) and has at most twice the faces: a chain spacer's levels build, 16 faces with its
// four chamfers cut, had lost the seats of its two holes that the sides build, 26 faces, draws.
const sidesTruer = (sides, levels, faces) => !!sides && !!levels && !!faces && faces.slopes > 0 && sum5(sides) >= sum5(levels) && sum1(sides) >= sum1(levels) + 3 && faces.sides <= 2 * faces.levels + 20;
const sidesBetter = (sides, levels, faces) => sidesCleaner(sides, levels, faces) || sidesTruer(sides, levels, faces) || sidesBetter0(sides, levels, faces);
const sidesBetter0 = (sides, levels, faces) => !!sides && !!levels && sum5(sides) > sum5(levels) + 2 && !(faces && faces.sides > 4 * faces.levels + 40 && !(faces.sides <= 300 && sum5(sides) >= sum5(levels) + 15))
  && !(faces && faces.sides > faces.levels && sum5(sides) <= sum5(levels) + 6 && sum1(sides) < sum1(levels) - 20)
  // 2.139: nor with half as many faces again when the levels build is already close (90 % both ways within 0.5 mm),
  // the sides build is at most 10 points ahead there and no closer at 0.1 mm (a joint plate: 208 tidy faces at
  // 94/94 % gave way to 356 faces of strips at 97/98 %). A tidy part a little off beats a closer one in strips.
  && !(faces && faces.sides > 1.5 * faces.levels && sum5(levels) >= 180 && sum5(sides) <= sum5(levels) + 10 && sum1(sides) <= sum1(levels));
// Worth trying at all: whenever the levels build is not close. (Until 2.116 only from 80 % within 0.5 mm, to save
// the minutes the sides take; a block worked from two sides, 76 %, then kept its filled-in levels build. The result
// matters more than the time.) Under 50 % the levels build is no starting point and the other builds decide.
// 2.161: a close levels build that holds a free-form patch (not all of its surface flat or round) is tried from its
// sides too: they draw the same place with real faces when they can (the Prusa belt holder's bolt hole and groove).
// 2.196: and so is one whose sloping faces were cut into its blocks afterwards.
const sidesWorthTrying = (s, build) => !!s && s.w05 >= 50 && (!levelsDone(s) || !!(build && typeof build.simple_area === 'number' && build.simple_area < 99.5) || !!(build && build.slopes > 0));
const levelsDone = s => !!s && s.w05 >= 97 && (typeof s.b05 !== 'number' || s.b05 >= 95);
// Worth keeping next to a closer skin, as the clean version (a warped print: the skin follows the warp).
const levelsKept = s => !!s && s.w05 >= 70;
// 2.89: a part drawn from its three sides (flat faces and cylinders only) is kept as the clean version next to closer
// pieces or a closer skin when it is a fair copy itself.
const sidesKept = s => !!s && s.w05 >= 85;
// The picker's answer and the pieces' score decide whether the skin is built at all.
function wantsSkin(pick, pieces) {
  if (!pick || !Array.isArray(pick.share)) return false;
  if (pick.first === 'skin') return true;
  const seen = typeof pick.with_holes === 'number' ? pick.with_holes : pick.share[pick.axis];   // 2.86: round holes found in the unseen rest count as seen
  return !!(pieces && pieces.w05 < 90 && seen > 0.85) || (!pieces && seen > 0.85);
}

// 2.81: part-way through the lofts, before holes are cut again: only a part that has gone far off is stopped.
function farWorse(a, b) {
  if (!b) return false;
  if (!a) return true;
  return a.w05 < b.w05 - 10 || (typeof a.b05 === 'number' && typeof b.b05 === 'number' && a.b05 < b.b05 - 15);
}
// How long the lofts may run (seconds) and when they are first checked.
const LOFT_S = Number(process.env.OAK_LOFT_S) || 420, LOFT_CHECK_S = 180, LOFT_EVERY_S = 180;   // first check at 3 min: the race bracket's lofts (about 1-2 min on the test PC) are not checked at all

// 2.202: is the PC's memory nearly full (under 8 % of it free, and at least under 2 GB)? Then the model is not held
// awake while Oakbloom builds a part on the processor.
const memoryTight = (free, total) => Number.isFinite(free) && Number.isFinite(total) && total > 0 && free < Math.max(2 * 2 ** 30, 0.08 * total);
// 2.204: the places a comparison lists (compare()'s own lines), as lines for Oakbloom's answer to the user: the three
// furthest each way, from 0.5 mm.
function saidPlaces(text) {
  const L = String(text || '').split('\n');
  const from = head => { const i = L.findIndex(l => l.startsWith(head)), out = []; for (let q = i + 1; i >= 0 && q < L.length && L[q].startsWith('- '); q++) { const m = /^- (.+): up to ([\d.]+) mm$/.exec(L[q]); if (m && +m[2] >= 0.5) out.push(`${m[1]} (up to ${m[2]} mm)`); } return out.slice(0, 3); };
  const lacks = from('Places where the scan has shape the model does not match'), extra = from('Places where the model has surfaces the scan does not have'), out = [];
  if (lacks.length) out.push(`- Shape in the scan that this part does not have, furthest first: ${lacks.join('; ')}.`);
  if (extra.length) out.push(`- Surface on this part that the scan does not have: ${extra.join('; ')}.`);
  if (out.length) out.push('  These are the orange and red places in the picture; check them before using the part.');
  return out;
}
// 2.212: what a build wrote about its finished part before it went on to the part's feature list (cad/oak_levels.py,
// _in_case), when the CAD program was ended there: read once and taken away. null when there is none from this build.
function savedPart(step, since) {
  const fs = require('fs'), f = String(step).replace(/\.step$/i, '') + '-saved.json';
  try {
    const fresh = p => fs.statSync(p).mtimeMs >= since - 2000;
    if (!fresh(f)) { fs.unlinkSync(f); return null; }
    const info = JSON.parse(fs.readFileSync(f, 'utf8')); fs.unlinkSync(f);
    return info && info.valid && !info.err && fresh(step) ? info : null;
  } catch { return null; }
}
module.exports = { memoryTight, savedPart, saidPlaces, skinWins, wantsSkin, levelsWin, sidesBetter, sidesWorthTrying, levelsDone, levelsKept, sidesKept, readJson, farWorse, LOFT_S, LOFT_CHECK_S, LOFT_EVERY_S, commands, failedSketches, recuts, retries, checks, checksNote, fillCommands, loftCommands, edgeCommands, runEdges, notWorse, run, failed, nameFor, progress, to3d, GAIN, MORE_ROUNDS, MAX_ROUNDS, FAIL_RUN, SAME_ERROR };
