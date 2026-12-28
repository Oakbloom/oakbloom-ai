// Oakbloom Core - "make a logo in Blender": which program does the user want used, and is it on this computer? (2.194)
// For the card of lib/programs.js, before the model has done a step.
//   - Whether the user wants it used, or only writes about it, is read from the sentence (askedFor). When in doubt: no card, and
//     the model finds out as before. A card nobody asked for stops an answer, which is worse than one that comes a step later.
//   - What is on the computer is read from the system's own menu (menu): a few small files; no program is started.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const wordsOf = s => String(s || '').match(/[\p{L}\p{N}][\p{L}\p{N}+._-]*/gu) || [];
// What the workspace has itself, and everyday words that are also packages.
const NOT = new Set('python python3 node nodejs npm pip git bash curl wget make find file test time which the and for with use word page game text data html pdf csv json'.split(' '));
// Everyday words in a system's menu, and what Oakbloom makes itself ("a budget in Excel" is a file, not a wish for Excel).
const PLAIN = new Set(('files maps clocks clock calendar contacts weather settings terminal console photos music videos video camera calculator characters fonts logs disks help software tour notes tasks paint mail store ' +
  'texteditor editor documentviewer imageviewer code web browser player viewer games chess mines excel powerpoint writer calc impress draw math base office connections health people phone snippingtool stickynotes tips').split(' '));
const generic = k => k.length < 3 || NOT.has(k) || PLAIN.has(k);

function menuDirs(win, env = process.env, home = os.homedir()) {
  if (win) return [env.ProgramData, env.APPDATA].filter(Boolean).map(d => path.join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  const share = [path.join(home, '.local/share'), path.join(home, '.local/share/flatpak/exports/share'), ...String(env.XDG_DATA_DIRS || '/usr/local/share').split(':').filter(Boolean), '/usr/share', '/var/lib/flatpak/exports/share'];
  return [...new Set(share)].map(d => path.join(d, 'applications'));
}
const plainName = s => String(s || '').replace(/\.(exe|lnk)$/i, '').replace(/[\s-]+\(?v?\d+(\.\d+)*\)?$/, '').trim();       // "Blender 5.3", "gimp-3.0"
function menuEntry(file, text) {
  const at = text.indexOf('[Desktop Entry]'); if (at < 0) return null;
  const part = text.slice(at + 15).split(/^\[/m)[0], get = k => (new RegExp(`^${k}[ \\t]*=[ \\t]*(.*)$`, 'm').exec(part) || [])[1] || '';
  if (get('Type').trim() !== 'Application' || /^true/i.test(get('NoDisplay')) || /^true/i.test(get('Hidden')) || /WebBrowser/.test(get('Categories'))) return null;
  const id = path.basename(file, '.desktop'), flat = /\bflatpak\b.*\brun\b/.test(get('Exec'));
  const exe = flat ? '' : path.basename((get('Exec').match(/"[^"]+"|\S+/g) || []).map(w => w.replace(/"/g, '')).find(w => w !== 'env' && !/^\w+=/.test(w)) || '');
  return { name: plainName(get('Name')), what: get('Comment') || get('GenericName'), start: flat ? `flatpak run ${id}` : exe, keys: [get('Name'), id.split('.').pop(), /^(python|java|sh$|bash|wine|steam|electron|gapplication|gtk-launch|xdg-open|snap$)/.test(exe) ? '' : exe] };
}
// Plain name -> { name, what, start }.
function menu(dirs, win) {
  const out = new Map();
  const walk = (d, deep) => {
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const f of list) {
      const p = path.join(d, f.name); let e = null;
      if (f.isDirectory()) { if (deep) walk(p, deep - 1); continue; }
      if (win) { if (/\.lnk$/i.test(f.name) && !/uninstall|avinstallera|readme|manual|\b(chrome|firefox|edge|brave|opera)\b/i.test(f.name)) e = { name: plainName(f.name), what: '', start: '', keys: [f.name.slice(0, -4)] }; }
      else if (/\.desktop$/.test(f.name)) { try { e = menuEntry(p, fs.readFileSync(p, 'utf8')); } catch { /* one that cannot be read */ } }
      if (e) for (const k of e.keys.flatMap(k => [norm(k), norm(plainName(k))])) if (!generic(k) && !out.has(k)) out.set(k, e);
    }
  };
  for (const d of dirs) walk(d, 3);
  return out;
}

// English and Swedish, and the small words of a few more languages.
const W = s => `(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`;
const HELLO = '^(?:(?:hi|hello|hey|hej|please|snälla|ok|okay|so|and|och|oakbloom)[\\s,!]+)*';
const WITH = new RegExp(W('in|with|using|use|via|i|med|använd|använda|mit|verwende|avec|dans|con|en|com|em|usando') + '\\s+(?:(?:the|my|our|min|mitt|programmet|program|app|appen|installed)\\s+)*', 'giu');
const YOU = new RegExp(HELLO + '(?:can|could|would|will|kan|skulle|vill)\\s+(?:you|du|ni)\\s+', 'iu');
const ASKS = new RegExp(HELLO + '(?:how|what|which|why|when|where|who|if|is|are|am|was|does|do\\s+(?:i|we|you)|did|has|have|should|can\\s+(?:i|we)|hur|vad|vilk\\w*|varför|när|var|vem|om|är|finns|har|kan\\s+(?:man|jag|vi)|ska|borde|wie|warum|comment|pourquoi|cómo|como)(?![\\p{L}])', 'iu');
const TALK = new RegExp(W("learn|tutorials?|explain|teach|guide|instructions?|compare|difference|recommend|summari[sz]e|translate|write|search|find|look up|tell me|show me how|recipe|versions?|lär|förklara|jämför|skillnad|sammanfatta|översätt|skriv|sök|hitta|berätta|recept"), 'iu');
const MINE = /^(?:i|we|my|the|this|it|jag|vi|min|mitt|den|det)\s+(?!(?:want|need|would|wish|vill|behöver|skulle)(?![\p{L}]))/iu;
const LATER = new RegExp(W('that|which|to|so|for|can|som|så|att|för|kan') + '\\s[^.]*?' + W('open|opens|import|imports|load|loads|edit|view|run|runs|work|works|play|use|used|öppna\\w*|importera\\w*|läsa|köra?|fungera\\w*|funkar|använda\\w*'), 'iu');
const NOPE = new RegExp(W("not|don't|dont|never|without|instead of|compatible|works?|like|about|inte|utan|istället för|kompatib\\w+|fungerar|liksom|om") + '[^,;]*$', 'iu');
// The names a program may have in this message: plain name -> as it was written, one to three words each, the longest first.
function askedFor(text) {
  const t = String(text || '').replace(/```[^]*?(?:```|$)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/’/g, "'"), out = new Map();
  if (t.length > 1500) return out;                                     // a pasted text: its words are not the user's wish
  for (const s of t.split(/(?<=[.!?])\s+|\n+/)) {
    const body = s.trim().replace(YOU, '');
    if (ASKS.test(body) || TALK.test(body) || MINE.test(body)) continue;
    for (const m of body.matchAll(WITH)) {
      const before = body.slice(0, m.index); if (NOPE.test(before) || LATER.test(before)) continue;
      const w = wordsOf(/^[^,;:!?()]*/.exec(body.slice(m.index + m[0].length))[0]).slice(0, 3).map(x => x.replace(/[._-]+$/, ''));
      for (let n = w.length; n >= 1; n--) { const name = w.slice(0, n).join(' '), k = norm(name); if (!generic(k) && !out.has(k)) out.set(k, name); }
    }
  }
  return out;
}

// "How do I make a hole in SolidCraft?": wants to know, not to have it done.
const asks = text => ASKS.test(String(text || '').trim().replace(YOU, ''));

// 2.198: programs that make solid parts, by plain name -> as their makers write it. When one of them is wanted and is not here, Oakbloom's own
// CAD program can do the job (its STEP files open in all of them). Names that are everyday words too (Fusion, Inventor) need their longer form.
const CAD = new Map(['SolidCraft', 'SolidWorks', 'Fusion 360', 'Autodesk Fusion', 'Autodesk Inventor', 'Onshape', 'FreeCAD', 'CATIA', 'Creo Parametric', 'Solid Edge', 'Siemens NX', 'Alibre', 'Shapr3D',
  'Plasticity', 'Tinkercad', 'DesignSpark', 'ZW3D', 'IronCAD', 'CadQuery'].map(n => [norm(n), n]));
const MAKES = new RegExp(W('make|build|create|design|model|draw|gör|göra|skapa|bygg|bygga|konstruera|modellera|rita'), 'iu');
const FLAT = new RegExp(W('drawings?|blueprints?|floor ?plans?|render(?:ing|s)?|animations?|simulations?|simulate|ritning(?:ar)?|planlösning|simulering'), 'iu');
// The CAD program in which this message wants a part made: its plain name, or ''.
const cadWish = text => (MAKES.test(text) && !FLAT.test(text) && [...askedFor(text).keys()].find(k => CAD.has(k))) || '';
// 2.201: a new part wanted as a STEP file, with no program named: only a CAD program makes one.
const STEP = /(?<![\p{L}\p{N}])(?:step|stp)[- ]?(?:file|format|fil)(?![\p{L}])|\.(?:step|stp)(?![\p{L}])/iu;
const OLD = /(?<!\p{L})(?:attached|convert\w*|bifogade?|konvertera)(?!\p{L})|(?<!\p{L})(?:this|that|these|my|the|from|into|open|den här|mitt?|min|från|öppna)(?:\s+[\p{L}\d._-]+)?\s+[\w-]*\.?(?:step|stp)(?!\p{L})/iu;
const NEED = new RegExp(W('need|want|behöver|vill ha'), 'iu');
const stepWish = text => { const t = String(text || '').trim().replace(YOU, ''); return t.length <= 1500 && STEP.test(t) && (MAKES.test(t) || NEED.test(t)) && !ASKS.test(t) && !TALK.test(t) && !FLAT.test(t) && !OLD.test(t); };

// 2.198: "can you help me install SolidCraft?": plain name -> as it was written. Not "how do I install …" (a question), and not what goes into
// the workspace or into Oakbloom itself.
const WANTS = "(?:(?:please|just|snälla|then|now)\\s+|(?:help me(?: to)?|hjälp(?:a)? mig(?: att)?|i(?:'d| would) like (?:you )?to|i (?:want|need) (?:you )?to|jag vill(?: att du)?|jag behöver)\\s+)*";
const INSTALL = new RegExp(HELLO + WANTS + '(?:download and install|install|installera|installerar)\\s+(?:(?:the|latest|newest|version|of|program|programmet|app|appen|senaste|versionen|av)\\s+)*([^,;:!?()]+)', 'iu');
const INSIDE = new RegExp(W("a|an|en|ett|it|that|this|them|these|those|everything|all|den|det|dem|allt|in|into|i|packages?|paket(?:et)?|librar(?:y|ies)|bibliotek|modules?|dependenc(?:y|ies)|requirements|plugins?|extensions?|add-?ons?|connectors?|mcp|servers?|tools?|skills?|models?|modell\\w*|voices?|workspace|engine|oakbloom|" +
  'numpy|scipy|pandas|matplotlib|pillow|requests|opencv|torch|pytorch|tensorflow|flask|django|react|vue|express|typescript|vite|bpy|uv|playwright|chromium|qwen|gemma|muse|whisper|chatterbox|flux|arcangel|llama'), 'iu');
function installWish(text) {
  const t = String(text || '').replace(/’/g, "'").trim(), out = new Map(); if (t.length > 400 || /[@/\\]|==|```/.test(t)) return out;
  for (const s of t.split(/(?<=[.!?])\s+|\n+/)) {
    const m = INSTALL.exec(s.trim().replace(YOU, '')); if (!m) continue;
    const w = wordsOf(m[1].split(new RegExp('\\.?\\s+' + W('and|och|on|på|from|från|for|för|åt|till|with|med|using|via|so|så|to|att|please|now|nu|again|igen|tack')))[0].replace(/\s+(?:app|program|programmet)$/i, '')).map(x => x.replace(/[._-]+$/, '')), name = w.join(' ');
    if (w.length && w.length < 4 && !INSIDE.test(name) && !NOT.has(norm(name)) && norm(name).length > 1) out.set(norm(name), name);
  }
  return out;
}

module.exports = { CAD, cadWish, stepWish, installWish, asks, norm, wordsOf, NOT, generic, menu, menuDirs, askedFor };
