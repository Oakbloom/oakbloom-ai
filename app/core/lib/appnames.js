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

module.exports = { norm, wordsOf, NOT, generic, menu, menuDirs, askedFor };
