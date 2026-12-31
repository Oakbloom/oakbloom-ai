// Scan to CAD: Oakbloom's own build of a part from a scan, with no words for the model. Until 2.213 this stood in the app's
// lib/agent.js; the tool loop there now asks for a job here, once per answer (see lib/agent.js, "scanJob").
// job(ctx) -> { build, tell, answer, instead, note, short, worse, shots, takeShots, inWork }
//   ctx: chatId, model, llama, emit, signal, tools, connectors, cadCall(), cadName(), partsDir(), appFiles (a Set: the part
//   files Oakbloom itself wrote), saveImage, buildPictures, sv() (the user writes Swedish),
//   nameFor(dir, scan, tag, ext) (the part's own file name; the app keeps other chats' parts apart, from 2.215).
'use strict';
const path = require('node:path');
const { lib } = require('../host');
const p3 = lib('parts3d');
const BP = require('./bestpart');
const SS = require('./scansay');
const OFF = { has: n => String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).includes(n) };

function job({ chatId, model, llama, emit, signal, tools, connectors, cadCall, cadName, partsDir, appFiles, saveImage, buildPictures = true, sv = () => false, nameFor = BP.nameFor }) {
  let inWork;                   // the design script the size commands now work on
  // 2.62: what Oakbloom added to the pieces, for the notes: " (with 38 slabs for slopes and ribs and 27 rounded edges and chamfers)".
  const extrasOf = b => { const x = [b.slabs ? (b.slabKind === 'loft' ? `smooth lofts for slopes and ribs` : `${b.slabs} slab${b.slabs > 1 ? "s" : ""} for slopes and ribs`) : '', b.edges ? `${b.edges} rounded edge${b.edges > 1 ? "s" : ""} and chamfer${b.edges > 1 ? "s" : ""}` : ''].filter(Boolean); return x.length ? ` (with ${x.join(' and ')})` : ''; };
  // 2.91: after a build of its own that is finished, Oakbloom writes the answer itself from what it built and measured.
  // (Test rounds 287-290: the model's own text after a correct build invented counterbores, a keyway, a bolt circle,
  // and took minutes to write.) Facts only: what the build's own result holds.
  const describe = b => {
    const k = b.levels || b.skin || {}, sc = b.score || {}, pc = v => (typeof v === 'number' ? Math.round(v) : null);
    const group = ds => { const m = new Map(); for (const d of ds) { const key = (+d).toFixed(1); m.set(key, (m.get(key) || 0) + 1); } return [...m].map(([d, n]) => `${n > 1 ? n + ' × ' : ''}⌀ ${d} mm`).join(', '); };
    const lines = [`The part is built and saved as a STEP file: ${b.step}`, ''];
    const kinds = k.kinds ? Object.entries(k.kinds).sort((a, c) => c[1] - a[1]).map(([n, c]) => `${c} ${({ PLANE: 'flat', CYLINDER: 'cylinder', CONE: 'cone', TORUS: 'rounded', BSPLINE: 'free-form', BSPLINE_SURFACE: 'free-form', SPHERE: 'ball', REVOLUTION: 'turned', EXTRUSION: 'swept' })[n] || n.toLowerCase()}`).join(', ') : '';
    if (k.faces) lines.push(`- One solid of ${k.faces} faces${kinds ? ` (${kinds})` : ''}${k.volume ? `, volume ${Math.round(k.volume).toLocaleString('en-US')} mm³` : ''}.`);
    const rh = (k.round_holes || []).filter(d => d >= 1), sh = (k.side_holes || []).map(h => h.d).filter(d => d >= 1);
    if (rh.length) lines.push(`- Round holes and round outlines, as measured: ${group(rh)}.`);
    if (sh.length) lines.push(`- Round holes from the side: ${group(sh)}.`);
    for (const q of k.patterns || []) lines.push(q.grid
      ? `- ${q.grid[0] * q.grid[1]} of ⌀ ${q.hole_d} mm in ${q.grid[0]} × ${q.grid[1]}, ${[q.grid[0] > 1 && q.dx, q.grid[1] > 1 && q.dy].filter(Boolean).map(v => v + ' mm').join(' and ')} apart (named sizes).`
      : `- ${q.n} of ⌀ ${q.hole_d} mm equally spaced on a circle of ⌀ ${q.d} mm (a named size).`);
    // 2.114: a cast part's own features, each a body of its own in the build.
    if (k.cast) { const cf = [k.ribs ? `${k.ribs} straight rib${k.ribs > 1 ? 's' : ''}` : '', k.ramps ? `${k.ramps} sloping flat face${k.ramps > 1 ? 's' : ''}` : '', k.round_bodies ? `${k.round_bodies} round bod${k.round_bodies > 1 ? 'ies' : 'y'} lying at an angle` : ''].filter(Boolean); if (cf.length) lines.push(`- Built as a cast part, with ${cf.join(', ')}.`); }
    if (k.mirror && !k.sides) lines.push(`- Its outlines are their own mirror image ${k.mirror > 1 ? 'both ways' : 'one way'}, and are drawn exactly so.`);
    if (k.sheet && k.sheet.t) lines.push(`- A sheet of ${k.sheet.t} mm seen on edge${(k.sheet.bends || []).length ? `, bent with inside radius ${[...new Set(k.sheet.bends)].join(' and ')} mm` : ''} (thickness${(k.sheet.bends || []).length ? ' and bend radius are named sizes' : ' is a named size'}).`);
    const rr = (k.rounds || []).filter(r => r.built !== 0);
    if (rr.length) lines.push(`- Rounded edges: ${rr.map(r => `r ${r.r} mm on ${r.edges}`).join(', ')}.`);
    // 2.98: rounds the scan shows on edges that are sharp here (the CAD kernel could not round nearly all edges of that
    // size): measured, so that they can be added afterwards. The four sizes with the most length.
    const sharp = (k.rounds_seen || []).filter(r => !r.built).sort((a, c) => c.mm - a.mm).slice(0, 4);
    if (sharp.length) lines.push(`- Rounded in the scan, left sharp here (measured, to add afterwards): ${sharp.map(r => `r ${r.r} mm on ${r.edges} ${r.inside ? 'inside' : 'outside'} edge${r.edges > 1 ? 's' : ''}`).join(', ')}.`);
    // 2.106: what the build simplified or could not make, in its own words (the rounds are in the line above).
    const lo = (k.left_out || []).filter(t => !/ rounded (inside|outside) edges of r /.test(t));
    if (lo.length) lines.push(`- Simplified or left out: ${lo.join('; ')}.`);
    if ((k.drafts || []).length) lines.push(`- Walls with a draft: ${k.drafts.map(d => `${d.deg}° on ${d.walls}`).join(', ')}.`);
    const w = [[0.1, sc.w01], [0.3, sc.w03], [0.5, sc.w05]].filter(x => pc(x[1]) !== null);
    if (w.length) lines.push(`- Against the scan: ${w.map(([t, v]) => `${pc(v)} % within ${t} mm`).join(', ')}.`);
    // 2.204: where it is off, not only how much: the comparison's own list of places (it stood in the model's tool
    // result only; the answer gave percentages while a pocket's walls were 2 mm too thick). The three furthest each
    // way, from 0.5 mm; none is said plainly too.
    if (b.compare && b.compare.text && !OFF.has('saidplaces')) lines.push(...BP.saidPlaces(b.compare.text));
    return lines.join('\n');
  };
  // 2.74: with CadQuery the design is a Python script: its named sizes stand at its top, and running it writes the STEP again.
  // 2.125: where the part is as a CAD program's own features (said to the user once; about 45 tokens).
  const featNote = k => (k && k.features ? ` The same part as features (${k.features.features} sketched shapes, drafts, fillets and holes, driven by ${k.features.sizes} named sizes) is in ${k.features.file}: \`solidcraft-cli run\` on that file with \`--save part.sc\` makes a SolidCraft design to work on.${k.features.left_out.length ? ` Not in it: ${k.features.left_out.join(', ')}.` : ''}` : '');
  const designNote = b => (b && b.method === 'skin' ? skinNote(b) : b && b.method === 'levels' ? levelsNote(b) : b && b.design && svNote(b) ? svNote(b) : b && b.design ? `\n\n*Oakbloom saved the design with its sizes as named values (${b.names.slice(0, 6).join(', ')}${b.names.length > 6 ? ', …' : ''}) in ${b.design}: ${/\.py$/i.test(b.design) ? 'a CadQuery script with the named values at its top; change one and run the script again (with CadQuery) to get the new STEP and STL' : `it opens in ${b.program || 'the CAD program'}, where changing a value changes the part`}. A STEP file opens in any CAD program, but as a plain solid without the named sizes.${b.checks && BP.checksNote(b.checks) ? ' ' + BP.checksNote(b.checks) : ''}${cleanNote(b, 'the pieces copy from the scan as sloped and free-form faces')}*` : b && b.clean ? `\n\n*Oakbloom:${cleanNote(b, 'the pieces copy from the scan as sloped and free-form faces')}*` : '');
  // 2.213: the same for a Swedish chat, when the design is a CadQuery script (seen: an English paragraph under a Swedish answer).
  const svNote = b => (sv() && /\.py$/i.test(b.design) ? SS.pieces(b, BP.checksNote(b.checks, true)) : '');
  // 2.89: the clean version kept next to a closer skin or closer pieces.
  const cleanNote = (b, left) => (b && b.clean ? ` A clean version ${b.clean.sides ? 'drawn from the part\'s three sides, flat faces and cylinders only' : 'from flat levels, straight walls and round holes'} (${b.clean.faces} faces, ${Math.round(b.clean.w05)} % of the scan within 0.5 mm, sizes named) is saved too: ${b.clean.design || b.clean.step}. It leaves out what ${left}.` : '');
  // 2.87: the same for a part built from real faces (for the user only, never sent to the model).
  const levelsNote = b => { const k = b.levels || {}, n = (k.rounds || []).reduce((a, r) => a + r.edges, 0), nc = (k.chamfers || []).reduce((a, r) => a + r.edges, 0), o = b.other;
    // 2.106: a build that holds sloping, curved or round bodies must not say that they are missing (round 2106b, the demo part)
    const curved = Object.keys(k.kinds || {}).some(t => !/^(PLANE|CYLINDER|TORUS)$/.test(t));
    // 2.114: the cast-part build (oak_cast.py). 2.122: with its own script when the build could write one.
    if (k.cast) return `\n\n*Oakbloom built this part as a cast part: seen from above and from below it is flat levels with whole outlines of straight lines and arcs, one inside the other${k.ribs ? ', its thin ribs as straight bars' : ''}${k.round_bodies ? ', its round bodies lying at an angle as cylinders with their bores' : ''}${k.ramps ? ', its sloping floor as flat sloping faces' : ''}. One solid of ${k.faces} faces, flat faces and cylinders only, ${Math.round(b.score.w05)} % of the scan within 0.5 mm${o && o.w05 !== null ? ` (${o.kind === 'skin' ? 'a smooth skin over the scan' : 'the build from pieces'} reached ${Math.round(o.w05)} %)` : ''}. Walls are drawn upright and edges sharp: draft and rounded edges are left to add afterwards. ${b.design ? `Its level heights, rib widths and round sizes are named values in ${b.design}: a CadQuery script that makes the part again step by step; change one and run the script again (with CadQuery) to get the new STEP and STL.` : 'This build has no script with named sizes.'}${o ? ` The ${o.kind === 'skin' ? 'skin' : 'version built from pieces'} is saved too: ${o.kind === 'skin' ? o.step : o.design || o.step}.` : ''}*`;
    if (k.sides) return `\n\n*Oakbloom built this part from real faces, as what its ${k.sides === 3 ? 'three' : 'two'} sides agree on: seen along each direction it is flat levels and upright walls drawn as straight lines and arcs${(k.round_holes || []).length ? `, with ${k.round_holes.length === 1 ? 'a round hole' : k.round_holes.length + ' round holes'}` : ''}. One solid of ${k.faces} faces, ${curved ? 'flat faces, cylinders and the sloping and curved bodies it found' : 'flat faces and cylinders only'}, ${Math.round(b.score.w05)} % of the scan within 0.5 mm${o && o.w05 !== null ? ` (${o.kind === 'skin' ? 'a smooth skin over the scan' : 'the build from pieces'} reached ${Math.round(o.w05)} %)` : ''}. ${curved ? `Rounded edges${k.layers ? '' : ' and faces hidden behind others from all three sides'}` : `Sloped and free-form faces${k.layers ? ' and rounded edges' : ', rounded edges and faces hidden behind others from all three sides'}`} are not in it.${b.design ? ` Its sizes are named values (${b.names.slice(0, 6).join(', ')}${b.names.length > 6 ? ', …' : ''}) in ${b.design}: a CadQuery script; change one and run the script again (with CadQuery) to get the new STEP and STL.` : ''}${featNote(k)}${o ? ` The ${o.kind === 'skin' ? 'skin' : 'version built from pieces'} is saved too: ${o.kind === 'skin' ? o.step : o.design || o.step}.` : ''}*`;
    return `\n\n*Oakbloom built this part from real faces: ${k.levels[0] + k.levels[1]} flat levels, ${(k.drafts || []).length ? `walls drawn as straight lines and arcs (those that lean in the scan with their draft of ${k.drafts.map(d => d.deg).join(' and ')} degrees)` : 'upright walls drawn as straight lines and arcs'}${(k.round_holes || []).length ? `, ${k.round_holes.length === 1 ? 'a round hole' : k.round_holes.length + ' round holes'}` : ''}${(k.side_holes || []).length ? `, ${k.side_holes.length === 1 ? 'a hole' : k.side_holes.length + ' holes'} from the side` : ''}${n ? ` and ${n} rounded edge${n > 1 ? 's' : ''}` : ''}${nc ? ` and ${nc} chamfered edge${nc > 1 ? 's' : ''}` : ''}. One solid of ${k.faces} faces, ${Math.round(b.score.w05)} % of the scan within 0.5 mm${o && o.w05 !== null ? ` (${o.kind === 'skin' ? 'a smooth skin over the scan' : 'the build from pieces'} reached ${Math.round(o.w05)} %)` : ''}. ${curved ? 'Chamfers' : 'Sloped and free-form faces, chamfers'} and openings from the side that are not round holes are not in it.${b.design ? ` Its sizes are named values (${b.names.slice(0, 6).join(', ')}${b.names.length > 6 ? ', …' : ''}) in ${b.design}: a CadQuery script; change one and run the script again (with CadQuery) to get the new STEP and STL.` : ''}${featNote(k)}${o ? ` The ${o.kind === 'skin' ? 'skin' : 'version built from pieces'} is saved too: ${o.kind === 'skin' ? o.step : o.design || o.step}.` : ''}*`; };
  // 2.84: the same for a part built as a skin (for the user only, never sent to the model).
  const skinNote = b => { const k = b.skin || {}, sh = k.side_holes || [], dia = sh.slice(0, 4).map(h => `⌀ ${h.d} mm`).join(', ');
    return `\n\n*Oakbloom built this part as two smooth surfaces, one over the scan's top and one over its bottom, closed by the outline${k.holes ? ' and the holes that go through' : ''}${sh.length ? `, with ${sh.length === 1 ? 'the round hole' : `the ${sh.length} round holes`} it found from the side cut in (${dia}${sh.length > 4 ? ', …' : ''})` : ''}: one solid, ${Math.round(b.score.w05)} % of the scan within 0.5 mm${b.pieces && b.pieces.w05 !== null ? ` (built from flat pieces it reached ${Math.round(b.pieces.w05)} %)` : ''}. It follows the scan closely, but its faces are not separate features, and openings from the side that are not round holes are not in it.${b.design && b.names.length > 2 ? ` The holes' sizes are named values (${b.names.slice(0, 5).join(', ')}${b.names.length > 5 ? ', …' : ''}) in ${b.design}: a CadQuery script; change one and run the script again (with CadQuery) to get the new STEP and STL.` : ''}${b.pieces ? ` The version built from pieces${b.pieces.design ? ', with named sizes,' : ''} is saved too: ${b.pieces.design || b.pieces.step}.` : ''}${cleanNote(b, 'the skin copies from the scan, wear and warp included')}*`; };
  // The pieces and cuts of part_sketches' answer built in the CAD program by Oakbloom itself, exported as
  // <scan>-pieces.step and .stl and compared with the scan. null when it cannot (no sketches, or not allowed).
  // 2.97: a small picture with each step of Oakbloom's own build, so the user can follow it. For the user only:
  // kept apart from the pictures a tool returns (never sent to the model, no tokens). Drawn by Oakbloom's own code
  // from the files the build has already written (about 0.1 s each; the scan itself about 1 s, left out when huge).
  let buildShots = [];
  const shot = (make, text) => {
    if (!buildPictures || !saveImage || signal.aborted) return;
    try { const im = make(); if (!im) return; const s = saveImage(im); buildShots.push({ id: s.id, text }); emit({ type: 'buildShot', image: s.id, text }); } catch {}
  };
  // The parts Oakbloom builds are already in the part's own axes (round 297: turned once more, they lay on their side).
  const partShot = (stl, text) => shot(() => { return p3.render([{ tri: p3.readMesh(stl), color: [110, 150, 205] }], { size: 640 }); }, text);
  const pct = sc => (sc ? `${Math.round(sc.w05)}\u00a0% of the scan within 0.5\u00a0mm` : 'not compared');
  // 2.202: one clock and one status line for the whole of Oakbloom's own build. The line is sent again every 30 s, so
  // its minutes move in every step (the longest ones, flat levels and the pieces, stood still for up to 20 minutes and
  // the job looked dead), and the minutes no longer start again at 0 when the pieces follow another build.
  let jobT0 = 0, jobLine = null, jobNote = '';
  let shortOf = false;          // 2.212: a build of this part broke off for lack of memory (said in the answer)
  const sayStage = () => emit({ type: 'status', text: `Oakbloom is building the part: ${jobLine}${jobNote} (${Math.round((Date.now() - jobT0) / 60000)} min so far)…` });
  const stage = t => { jobLine = t; sayStage(); };
  const buildPieces = async scan => {
    const data = p3.sketchesOf(scan), call = cadCall();
    if (!data || !call) return null;
    jobT0 = Date.now(); jobLine = null; jobNote = '';
    shortOf = false;
    const jobTick = setInterval(() => { if (jobLine && !signal.aborted) sayStage(); }, +process.env.OAK_STAGE_MS || 30000);
    // 2.70: the build can take over 5 minutes (round 269: 5-6.5 on the race bracket); the engine would put the model to
    // sleep and the next call would load it and read the whole chat again (65-82 s). Keep it awake while building.
    // 2.202: not when the PC's memory is nearly full. The build runs on the processor and needs memory of its own; a
    // model held awake beside it (about 18 GB on a 32 GB laptop) left 1.5 GB free and a 5 minute step took over 20.
    // The engine then puts the model to sleep after its usual idle time and loads it again for the answer.
    let toldTight = false;
    const awake = llama.keepAwake && !OFF.has('awake') ? setInterval(() => {
      const os = require('node:os');
      if (!OFF.has('awaketight') && BP.memoryTight(os.freemem(), os.totalmem())) { if (!toldTight) { toldTight = true; console.log(`[best] ${String(chatId).slice(0, 8)}: memory is nearly full (${Math.round(os.freemem() / 2 ** 20)} MB free): the model is not kept awake during the build`); } return; }
      llama.keepAwake(model);
    }, 90000) : null;
    try {
      try { await call('design.use', { design: null }); } catch {}   // a new build: the part of an earlier one is no longer the one in work
      const b = await buildBest(scan, data, call);
      // 2.93: when the part that stays is one Oakbloom built itself (levels, sides, skin), the CAD program's size commands
      // (parameters.list / parameters.change, which the model already knows) work on that part's script from here on,
      // and its files cannot be overwritten by the pieces design. (Round 291: asked for wider holes, the model changed
      // the pieces design and saved it over the clean STEP.)
      inWork = b && (b.method === 'levels' || b.method === 'skin') && b.design ? b.design : undefined;
      try { await call('design.use', { design: inWork || null }); } catch {}
      return b;
    } finally { if (awake) clearInterval(awake); clearInterval(jobTick); jobLine = null; }
  };
  // 2.84: two ways to build, and the closer one stays. Pieces from the sketches (above all for prismatic, machined
  // parts; editable, named sizes) and the skin (oak_skin.py: the scan's whole top and whole bottom as one smooth surface
  // each, closed by the outline walls; for castings, pressed and freeform parts whose surface a top and a bottom view
  // see almost all of). oak_skin's picker says which to try first, with no model call. A part with many pieces whose
  // skin already fits is not built from pieces as well (the aluminium cover: 15 s instead of 20 minutes).
  const buildBest = async (scan, data, call) => {
    const offs = String(process.env.OAK_OFF || '').split(','), id = String(chatId).slice(0, 8);
    if (offs.includes('skin') || !/cadquery/i.test(cadName() || '')) return buildPiecesNow(scan, data, call);
    let frame = null;
    try {
      const T = p3.readMesh(scan), own = T.length / 9 > 20 ? p3.partAxes(T) : null; if (own && p3.turnOf(own, T) > 0) frame = { axes: own.axes, centre: own.centre };
      if (T.length / 9 <= 500000) shot(() => p3.render([{ tri: frame ? p3.toFrame(T, frame) : T, color: [170, 172, 176] }], { size: 640 }), `The scan (${(T.length / 9).toLocaleString('en-GB')} triangles)`);
    } catch {}
    // 2.140: with SolidCraft connected, its own program builds the part's feature list before the list is handed out.
    let scExe = null; try { scExe = connectors && connectors.program ? connectors.program(/^solidcraft-cli$/i) : null; } catch {}
    const withSc = scExe ? { solidcraft: scExe } : {};
    const ask = async (c, q) => {
      const t0 = Date.now();
      try {
        const r = await call(c, q); if (!BP.failed(r)) return BP.readJson(r);
        const err = String(r && r.text).replace(/\s+/g, ' ');
        if (/more memory than Oakbloom lets/.test(err)) {
          // 2.212: the part itself was finished and only its feature list was not (cad/oak_levels.py, _in_case): it stays, without the list
          const saved = q.step && BP.savedPart(q.step, t0);
          if (saved) { console.log(`[best] ${id}: ${c} broke off for lack of memory after the part was saved; the part stays, without its feature list`); return { seconds: Math.round((Date.now() - t0) / 1000), ...saved }; }
          shortOf = true; console.log(`[best] ${id}: ${c} broke off for lack of memory`); return { err: 'it needed more memory than the CAD work may take' };
        }
        return { err: err.slice(0, 160) };
      } catch (e) { return { err: e.message }; }
    };
    stage('looking at what kind of part it is');
    const pick = await ask('scan.pick', { scan, ...(frame ? { frame } : {}) });
    if (!pick || pick.err) { console.log(`[skin] ${id}: no picker (${pick ? pick.err : 'no answer'}); pieces only`); return buildPiecesNow(scan, data, call); }
    console.log(`[skin] ${id}: a top and a bottom view see ${pick.share.map(x => Math.round(x * 100)).join('/')} % of the surface along x/y/z${pick.side_holes ? `, ${Math.round(pick.with_holes * 100)} % with the ${pick.side_holes} round holes found in the rest` : ''}: ${pick.first} first`);
    const dir = partsDir() || path.dirname(scan);
    const skin = async () => {
      if (signal.aborted) return null;
      const step = nameFor(dir, scan, 'skin', 'step'), stl = nameFor(dir, scan, 'skin', 'stl'), design = nameFor(dir, scan, 'skin', 'py');
      // each hole from the side is a cut through the two big surfaces (10-20 s): the line is sent again so its minutes move (round 286)
      const line = 'a smooth skin over the scan' + (pick.side_holes ? `, with ${pick.side_holes === 1 ? 'a hole' : pick.side_holes + ' holes'} from the side` : '');
      stage(line);
      const info = await ask('scan.skin', { scan, step, stl, design, ...(frame ? { frame } : {}) });
      if (!info || info.err || !info.valid) { console.log(`[skin] ${id}: not built (${info ? info.err || 'not one valid solid' : 'no answer'})`); return null; }
      stage('comparing the skin with the scan');
      // compared here without the chat's memory of earlier compares: this is Oakbloom choosing between its own two builds
      let c = null, score = null; try { c = p3.compare(stl, scan); score = c.score ? { ...c.score, scan, model: stl } : null; if (score) c.score = score; } catch {}
      partShot(stl, `A smooth skin over the scan: ${pct(score)}`);
      console.log(`[skin] ${id}: built in ${info.seconds} s, cell ${info.cell} mm, ${info.holes} holes, ${(info.side_holes || []).length} from the side${(info.side_holes_left_out || []).length ? ` (${info.side_holes_left_out.map(h => '⌀ ' + h.d).join(', ')} found but left out: the cut failed)` : ''}, volume ${Math.round(info.volume)} mm3; ${score ? `${Math.round(score.w03)}/${Math.round(score.w05)} % of the scan within 0.3/0.5 mm` : 'no compare'}`);
      return score ? { ran: 0, failed: [], edges: 0, slabs: 0, step, stl, compare: c, score, design: info.design || null, names: info.names || [], program: cadName(), method: 'skin', skin: info } : null;
    };
    // 2.87: first the part from real faces (oak_levels.py). A part that is not made of flat levels is turned down in
    // seconds; one that is, and is close, is the answer and nothing else is built.
    const levels = async () => {
      if (signal.aborted || offs.includes('levels')) return null;
      const step = nameFor(dir, scan, 'levels', 'step'), stl = nameFor(dir, scan, 'levels', 'stl'), design = nameFor(dir, scan, 'levels', 'py');
      stage('flat levels, walls and holes as real faces');
      let info = await ask('scan.levels', { scan, step, stl, design, ...withSc, ...(frame ? { frame } : {}) });
      // 2.89: not a part of flat levels along one direction (a bracket with uprights, a block worked from several
      // sides): drawn along all three and what the three agree on is the part. Flat faces and cylinders only.
      if ((!info || info.err) && !signal.aborted && !offs.includes('sides')) {
        const why = info ? info.err : 'no answer';
        stage('the part from its three sides, as real faces');
        const s3 = await ask('scan.sides', { scan, step, stl, design, ...withSc, ...(frame ? { frame } : {}) });
        if (s3 && !s3.err && s3.valid) { console.log(`[levels] ${id}: not built along one direction (${why}); built from ${s3.sides} sides`); info = s3; }
        else console.log(`[levels] ${id}: not built from its sides either (${s3 ? s3.err || 'not one valid solid' : 'no answer'})`);
      }
      if (!info || info.err || !info.valid) { console.log(`[levels] ${id}: not built (${info ? info.err || 'not one valid solid' : 'no answer'})`); return null; }
      let c = null, score = null; try { c = p3.compare(stl, scan); score = c.score ? { ...c.score, scan, model: stl } : null; if (score) c.score = score; } catch {}
      // 2.99: built along one direction but not close (openings from the side that are not round stay filled): from
      // its sides as well, and the closer one stays under the same file names.
      let shownFirst = false;
      if (score && !info.sides && BP.sidesWorthTrying(score, info) && !signal.aborted && !offs.includes('sides') && !offs.includes('sides2')) {
        shownFirst = true;
        const fs = require('fs'), alt = k => nameFor(dir, scan, 'sides', k), files = [[alt('step'), step], [alt('stl'), stl], [alt('py'), design]];
        // 2.202: the first version is shown and named while the second is built (it lay in the Parts folder with no word)
        partShot(stl, `A first version: flat levels and walls, as real faces (${info.faces} faces): ${pct(score)}`);
        jobNote = firstNote(score, step);
        stage('the part from its three sides as well');
        const s3 = await ask('scan.sides', { scan, step: alt('step'), stl: alt('stl'), design: alt('py'), ...withSc, ...(frame ? { frame } : {}) });
        let c3 = null, sc3 = null;
        if (s3 && !s3.err && s3.valid) { try { c3 = p3.compare(alt('stl'), scan); sc3 = c3.score ? { ...c3.score, scan, model: stl } : null; } catch {} }
        const win = BP.sidesBetter(sc3, score, s3 && info ? { sides: s3.faces, levels: info.faces, patch: info.simple_area < 99.5 && s3.simple_area >= 99.5, slopes: info.slopes || 0 } : null);
        console.log(`[levels] ${id}: along one direction ${Math.round(score.w05)}/${Math.round(score.b05 || 0)} % within 0.5 mm (scan to part / part to scan), ${info.faces} faces; from its sides ${sc3 ? `${Math.round(sc3.w05)}/${Math.round(sc3.b05 || 0)} %, ${s3.faces} faces` : `not built (${s3 ? s3.err || 'not one valid solid' : 'no answer'})`}: ${win ? 'the sides build stays' : 'the levels build stays'}`);
        jobNote = '';
        if (win) {
          try {
            for (const [from, to] of files) { if (to === design) { const a = path.basename(from, '.py'), b2 = path.basename(to, '.py'); fs.writeFileSync(to, fs.readFileSync(from, 'utf8').split(a).join(b2)); fs.unlinkSync(from); } else fs.renameSync(from, to); }
            // 2.134: the sides build's feature list takes the place of the levels build's
            const fl2 = alt('py').replace(/\.py$/, '-features.json'), fl = design.replace(/\.py$/, '-features.json');
            try { fs.unlinkSync(fl); } catch {}
            if (s3.features) { try { fs.renameSync(fl2, fl); s3.features = { ...s3.features, file: fl }; } catch { delete s3.features; } }
            info = { ...s3, design: s3.design ? design : null }; c = c3; score = sc3; c.score = score;
          } catch (e) { console.log(`[levels] ${id}: the sides build could not take the levels build's place (${e.message})`); }
        } else for (const from of [...files.map(f => f[0]), alt('py').replace(/\.py$/, '-features.json')]) { try { fs.unlinkSync(from); } catch {} }
      }
      // 2.125: the build's feature list (oak_features.py) belongs to the build that stays; one left by a build that was
      // replaced is removed.
      const flist = design.replace(/\.py$/, '-features.json');
      if (!info.features || info.features.file !== flist) { try { require('fs').unlinkSync(flist); } catch {} }
      if (!shownFirst || info.sides) partShot(stl, `${info.sides ? 'The part from its sides' : 'Flat levels and walls'}, as real faces (${Number(info.faces).toLocaleString('en-GB')} faces): ${pct(score)}`);
      console.log(`[levels] ${id}: built in ${info.seconds} s, ${info.levels.join('+')} levels, ${info.regions} regions, ${info.faces} faces, ${(info.round_holes || []).length} round holes, ${(info.side_holes || []).length} from the side, ${(info.rounds || []).reduce((n, r) => n + r.edges, 0)} rounded edges${(info.drafts || []).length ? `, draft ${info.drafts.map(d => d.deg + '° on ' + d.walls).join(', ')}` : ''}; ${score ? `${Math.round(score.w03)}/${Math.round(score.w05)} % of the scan within 0.3/0.5 mm` : 'no compare'}`);
      return score ? { ran: 0, failed: [], edges: 0, slabs: 0, step, stl, compare: c, score, design: info.design || null, names: info.names || [], program: cadName(), method: 'levels', levels: info } : null;
    };
    // for the user's status line only: no model text
    // (2.203: after the build from the sides it is the second, better version that is ready, and the line says so)
    function firstNote(sc, file, second) { return sc ? `; ${second ? 'a better version' : 'first version'} ready: ${Math.round(sc.w05)} % within 0.5 mm, ${path.basename(file)}` : ''; }
    const drop = b => { for (const x of b ? [b.step, b.stl, b.design, b.design && b.method === 'skin' && b.design.replace(/\.py$/, '.npz'), b.levels && b.levels.features && b.levels.features.file] : []) { try { if (x) require('fs').unlinkSync(x); } catch {} } };
    const L = await levels();
    if (L && BP.levelsDone(L.score)) {
      console.log(`[levels] ${id}: the levels build stays (${Math.round(L.score.w05)} % within 0.5 mm; nothing else built)`);
      appFiles.add(L.step); if (L.design) appFiles.add(L.design); if (L.levels && L.levels.features) appFiles.add(L.levels.features.file);
      return L;
    }
    // 2.203: Stop pressed during the own build: nothing more is built, shown as built or written to the log as built
    if (signal.aborted) { console.log(`[levels] ${id}: stopped by the user; nothing more is built`); if (L) { appFiles.add(L.step); if (L.design) appFiles.add(L.design); } return L || null; }
    if (L) jobNote = firstNote(L.score, L.step, !!(L.levels && L.levels.sides));
    const other = await buildOther();
    jobNote = '';
    if (!L) return other;
    const kind = other && other.method === 'skin' ? 'skin' : 'pieces';
    let faces = null;
    if (other && other.step && kind === 'pieces' && Math.abs((L.score.w05 + (L.score.b05 || L.score.w05)) - (other.score ? other.score.w05 + (other.score.b05 || other.score.w05) : -1)) <= 8) {
      const st = await ask('scan.structure', { step: other.step }); if (st && !st.err) faces = { pieces: st.faces, levels: L.levels.faces };
    }
    if (BP.levelsWin(L.score, other && other.step ? other.score : null, kind, faces)) {
      console.log(`[levels] ${id}: the levels build stays (${Math.round(L.score.w05)} % within 0.5 mm, ${L.levels.faces} faces; ${kind} ${other && other.score ? Math.round(other.score.w05) + ' %' : 'not built'}${faces ? `, ${faces.pieces} faces` : ''})`);
      L.other = other && other.step ? { kind, step: other.step, design: other.design, w05: other.score ? other.score.w05 : null } : null;
      appFiles.add(L.step); if (L.design) appFiles.add(L.design); if (L.levels && L.levels.features) appFiles.add(L.levels.features.file);
      return L;
    }
    if (L.levels.sides ? other && other.step && BP.sidesKept(L.score) : kind === 'skin' && BP.levelsKept(L.score)) {
      console.log(`[levels] ${id}: the ${kind} stay${kind === 'skin' ? 's' : ''} (${Math.round(other.score.w05)} % against ${Math.round(L.score.w05)} % within 0.5 mm); the ${L.levels.sides ? 'build from the sides' : 'levels build'} is kept next to it`);
      other.clean = { step: L.step, design: L.design, w05: L.score.w05, faces: L.levels.faces, sides: L.levels.sides || 0 };
      appFiles.add(L.step); if (L.design) appFiles.add(L.design); if (L.levels && L.levels.features) appFiles.add(L.levels.features.file);
    } else { console.log(`[levels] ${id}: the ${kind} stay (${other && other.score ? Math.round(other.score.w05) : '?'} % against ${Math.round(L.score.w05)} % within 0.5 mm)`); drop(L); }
    return other;
    async function buildOther() {
    // Pieces are still built after a skin that fits when the part is plain (straight and round edges only, nothing to
    // loft: a gear, a plate): they take seconds and keep the named sizes. Test round 284: on the demo box and the
    // sheet metal part the pieces took 10 minutes after a skin at 99 %, and reached 85 and 32 %.
    const pc = BP.commands(data, {}), many = pc.length > (+process.env.OAK_SKIN_PIECES || 120);
    const plain = !pc.some(c => c.command === 'sketch.spline.fit_tolerance') && !(data.lofts || []).length;
    let S = pick.first === 'skin' ? await skin() : null, P = null;
    if (!(S && ((many && S.score.w05 >= 95) || (!plain && S.score.w05 >= 98)))) {
      P = await buildPiecesNow(scan, data, call);
      if (!S && BP.wantsSkin(pick, P && P.step ? P.score : null)) S = await skin();
    }
    if (!S || !BP.skinWins(S.score, P && P.step ? P.score : null)) {
      if (S) { console.log(`[skin] ${id}: the pieces stay (${P.score ? Math.round(P.score.w05) : '?'} % against the skin's ${Math.round(S.score.w05)} % within 0.5 mm)`); for (const x of [S.step, S.stl, S.design, S.design && S.design.replace(/\.py$/, '.npz')]) { try { if (x) require('fs').unlinkSync(x); } catch {} } }
      return P;
    }
    console.log(`[skin] ${id}: the skin stays (${Math.round(S.score.w05)} % within 0.5 mm${P && P.score ? `, pieces ${Math.round(P.score.w05)} %` : P ? '' : ', pieces not built'})`);
    S.pieces = P && P.step ? { step: P.step, design: P.design, w05: P.score ? P.score.w05 : null } : null;
    appFiles.add(S.step); if (S.design) appFiles.add(S.design);
    return S;
    }
  };
  const buildPiecesNow = async (scan, data, call) => {
    // 2.81: say which stage the build is at (a cast cover took 13 minutes with nothing new on screen)
    if (signal.aborted) return null;                        // (2.203: stopped: no stage line, no commands, no "built" in the log)
    let cmds = BP.commands(data, { named: !String(process.env.OAK_OFF || '').split(',').includes('named') });
    stage(`${cmds.filter(c => c.command === 'solid.extrude').length} pieces and cuts`);
    await call('file.new', {});
    let r = await BP.run(call, cmds, signal);
    // 2.69: curved edges drawn as splines; if any step fails with them, the part is built again with straight lines only
    if (r.failed.length && cmds.some(c => c.command === 'sketch.spline.fit_tolerance') && !signal.aborted) {
      console.log(`[best] ${String(chatId).slice(0, 8)}: with curved edges ${r.failed.length} steps failed (${r.failed[0].command}: ${r.failed[0].text.slice(0, 80)}); built again with straight lines`);
      // 2.81: first only the failed pieces straight, then (if that fails too) every piece
      const nm = !String(process.env.OAK_OFF || '').split(',').includes('named'), bad = new Set();
      stage('some pieces again with straight edges');
      for (let k = 0; k < 3 && r.failed.length && !signal.aborted; k++) {
        const more = [...BP.failedSketches(r.failed)].filter(n => !bad.has(n)); if (!more.length) break; more.forEach(n => bad.add(n));
        cmds = BP.commands(data, { named: nm, curves: bad }); await call('file.new', {}); r = await BP.run(call, cmds, signal);
      }
      if (!bad.size || r.failed.length) { cmds = BP.commands(data, { named: nm, curves: false }); await call('file.new', {}); r = await BP.run(call, cmds, signal); }
      // 2.81: and last, without rounding plates on their own (a rounded plate with many holes may not join)
      if (r.failed.length && !signal.aborted) { cmds = BP.commands(data, { named: nm, curves: false, plateRounds: false }); await call('file.new', {}); r = await BP.run(call, cmds, signal); }
    }
    const dir = partsDir() || path.dirname(scan);
    const step = nameFor(dir, scan, 'pieces', 'step'), stl = nameFor(dir, scan, 'pieces', 'stl');
    // 2.62: what the pieces miss (slopes, ribs) as thin slabs, then (2.61) the measured rounded edges and chamfers, each
    // built by Oakbloom. Each stays only when the part then matches the scan at least as well as without it (these
    // comparisons are Oakbloom's own, not the model's); otherwise the part is built again without it.
    const offs = String(process.env.OAK_OFF || '').split(','), named = !offs.includes('named');
    const fillMode = process.env.OAK_FILL || 'loft';   // 2.63: smooth lofts by default (round 265: stepped slabs stuck out); slabs or off for tests
    const fcmds = r.failed.length || offs.includes('fill') || fillMode === 'off' ? [] : fillMode === 'slabs' ? BP.fillCommands(data.fill) : BP.loftCommands(data.lofts, offs.includes('recut') ? [] : BP.recuts(cmds));
    const ecmds = r.failed.length || offs.includes('edges') ? [] : BP.edgeCommands(data.edges, { named });
    // 2.69: does a named height still rebuild the part? Tried on the pieces alone, before lofts and rounds: with them a
    // change rebuilds every loft and round and can take minutes (test round 269: no answer in 8 minutes).
    let flexed = null;
    if (!r.failed.length && !offs.includes('checks') && !signal.aborted) { try { flexed = (await BP.checks(call, scan, cmds)).flex || null; } catch {} }
    let edgesKept = 0, slabsKept = 0, slabKind = 'slab', edgeNames = [];
    const kept = [];
    if ((fcmds.length || ecmds.length) && !signal.aborted) {
      const id = String(chatId).slice(0, 8);
      const scoreNow = async () => { if (BP.failed(await call('file.export_stl', { path: stl }))) return null; try { return p3.compare(stl, scan).score || null; } catch { return null; } };
      const say = x => (x ? `${Math.round(x.w01)}/${Math.round(x.w03)}` : '?');
      const rebuild = async () => { await call('file.new', {}); await BP.run(call, cmds, signal); for (const redo of kept) await redo(); };
      stage('comparing with the scan');
      let cur = await scoreNow();
      if (cur && fcmds.length && !signal.aborted) {
        stage('smooth lofts for slopes and ribs');
        const t0 = Date.now(), base = cur;
        const fr = await BP.run(call, fcmds, signal, { until: t0 + BP.LOFT_S * 1000, check: { after: BP.LOFT_CHECK_S * 1000, every: BP.LOFT_EVERY_S * 1000, ok: async () => !BP.farWorse(await scoreNow(), base) } });
        if (fr.late) console.log(`[best] ${id}: lofts ${fr.stopped ? 'stopped part-way (far off the scan)' : 'out of time'}, ${fr.late} steps left out`);
        const isBody = c => (c.command === 'solid.extrude' && c.params.operation !== 'cut') || c.command === 'solid.loft';
        const built = fr.done.filter(isBody).length - fr.failed.filter(isBody).length, lofted = fcmds.some(c => c.command === 'solid.loft');
        const withF = built > 0 ? await scoreNow() : null, keep = !!(withF && BP.notWorse(withF, cur));
        console.log(`[best] ${id}: ${lofted ? 'lofts' : 'slabs'} ${built} of ${fcmds.filter(isBody).length} built${fr.failed.length ? ` (${fr.failed.length} steps failed: ${fr.failed[0].text.slice(0, 80)})` : ''}; without ${say(cur)}, with ${say(withF)}: ${keep ? 'kept' : 'left out'}`);
        if (keep) { slabsKept = built; slabKind = lofted ? 'loft' : 'slab'; cur = withF; kept.push(() => BP.run(call, fr.done, signal)); }
        else if (built > 0) await rebuild();
      }
      if (cur && ecmds.length && !signal.aborted) {
        stage('rounded edges and chamfers');
        const er = await BP.runEdges(call, ecmds, signal, { retry: !offs.includes('retry'), groups: process.env.OAK_GROUPS === '1' });
        const withE = er.built ? await scoreNow() : null, keep = !!(withE && BP.notWorse(withE, cur));
        console.log(`[best] ${id}: edges ${er.built} of ${er.tried} built${er.rescued ? ` (${er.rescued} on a second try)` : ''} (names ${er.named.join(', ') || 'none'}); without ${say(cur)}, with ${say(withE)}: ${keep ? 'kept' : 'left out'}`);
        if (keep) { edgesKept = er.built; edgeNames = er.named; cur = withE; }
        else if (er.built) await rebuild();
      }
    }
    stage('saving and checking');
    const e = await call('file.export_step', { path: step });
    console.log(`[best] ${String(chatId).slice(0, 8)}: built from sketches, ${cmds.length} commands (${cmds.filter(c => c.command === 'sketch.spline.fit_tolerance').length} curved edges), ${r.failed.length} failed, export ${BP.failed(e) ? 'failed' : 'ok'}`);
    if ((r.leftOut || []).length) console.log(`[best] ${String(chatId).slice(0, 8)}: left out (failed with straight edges too): ${r.leftOut.map(f => f.params.sketch).join(' ')}`);
    const out = { ran: cmds.length, failed: r.failed, leftOut: (r.leftOut || []).length, edges: edgesKept, slabs: slabsKept, slabKind, step: BP.failed(e) ? null : step, stl: null, compare: null, score: null, design: null, names: [...cmds.filter(c => c.command === 'parameters.add').map(c => c.params.name), ...edgeNames], program: cadName() };
    // 2.59: the design itself with its named sizes (a STEP file keeps none of them).
    if (out.step) appFiles.add(out.step);
    // 2.69: the guide's final checks (one body, volume against the scan, a named height that still rebuilds), before saving
    if (out.step && !offs.includes('checks')) { try { out.checks = { ...(await BP.checks(call, scan, cmds, { flex: false })), ...(flexed ? { flex: flexed } : {}), extras: edgesKept + slabsKept > 0 }; console.log(`[best] ${String(chatId).slice(0, 8)}: ${BP.checksNote(out.checks) || 'no checks read'}`); } catch {} }
    if (out.step && out.names.length) { const sc = nameFor(dir, scan, 'pieces', /cadquery/i.test(out.program || '') ? 'py' : 'sc'); if (!BP.failed(await call('file.save_as', { path: sc }))) { out.design = sc; appFiles.add(sc); } }
    if (out.step && !BP.failed(await call('file.export_stl', { path: stl }))) {
      out.stl = stl;
      try { const c = await tools.execute('compare_to_scan', { model: stl, scan }, signal); if (c && c.score) { out.compare = c; out.score = c.score; } } catch {}
      partShot(stl, `Pieces and cuts from the sketches${edgesKept + slabsKept ? ', with slopes and rounded edges' : ''}: ${pct(out.score)}`);
    }
    return out;
  };
  // What the tool loop needs of a finished build ----------------------------------------------------------------------
  // The end of an answer in which the model made no part: Oakbloom builds it now ('' when it cannot).
  const instead = async scan => {
    const b = await buildPieces(scan);
    emit({ type: 'status', text: '' });
    if (!b) return '';
    if (!b.step) return '\n\n*Oakbloom: no STEP file was made, and Oakbloom could not build the pieces from the sketches either.*';
    const pc = b.score ? Math.round(b.score.w03) : null;
    if (b.method === 'skin' || b.method === 'levels') return `\n\n*Oakbloom: no STEP file was made, so Oakbloom built the part itself: ${b.step}.*${designNote(b)}`;
    return `\n\n*Oakbloom: no STEP file was made, so Oakbloom built the pieces from the sketches itself: ${b.step}${pc !== null ? ` (${pc} % of the scan within 0.3 mm)` : ''}${b.failed.length ? `; ${b.failed.length} of ${b.ran} steps failed` : ''}${b.leftOut ? `; ${b.leftOut} piece${b.leftOut > 1 ? 's or holes' : ' or hole'} could not be built and ${b.leftOut > 1 ? 'were' : 'was'} left out` : ''}. ${b.edges || b.slabs ? `It has${extrasOf(b).replace(/^ \(with|\)$/g, '')}; other details` : 'Rounded edges, slopes and other details'} beyond the sketches are not in it.*${designNote(b)}`;
  };
  // The picture of the build that stays, and what the model reads of it: { finished, answered, text, sketchesTo }.
  // text is added to the result of part_sketches; the sketches end at sketchesTo in it (from there on it is about the part).
  const kept = b => shot(() => b.compare.image, `Kept${b.method === 'levels' ? ' (real faces, easiest to change)' : b.method === 'skin' ? ' (the skin)' : ' (the pieces)'}, against the scan: green on it, yellow close, orange off, red far`);
  const tell = (b, prog_) => {
    kept(b);
    // 2.64: when that comparison already says the part is done (it matches, is good enough, or is as close as the
    // sketches get) and every step worked, the STEP Oakbloom saved is the answer: the model is told to answer
    // without exporting or comparing again (round 259: in app first the model only exported, reading ~71k tokens).
    const finished = (b.compare.done || b.method === 'skin' || b.method === 'levels') && !b.failed.length && !OFF.has('appdone');
    if (finished) {
      let said = b.compare.text.replace(/export STEP (now )?and give your answer/g, 'give your answer').replace(/Fix the listed places in the model \(or explain why they are scan noise\), then compare again\. /, '')
        // 2.65: the lofts and edges Oakbloom already built are not offered again as missing (test round 264a: "add lofted features").
        .replace('(the rest is slopes, ribs and rounded edges)', b.slabs || b.edges ? `(Oakbloom already added${extrasOf(b).replace(/^ \(with|\)$/g, '')}; the rest is what they do not reach)` : '(the rest is slopes, ribs and rounded edges)');
      // 2.132.1: the part is finished and the user has been told how close it is, so the comparison (about 900 tokens, and
      // "THE MODEL DOES NOT MATCH" on top of it) is kept with the sketches, for read_result, not sent with every message.
      const answered = !OFF.has('appanswer');
      let text = '';
      if (answered) { said = said.replace(/^THE MODEL DOES NOT MATCH[^\n]*\n/, ''); text += `\n\nThe finished part compared with the scan:\n${said}`; }
      const sketchesTo = text.length;
      text += `\n\nOakbloom has already built the part ${b.method === 'skin' ? `in ${prog_} as two smooth surfaces fitted to the scan's top and bottom (closer than these pieces)` : b.method === 'levels' ? `in ${prog_} from flat levels, upright walls${(b.levels.round_holes || []).length + (b.levels.side_holes || []).length ? `, ${(b.levels.round_holes || []).length + (b.levels.side_holes || []).length} round holes` : ''}${(b.levels.rounds || []).length ? ' and rounded edges' : ''} fitted to the scan, sizes as measured` : `from these pieces and cuts in ${prog_}`} and saved it as ${b.step}${extrasOf(b)}. Its comparison with the scan${answered ? ', with the places that are off, is above. ' : `:\n${said}\n`}The part is finished and its STEP file is saved${!answered ? ': do not call any more tools. Give your answer now: what was built, how close it is, and what is left out.' : '; Oakbloom has described it to the user.'}`;
      return { finished, answered, text, sketchesTo };
    }
    return { finished, text: `\n\nOakbloom has already built these pieces and cuts in ${prog_} (the open design; sketches p1, p2, ... and c.. for the cuts) and saved ${b.step}${extrasOf(b)}${b.failed.length ? ` (${b.failed.length} of ${b.ran} steps failed: ${b.failed.slice(0, 3).map(f => f.command).join(', ')})` : ''}. Do not build them again. Its comparison with the scan (${b.stl}):\n${b.compare.text}\nFix only what this lists, in the open design; then export STL, compare again and export STEP.` };
  };
  // 2.204: the short answer in the user's language (scansay.js); the older list and its paragraph for the builds it does
  // not cover. before: the build stored with an earlier answer; the same part again is said to be that (2.204).
  // Resolves { text, own }: own: the text holds the notes about the design too.
  const answer = (b, { before = null, built = null } = {}) => {
    const own = OFF.has('shortsay') ? null : SS.say(b, { sv: sv(), places: !OFF.has('saidplaces') });
    const again = OFF.has('samepart') || !own || !before ? '' : SS.same(before, built, sv(), b.names);
    return { own: !!own, text: again || own || describe(b) };
  };
  const short = () => { const was = shortOf; shortOf = false; return was ? `\n\n${SS.SHORT[sv() ? 1 : 0]}` : ''; };   // 2.212: said once, also under the model's own answer
  return { build: buildPieces, tell, answer, instead, short, note: designNote, worse: (last, built) => SS.worse(last, built, sv()), takeShots: () => { const s = buildShots; buildShots = []; return s; }, get inWork() { return inWork; } };
}

module.exports = { job };
