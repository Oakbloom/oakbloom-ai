// Oakbloom Core - 2.202: what a step does, in plain words, for the person: on the step's line in the chat, and on the card
// that asks before a connected program changes something ("CadQuery: batch" said nothing). Read from the call itself, so
// the model neither writes nor sees any of it. The CAD commands are the ones CadQuery and SolidCraft share.
'use strict';

// Short text for one line: cut between two words, never inside one, and with … where something was left out.
function cut(text, max) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const part = t.slice(0, max - 1), at = /\s/.test(t[max - 1]) ? part.length : part.lastIndexOf(' ');
  return (at > max * 0.5 ? part.slice(0, at) : part).replace(/[\s,;:.(–-]+$/, '') + '…';   // one very long word (a path) is cut where it must be
}

const round = n => String(Math.round(n * 100) / 100);
// A size as a number of mm, or null when it is a named value or a sum ("width / 2").
const num = v => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm)?\s*$/.exec(String(v == null ? '' : v)); return m ? Number(m[1]) : null; };
const mm = v => { const n = num(v); return n === null ? `“${cut(v, 40)}”` : `${round(Math.abs(n))} mm`; };
const list = v => (Array.isArray(v) ? v : []);
const nameOf = v => `“${cut(v, 40)}”`;
const fileOf = v => cut(String(v || '').split(/[\\/]/).pop() || 'a file', 80);
const some = (n, one, many = one + 's') => (n === 1 ? `a ${one}` : `${n} ${many}`);

function outline(cmd, p) {
  if (/^sketch\.circle/.test(cmd)) { const d = p.diameter != null ? p.diameter : num(p.radius) === null ? null : 2 * num(p.radius); return { kind: 'circle', d: d === null ? null : mm(d), at: list(p.center).map(num), r: num(d) / 2 }; }
  if (/^sketch\.rectangle/.test(cmd)) {
    if (cmd === 'sketch.rectangle.center' && p.size != null) { const s = list(p.size).map(num), at = list(p.center || [0, 0]).map(num); return s.length === 2 && at.length === 2 && ![...s, ...at].includes(null) ? { kind: 'rectangle', w: Math.abs(s[0]), h: Math.abs(s[1]), at } : { kind: 'rectangle' }; }
    const c = list(p.center || [0, 0]).map(num), k = list(p.corner).map(num), ok = cmd === 'sketch.rectangle.center' && c.length === 2 && k.length === 2 && ![...c, ...k].includes(null);
    return ok ? { kind: 'rectangle', w: 2 * Math.abs(k[0] - c[0]), h: 2 * Math.abs(k[1] - c[1]), at: c } : { kind: 'rectangle' };
  }
  return { kind: 'drawn' };
}
const within = (a, b) => b.w !== undefined && a.at.length === 2 && !a.at.includes(null) && a.r > 0 && Math.abs(a.at[0] - b.at[0]) + a.r <= b.w / 2 && Math.abs(a.at[1] - b.at[1]) + a.r <= b.h / 2;
// "2 holes, 5 mm across" (or "round holes" when they differ)
const holes = l => { const same = l.every(c => c.d && c.d === l[0].d); return `${some(l.length, 'round hole')}${same ? `, ${l[0].d} across` : ''}`; };

const outlineOf = n => (n ? `the outline ${nameOf(n)}` : 'the outline just drawn');
// What an extrusion makes or cuts, from the outlines drawn for it in the same call.
function extrude(p, sketch) {
  const items = sketch ? sketch.items : [], through = !!p.through_all, thick = p.distance == null ? '' : mm(p.distance), circles = items.filter(i => i.kind === 'circle'), box = items.find(i => i.kind === 'rectangle');
  const known = items.length > 0 && !p.within, op = p.operation || 'new';
  if (op === 'cut') {
    const deep = through ? ', all the way through' : thick ? `, ${thick} deep` : '';
    if (known && circles.length === items.length) return `Cut ${holes(circles)}${deep}`;
    if (known && items.length === 1 && box && box.w !== undefined) return `Cut an opening of ${round(box.w)} × ${round(box.h)} mm${deep}`;
    return `Cut out ${outlineOf(p.sketch)}${deep}`;
  }
  const verb = op === 'new' ? 'Make' : op === 'join' ? 'Add' : null;
  if (!verb) return `Use ${outlineOf(p.sketch)} (${cut(op, 30)})${thick ? `, ${thick}` : ''}`;
  if (known && items.length === 1 && circles.length === 1 && circles[0].d) return `${verb} a cylinder, ${circles[0].d} across${thick ? ` and ${thick} long` : ''}`;
  if (known && box && box.w !== undefined && num(p.distance) !== null && items.every(i => i === box || (i.kind === 'circle' && within(i, box)))) return `${verb} a block of ${round(box.w)} × ${round(box.h)} × ${thick}${circles.length ? `, with ${holes(circles)}` : ''}`;
  return `${verb} a shape from ${outlineOf(p.sketch)}${thick ? `, ${thick} thick` : ''}`;
}

// The calls of a CAD program as lines for a person, or null when they are not CAD commands. { command, params } or { id, params }.
const CAD = /^(sketch|solid|parameters|file|timeline|inspect)\.[a-z_.]+$/;
function cadLines(tool, args) {
  const a = args || {}, calls = tool === 'batch' ? list(a.commands) : tool === 'call_command' ? [a] : [];
  const steps = calls.map(c => ({ cmd: String((c && (c.command || c.id)) || ''), p: (c && c.params && typeof c.params === 'object' && !Array.isArray(c.params) && c.params) || {} }));
  if (!steps.length || !steps.every(s => CAD.test(s.cmd))) return null;
  const sketches = new Map(), lines = [], at = n => { if (!sketches.has(n)) sketches.set(n, { items: [], used: false }); return sketches.get(n); };
  let last = null;
  for (const { cmd, p } of steps) {
    if (cmd === 'sketch.create') { last = p.name; at(last); }
    else if (/^sketch\./.test(cmd)) at(p.sketch || p.name || last).items.push(outline(cmd, p));
    else if (cmd === 'solid.extrude') { const name = p.sketch || last, s = sketches.get(name); if (s) s.used = true; lines.push(extrude({ ...p, sketch: name }, s)); }   // 2.209: SolidCraft takes the last outline when none is named
    else if (cmd === 'solid.hole') lines.push(`Drill a hole, ${mm(p.diameter)} across, ${p.depth == null ? 'all the way through' : `${mm(p.depth)} deep`}`);
    else if (cmd === 'solid.fillet' || cmd === 'solid.chamfer') {
      const f = list(p.faces).length, e = list(p.edges).length, what = [e && some(e, 'edge').replace(/^a /, 'an '), f && `the edges of ${some(f, 'face')}`].filter(Boolean).join(' and ') || 'edges';
      lines.push(cmd === 'solid.fillet' ? `Round ${what}, radius ${mm(p.radius)}` : `Bevel ${what}, ${mm(p.distance)}`);
    } else if (cmd === 'solid.pattern.circular') lines.push(`Repeat ${[].concat(p.features || 'the last shape').map(nameOf).join(', ')} in a circle, ${cut(p.count, 20)} in all`);
    else if (cmd === 'solid.loft') { for (const s of list(p.sections)) { const k = sketches.get(s && typeof s === 'object' ? s.sketch : s); if (k) k.used = true; } lines.push('Make a smooth shape from one outline to another'); }
    else if (cmd === 'parameters.add') lines.push(`Name a size: ${cut(p.name, 40)} = ${cut(p.expression, 40)}`);
    else if (cmd === 'parameters.change') for (const [k, v] of Object.entries((p.changes && typeof p.changes === 'object' && p.changes) || {})) lines.push(`Change ${cut(k, 40)} to ${cut(typeof v === 'number' ? `${v} mm` : v, 40)}`);
    else if (cmd === 'file.new') lines.push('Start a new, empty part');
    else if (cmd === 'file.open') lines.push(p.path ? `Open the part ${fileOf(p.path)}` : 'Open a part');
    else if (/^file\.(export|save)/.test(cmd)) lines.push(p.path ? `Save ${/^file\.export/.test(cmd) ? 'the part' : 'the design'} as ${fileOf(p.path)}` : 'Save the design');
    else if (/^inspect\.|\.list$/.test(cmd)) lines.push('Read the sizes of the part');
    else if (/^timeline\.(edit|redefine)$/.test(cmd) && p.feature != null) {                        // 2.209: "Run timeline edit" said nothing
      const set = Object.entries((p.set && typeof p.set === 'object' && !Array.isArray(p.set) && p.set) || {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).slice(0, 3).map(([k, v]) => `${cut(k.replace(/_/g, ' '), 30)} = ${cut(v, 30)}`);
      lines.push(`Change the step ${nameOf(p.feature)}${set.length ? `: ${set.join(', ')}` : ''}`);
    } else if (cmd === 'timeline.delete' && (p.feature != null || list(p.features).length)) lines.push(`Take away the step ${(p.feature != null ? [p.feature] : p.features).map(nameOf).join(', ')}`);
    else lines.push(`Run ${cmd.replace(/[._]+/g, ' ')}`);   // a command with no words of its own here
  }
  for (const [name, s] of sketches) if (!s.used && name && (s.items.length || !lines.length)) lines.push(`Draw the outline ${nameOf(name)}`);
  const out = [];   // the same line several times is said once
  for (const l of lines) { const o = out.find(x => x.l === l); if (o) o.n++; else out.push({ l, n: 1 }); }
  return out.map(o => (o.n > 1 ? `${o.l} (${o.n} times)` : o.l));
}

// 2.209: the files that a longer piece of code names, whole: the line above is cut (seen: in the middle of the path a picture went to).
function filesIn(v) {
  if (typeof v !== 'string' || v.length <= 120) return [];
  const all = [...new Set([...v.matchAll(/(["'])((?:[A-Za-z]:[\\/]|~?\/)[^"'\n]{2,240})\1/g)].map(m => m[2].replace(/\\\\/g, '\\')))];
  return all.length ? [...all.slice(0, 4).map(f => `names the file or folder: ${f}`), ...(all.length > 4 ? [`and ${all.length - 4} more, under Details`] : [])] : [];
}
// 2.209: everything a step is given, as a person reads it: a program as its own lines (seen: one long line of JSON with \n in it, for code the
// user says yes to). Characters that cannot be seen, or that turn the text around, are written out.
const SEEN = s => s.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const WHOLE = 60000;
function details(args) {
  const lines = [], put = (key, v, ind) => {
    if (v && typeof v === 'object' && Object.keys(v).length) { lines.push(`${ind}${key}`); for (const [k, x] of Object.entries(v)) put(Array.isArray(v) ? `${+k + 1}.` : `${SEEN(k).replace(/\n/g, ' ')}:`, x, ind + '  '); return; }
    const t = typeof v === 'string' ? SEEN(v) : JSON.stringify(v);
    if (t.includes('\n')) lines.push(`${ind}${key}`, ...t.split('\n').map(l => `${ind}  ${l}`)); else lines.push(`${ind}${key} ${t}`);
  };
  for (const [k, v] of Object.entries(args || {})) if (v !== undefined) put(`${SEEN(k).replace(/\n/g, ' ')}:`, v, '');
  const all = lines.join('\n'); return all.length > WHOLE ? `${all.slice(0, WHOLE)}\n[${(all.length - WHOLE).toLocaleString('en-US')} more characters are not shown here]` : all;
}
const SHOWN = 8;
// The lines on the card that asks: the CAD steps, or the call's own short values ("path: C:\…"). [] when the name says it all.
function plainLines(tool, args) {
  if (tool === 'screenshot') return [`Take a picture of the part${args && args.path ? ` and save it as ${fileOf(args.path)}` : ''}`];
  const cad = cadLines(tool, args);
  if (cad) return cad.length > SHOWN ? [...cad.slice(0, SHOWN - 1), `and ${cad.length - SHOWN + 1} more steps, all under Details`] : cad;
  return Object.entries(args && typeof args === 'object' && !Array.isArray(args) ? args : {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) && String(v).trim())
    .slice(0, 5).flatMap(([k, v]) => [`${cut(k.replace(/_/g, ' '), 40)}: ${cut(v, 120)}`, ...filesIn(v)]);
}
// "make a block of 40 × 30 × 5 mm, and 3 more": the first thing that is made or changed, for the step's line. null when it is no CAD step.
function cadShort(tool, args) {
  const l = cadLines(tool, args); if (!l || !l.length) return null;
  const main = l.find(x => !/^(Start|Draw|Name|Read)/.test(x)) || l[0];
  return cut(main[0].toLowerCase() + main.slice(1), 80) + (l.length > 1 ? `, and ${l.length - 1} more` : '');
}

module.exports = { details, cut, plainLines, cadShort };
