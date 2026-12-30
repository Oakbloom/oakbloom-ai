// What Oakbloom itself writes in the chat after a scan build of its own (the levels, sides, cast and skin builds).
// The model has no part in this text, so it follows the user's language here: Swedish for Swedish, English for the
// rest (as offertext.js). Facts only, each said once: the older text gave a list and then a paragraph that said the
// list again, one hole as 6.5 and as 6.47 mm, and told the user to run a Python script.
//   say(b, { sv, places }) -> the whole answer, or null for a build this text does not cover.
// b: the build as agent.js holds it (step, design, names, score, levels | skin, other, clean, compare).
'use strict';

const KIND = { PLANE: ['flat', 'plana'], CYLINDER: ['cylinder', 'cylinder'], CONE: ['cone', 'kon'], TORUS: ['rounded', 'rundade'], BSPLINE: ['free-form', 'friform'], BSPLINE_SURFACE: ['free-form', 'friform'], SPHERE: ['ball', 'klot'], REVOLUTION: ['turned', 'svarvade'], EXTRUSION: ['swept', 'svepta'] };
// A measured size as it is said everywhere in the answer: two decimals at most, no end zeros.
const mm = v => String(+(+v).toFixed(2));
const whole = (v, sv) => Math.round(v).toLocaleString('en-US').replace(/,/g, sv ? ' ' : ',');
const group = ds => { const m = new Map(); for (const d of ds) { const k = mm(d); m.set(k, (m.get(k) || 0) + 1); } return m; };

// 2.204: a wall's named size moves that wall only (asked for a part 5 mm longer, the holes at that end stayed where
// they were): said with the sizes, so that a half-right change is not taken for a whole one.
const wallsOnly = (names, sv) => !names.some(n => /^(size_[xy]|[xy]_in_\d+)$/.test(n)) ? ''
  : sv ? ' Ett väggmått (size_x, size_y, x_in_…, y_in_…) flyttar bara den väggen: hål och urtag står kvar där de är.'
    : ' A wall size (size_x, size_y, x_in_…, y_in_…) moves that wall only: holes and cuts stay where they are.';
// The comparison's own list of places (compare()'s lines), the three furthest each way, from 0.5 mm.
function places(text, sv) {
  const L = String(text || '').split('\n');
  const from = head => { const i = L.findIndex(l => l.startsWith(head)), out = []; for (let q = i + 1; i >= 0 && q < L.length && L[q].startsWith('- '); q++) { const m = /^- (.+): up to ([\d.]+) mm$/.exec(L[q]); if (m && +m[2] >= 0.5) out.push(sv ? `${m[1].replace(/(\d) to (-?\d)/g, '$1 till $2')} (upp till ${m[2]} mm)` : `${m[1]} (up to ${m[2]} mm)`); } return out.slice(0, 3); };
  const lacks = from('Places where the scan has shape the model does not match'), extra = from('Places where the model has surfaces the scan does not have'), out = [];
  if (lacks.length) out.push(sv ? `- Form i skanningen som delen saknar, längst ifrån först: ${lacks.join('; ')}.` : `- Shape in the scan that this part does not have, furthest first: ${lacks.join('; ')}.`);
  if (extra.length) out.push(sv ? `- Yta på delen som skanningen inte har: ${extra.join('; ')}.` : `- Surface on this part that the scan does not have: ${extra.join('; ')}.`);
  if (out.length) out.push(sv ? '  Det är de orange och röda ställena i bilden. De är inte mått som jag kan ändra: rätta dem i ett CAD-program innan delen används.' : '  These are the orange and red places in the picture. They are not sizes that I can change: correct them in a CAD program before using the part.');
  return out;
}

// The build's own words for what it left out (oak_levels.py, oak_features.py), in Swedish; a line this does not
// know stays as it is.
const SVW = [
  [/^(\d+) openings from the side not cut$/, '$1 öppningar från sidan är inte utskurna'],
  [/^(\d+) sloping or curved faces drawn flat$/, '$1 lutande eller krökta ytor är ritade plana'],
  [/^(\d+) small steps or patches joined to the face beside them$/, '$1 små steg eller fläckar är sammanslagna med ytan bredvid'],
  [/^faces that bend by up to ([\d.]+) mm in the scan drawn flat$/, 'ytor som böjer sig upp till $1 mm i skanningen är ritade plana'],
  [/^(\d+) outline pieces follow the scan instead of clean lines and arcs$/, '$1 konturbitar följer skanningen i stället för rena linjer och bågar'],
  [/^pressed-in lettering or marks \(([\d.]+) mm2\)$/, 'präglad text eller märken ($1 mm²)'],
  [/^rounds where faces meet walls drawn as sharp corners \(about ([\d.]+) mm2 seen from above and below\)$/, 'rundningar där ytor möter väggar är ritade som skarpa hörn (cirka $1 mm² sett uppifrån och nerifrån)'],
  [/^(\d+) ribs, bosses or sloping faces could not be joined and are missing$/, '$1 ribbor, klackar eller lutande ytor kunde inte fogas in och saknas'],
  [/^(\d+) rounded or chamfered edges?$/, '$1 rundade eller fasade kanter'],
  [/^the rounded and chamfered edges$/, 'de rundade och fasade kanterna'],
  [/^sloping, curved and free-form faces$/, 'lutande, krökta och friformade ytor'],
  [/^wider hole ends, rooms under a lip and ball-shaped bosses$/, 'vidare håländar, utrymmen under en kant och klotformade klackar'],
  [/^the roundings in a room under a lip$/, 'rundningarna i ett utrymme under en kant'],
  [/^the round posts in a room under a lip$/, 'de runda stolparna i ett utrymme under en kant'],
  [/^the small cut beyond the foot of a sloping face$/, 'det lilla snittet bortom foten av en lutande yta'],
  [/^named sizes for the other sides \(they are written as cuts with plain numbers\)$/, 'namngivna mått för de andra sidorna (de är skrivna som snitt med rena tal)'],
];
const inSwedish = s => { for (const [re, to] of SVW) if (re.test(s)) return s.replace(re, to); return s; };

// 2.213: the note under an answer about a part built from pieces, in Swedish (English: designNote in agent.js).
function pieces(b, checks) {
  const n = b.names || [];
  const clean = b.clean ? ` En ren version ${b.clean.sides ? 'ritad från delens tre sidor, med bara plana ytor och cylindrar' : 'av plana nivåer, raka väggar och runda hål'} (${b.clean.faces} ytor, ${Math.round(b.clean.w05)} % av skanningen inom 0,5 mm, med namngivna mått) är också sparad: ${b.clean.design || b.clean.step}. Den utelämnar det som bitarna kopierar från skanningen som lutande och friformade ytor.` : '';
  return `\n\n*Oakbloom sparade konstruktionen med namngivna mått (${n.slice(0, 6).join(', ')}${n.length > 6 ? ', …' : ''}) i ${b.design}: ett CadQuery-skript med måtten överst. Ändra ett mått och kör skriptet igen (med CadQuery) för att få en ny STEP och STL. En STEP-fil öppnas i alla CAD-program, men som en vanlig solid utan namngivna mått.${checks ? ' ' + checks : ''}${clean}*`;
}
// 2.212: a build of this scan broke off for lack of memory, and another one is the answer (or there is none). English, Swedish.
const SHORT = ['One of the ways Oakbloom builds a part from this scan needed more memory than its CAD work may take (so that the computer stays usable) and broke off. With other programs closed the part may come closer to the scan: ask for it again. Until then, measure the small holes before you use the part.',
  'Ett av sätten som Oakbloom bygger delen på från skanningen behövde mer minne än CAD-arbetet får ta (så att datorn går att använda) och avbröts. Med andra program stängda kan delen komma närmare skanningen: be om den igen. Mät tills dess de små hålen innan du använder delen.'];
function say(b, { sv = false, places: withPlaces = true } = {}) {
  if (!b || !b.step || !(b.method === 'levels' || b.method === 'skin')) return null;
  const k = b.levels || b.skin || {}, sc = b.score || {}, pc = v => (typeof v === 'number' ? Math.round(v) : null);
  const t = (en, s) => (sv ? s : en), n1 = (n, en, s) => `${n} ${sv ? s : en}`;
  const L = [t(`The part is built and saved as a STEP file: ${b.step}`, `Delen är byggd och sparad som STEP-fil: ${b.step}`), ''];
  const kinds = k.kinds ? Object.entries(k.kinds).sort((a, c) => c[1] - a[1]).map(([n, c]) => `${c} ${(KIND[n] || [n.toLowerCase(), n.toLowerCase()])[sv ? 1 : 0]}`).join(', ') : '';
  if (k.faces) L.push(t(`- One solid of ${k.faces} faces${kinds ? ` (${kinds})` : ''}${k.volume ? `, volume ${whole(k.volume)} mm³` : ''}.`, `- En solid med ${k.faces} ytor${kinds ? ` (${kinds})` : ''}${k.volume ? `, volym ${whole(k.volume, true)} mm³` : ''}.`));
  // How it was built and what that kind of build draws, in one line.
  const curved = Object.keys(k.kinds || {}).some(x => !/^(PLANE|CYLINDER|TORUS)$/.test(x));
  if (b.method === 'skin') L.push(t('- Built as a smooth skin over the scan: it follows the scan closely, but its faces are not separate features.', '- Byggd som ett slätt skal över skanningen: den följer skanningen nära, men ytorna är inte egna former.'));
  else if (k.cast) { const cf = [k.ribs ? t(`${k.ribs} straight rib${k.ribs > 1 ? 's' : ''}`, `${k.ribs} ${k.ribs > 1 ? 'raka ribbor' : 'rak ribba'}`) : '', k.ramps ? t(`${k.ramps} sloping flat face${k.ramps > 1 ? 's' : ''}`, `${k.ramps} ${k.ramps > 1 ? 'lutande plana ytor' : 'lutande plan yta'}`) : '', k.round_bodies ? t(`${k.round_bodies} round bod${k.round_bodies > 1 ? 'ies' : 'y'} lying at an angle`, `${k.round_bodies} ${k.round_bodies > 1 ? 'runda kroppar' : 'rund kropp'} som ligger snett`) : ''].filter(Boolean);
    L.push(t(`- Built as a cast part${cf.length ? `, with ${cf.join(', ')}` : ''}. Walls are upright and edges sharp: draft and rounded edges are left to add afterwards.`, `- Byggd som en gjuten del${cf.length ? `, med ${cf.join(', ')}` : ''}. Väggarna är lodräta och kanterna skarpa: släppning och rundade kanter läggs till efteråt.`)); }
  else if (k.sides) L.push(t(`- Drawn from its ${k.sides === 3 ? 'three' : 'two'} sides as flat levels and upright walls of straight lines and arcs${curved ? ', with the sloping and curved bodies it found' : ''}.`, `- Ritad från sina ${k.sides === 3 ? 'tre' : 'två'} sidor som plana nivåer och lodräta väggar av raka linjer och bågar${curved ? ', med de lutande och krökta kroppar som hittades' : ''}.`));
  else if (k.levels) L.push(t(`- Drawn as ${k.levels[0] + k.levels[1]} flat levels with upright walls of straight lines and arcs${curved ? ', with the sloping and curved bodies it found' : ''}.`, `- Ritad som ${k.levels[0] + k.levels[1]} plana nivåer med lodräta väggar av raka linjer och bågar${curved ? ', med de lutande och krökta kroppar som hittades' : ''}.`));
  // Holes: each size once, with its pattern in the same place.
  const pat = new Map((k.patterns || []).map(q => [mm(q.hole_d), q]));
  const holes = ds => [...group(ds)].map(([d, n]) => { const q = pat.get(d); pat.delete(d);
    const how = !q ? '' : q.grid ? `, ${[q.grid[0] > 1 && q.dx, q.grid[1] > 1 && q.dy].filter(Boolean).map(v => mm(v) + ' mm').join(t(' and ', ' och '))} ${t('apart', 'isär')}` : t(`, equally spaced on a circle of ⌀ ${mm(q.d)} mm`, `, jämnt fördelade på en cirkel med ⌀ ${mm(q.d)} mm`);
    return `${n > 1 ? n + ' × ' : ''}⌀ ${d} mm${how}`; }).join('; ');
  const rh = (k.round_holes || []).filter(d => d >= 1), sh = (k.side_holes || []).map(h => h.d).filter(d => d >= 1);
  if (rh.length) L.push(`${t('- Round holes and round outlines, as measured', '- Runda hål och runda konturer, som de mättes')}: ${holes(rh)}.`);
  if (sh.length) L.push(`${t('- Round holes from the side', '- Runda hål från sidan')}: ${holes(sh)}.`);
  for (const q of pat.values()) L.push(q.grid
    ? t(`- ${q.grid[0] * q.grid[1]} of ⌀ ${mm(q.hole_d)} mm in ${q.grid[0]} × ${q.grid[1]}, ${[q.grid[0] > 1 && q.dx, q.grid[1] > 1 && q.dy].filter(Boolean).map(v => mm(v) + ' mm').join(' and ')} apart.`, `- ${q.grid[0] * q.grid[1]} st ⌀ ${mm(q.hole_d)} mm i ${q.grid[0]} × ${q.grid[1]}, ${[q.grid[0] > 1 && q.dx, q.grid[1] > 1 && q.dy].filter(Boolean).map(v => mm(v) + ' mm').join(' och ')} isär.`)
    : t(`- ${q.n} of ⌀ ${mm(q.hole_d)} mm equally spaced on a circle of ⌀ ${mm(q.d)} mm.`, `- ${q.n} st ⌀ ${mm(q.hole_d)} mm jämnt fördelade på en cirkel med ⌀ ${mm(q.d)} mm.`));
  if (k.mirror && !k.sides) L.push(t(`- Its outlines are their own mirror image ${k.mirror > 1 ? 'both ways' : 'one way'}, and are drawn exactly so.`, `- Konturerna är sin egen spegelbild ${k.mirror > 1 ? 'åt båda håll' : 'åt ett håll'} och är ritade exakt så.`));
  if (k.sheet && k.sheet.t) { const bends = [...new Set(k.sheet.bends || [])];
    L.push(t(`- A sheet of ${k.sheet.t} mm${bends.length ? `, bent with inside radius ${bends.join(' and ')} mm` : ''}.`, `- En plåt på ${k.sheet.t} mm${bends.length ? `, bockad med innerradie ${bends.join(' och ')} mm` : ''}.`)); }
  const rr = (k.rounds || []).filter(r => r.built !== 0);
  if (rr.length) L.push(t(`- Rounded edges: ${rr.map(r => `r ${r.r} mm on ${r.edges}`).join(', ')}.`, `- Rundade kanter: ${rr.map(r => `r ${r.r} mm på ${r.edges}`).join(', ')}.`));
  const sharp = (k.rounds_seen || []).filter(r => !r.built).sort((a, c) => c.mm - a.mm).slice(0, 4);
  if (sharp.length) L.push(t(`- Rounded in the scan, left sharp here (measured, to add afterwards): ${sharp.map(r => `r ${r.r} mm on ${r.edges} ${r.inside ? 'inside' : 'outside'} edge${r.edges > 1 ? 's' : ''}`).join(', ')}.`,
    `- Rundat i skanningen, skarpt här (mätt, att lägga till efteråt): ${sharp.map(r => `r ${r.r} mm på ${r.edges} ${r.inside ? (r.edges > 1 ? 'inre kanter' : 'inre kant') : (r.edges > 1 ? 'yttre kanter' : 'yttre kant')}`).join(', ')}.`));
  if ((k.drafts || []).length) L.push(t(`- Walls with a draft: ${k.drafts.map(d => `${d.deg}° on ${d.walls}`).join(', ')}.`, `- Väggar med släppning: ${k.drafts.map(d => `${d.deg}° på ${d.walls}`).join(', ')}.`));
  // What the finished part was given from the scan's own shape afterwards (they are no named sizes).
  const made = [k.wide_ends ? t(`${k.wide_ends} wider hole end${k.wide_ends > 1 ? 's' : ''}`, `${k.wide_ends} ${k.wide_ends > 1 ? 'vidare håländar' : 'vidare hålände'}`) : '', k.lip_rooms ? t(`${k.lip_rooms} room${k.lip_rooms > 1 ? 's' : ''} under a lip`, `${k.lip_rooms} utrymme${k.lip_rooms > 1 ? 'n' : ''} under en kant`) : '', k.ball_bosses ? t(`${k.ball_bosses} ball-shaped boss${k.ball_bosses > 1 ? 'es' : ''}`, `${k.ball_bosses} ${k.ball_bosses > 1 ? 'klotformade klackar' : 'klotformad klack'}`) : '', k.round_feet ? t(`${k.round_feet} rounded ${k.round_feet > 1 ? 'feet' : 'foot'} of a round boss`, `${k.round_feet} ${k.round_feet > 1 ? 'rundade fötter' : 'rundad fot'} på en rund klack`) : '',
    k.small_holes ? t(`${k.small_holes} small blind hole${k.small_holes > 1 ? 's' : ''}`, `${k.small_holes} ${k.small_holes > 1 ? 'små bottenhål' : 'litet bottenhål'}`) : '', k.hole_depths ? t(`the depth of ${k.hole_depths} small hole${k.hole_depths > 1 ? 's' : ''}`, `djupet på ${k.hole_depths} ${k.hole_depths > 1 ? 'små hål' : 'litet hål'}`) : ''].filter(Boolean);
  if (made.length) L.push(t(`- Cut in afterwards, as the scan shows them: ${made.join(', ')}.`, `- Utskuret efteråt, som skanningen visar dem: ${made.join(', ')}.`));
  // What the build simplified or could not make, in the build's own words (Swedish for the ones this file knows).
  const lo = (k.left_out || []).filter(x => !/ rounded (inside|outside) edges of r /.test(x));
  if (lo.length) L.push(t(`- Simplified or left out: ${lo.join('; ')}.`, `- Förenklat eller utelämnat: ${lo.map(inSwedish).join('; ')}.`));
  const w = [[0.1, sc.w01], [0.3, sc.w03], [0.5, sc.w05]].filter(x => pc(x[1]) !== null);
  if (w.length) L.push(t(`- Against the scan: ${w.map(([d, v]) => `${pc(v)} % within ${d} mm`).join(', ')}.`, `- Mot skanningen: ${w.map(([d, v]) => `${pc(v)} % inom ${d} mm`).join(', ')}.`));
  if (withPlaces && b.compare && b.compare.text) L.push(...places(b.compare.text, sv));
  // Where to go on from here: the named sizes, the features, the other versions. Said once, for the user.
  const end = [], names = b.names || [];
  if (b.design && names.length) end.push(t(`Its sizes have names (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}): tell me which size to change and I build the part again.${wallsOnly(names, false)} They are saved in ${b.design}.`, `Måtten har namn (${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}): säg vilket mått som ska ändras så bygger jag delen igen.${wallsOnly(names, true)} De är sparade i ${b.design}.`));
  const f = k.features;
  if (f) end.push(t(`The same part as ${f.features} features with ${f.sizes} named sizes for SolidCraft is in ${f.file} (\`solidcraft-cli run\` on that file with \`--save part.sc\`).${f.left_out.length ? ` Not in it: ${f.left_out.join(', ')}.` : ''}`, `Samma del som ${f.features} former med ${f.sizes} namngivna mått för SolidCraft finns i ${f.file} (\`solidcraft-cli run\` på den filen med \`--save part.sc\`).${f.left_out.length ? ` Inte med där: ${f.left_out.map(inSwedish).join(', ')}.` : ''}`));
  const o = b.other || b.pieces && { kind: 'pieces', ...b.pieces };
  if (o && (o.design || o.step)) { const file = o.kind === 'skin' ? o.step : o.design || o.step, p = typeof o.w05 === 'number' ? Math.round(o.w05) : null;
    end.push(t(`Also saved: ${o.kind === 'skin' ? 'a smooth skin over the scan' : 'the version built from pieces'}${p !== null ? ` (${p} % within 0.5 mm)` : ''}, ${file}.`, `Också sparad: ${o.kind === 'skin' ? 'ett slätt skal över skanningen' : 'versionen byggd av bitar'}${p !== null ? ` (${p} % inom 0.5 mm)` : ''}, ${file}.`)); }
  if (b.clean) end.push(t(`Also saved: a clean version of flat faces and cylinders only (${b.clean.faces} faces, ${Math.round(b.clean.w05)} % within 0.5 mm, sizes named), ${b.clean.design || b.clean.step}.`, `Också sparad: en ren version med bara plana ytor och cylindrar (${b.clean.faces} ytor, ${Math.round(b.clean.w05)} % inom 0.5 mm, namngivna mått), ${b.clean.design || b.clean.step}.`));
  return L.join('\n') + (end.length ? `\n\n*${end.join(' ')}*` : '');
}
// A part made later in the chat (last: its comparison's score, with the compared file as model) that is clearly
// further from the scan than Oakbloom's own build (built: { step, w03 }): the line the app adds to that answer.
function worse(last, built, sv) {
  const stem = f => String(f || '').replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').toLowerCase();
  if (!last || typeof last.w03 !== 'number' || !built || !built.step || typeof built.w03 !== 'number') return '';
  if (stem(last.model) === stem(built.step) || last.w03 >= built.w03 - 5) return '';
  const now = Math.round(last.w03), was = Math.round(built.w03);
  return sv
    ? `\n\n*Oakbloom: delen som gjordes i det här svaret ligger längre från skanningen än det första bygget (${now} % mot ${was} % inom 0.3 mm), så ändringen har inte lyckats. Det första bygget är orört: ${built.step}.*`
    : `\n\n*Oakbloom: the part made in this answer is further from the scan than the first build (${now} % against ${was} % within 0.3 mm), so the change has not worked. The first build is untouched: ${built.step}.*`;
}
// 2.204: asked to change something on the built part, the scan build ran again and gave the same part; the answer
// was the first build's text once more and read as if the change had been made. The whole answer in that case, short: a
// user who asked for a hole had to find in thirteen lines that there is none.
// (before: the build stored with the earlier answer, now: this one, names: its sizes; '' when they differ).
function same(before, now, sv, names = []) {
  const eq = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.05;
  if (!before || !now || !before.step || before.step !== now.step || !eq(before.w03, now.w03) || !eq(before.w05, now.w05)) return '';
  if (typeof before.volume === 'number' && typeof now.volume === 'number' && Math.abs(before.volume - now.volume) > 1e-4 * Math.abs(now.volume)) return '';
  const n = names.slice(0, 8).join(', ') + (names.length > 8 ? ', …' : '');
  const add = !String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).includes('addsteps');   // 2.205: they can be added now (oak_cq.py, added_step)
  return sv
    ? `**Ingenting ändrades.** Skanningen byggdes en gång till och gav samma del som förut: ${now.step}. ${add ? 'Ett nytt hål, ett urtag eller en form lägger jag till på den delen om du säger var och hur stort.' : 'Nya hål, urtag och former kan inte läggas till på den delen här: det görs i ett CAD-program, i STEP-filen.'}${n ? ` Det jag kan ändra är de namngivna måtten: ${n}.` : ''}`
    : `**Nothing was changed.** The scan was built once more and gave the same part as before: ${now.step}. ${add ? 'A new hole, cut or shape I add to that part when you say where and how big.' : `New holes, cuts and shapes can't be added to that part here: that is done in a CAD program, on the STEP file.`}${n ? ` What I can change are its named sizes: ${n}.` : ''}`;
}
module.exports = { SHORT, pieces, say, places, mm, worse, same, inSwedish };
