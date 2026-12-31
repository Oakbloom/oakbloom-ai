// 2.203: a scan job asked for in plain words. Seen on a laptop: "Make a CAD part as a STEP file from the scan
// bracket.stl in my Parts folder" ran 12 minutes of the model's own mesh code and made no part, because Oakbloom's
// own scan build only started once the model asked for the scan's sketches, and a scan that lies in the Parts folder
// (not attached) did not even count as a CAD chat. The app reads the user's words itself, with no model instruction:
// - named(text, files): which of the Parts folder's files the words name ("bracket.stl", "the scan bracket",
//   a letter wrong in the name).
// - ask(text): do the words want a CAD part made from a scan (English or Swedish, small spelling mistakes)? Not a
//   question about the file, a comparison, a measurement or a print.
// - job({ text, attached, earlier, parts, before }): the one scan the job is about, or null. 2.215: with several attached, the one the words
//   name, or else the first, with the others in `rest` (the answer says so). before: the message before, for the card's "Scan to CAD is added.".
'use strict';
const SCAN = /\.(stl|obj)$/i, CAD = /\.(stl|step|stp|3mf|obj|iges|igs|ply)$/i;
const low = s => String(s || '').toLowerCase();

// how many single-letter changes apart two words are (stops counting past `max`)
function apart(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? prev[j - 2] + 1 : 99);   // (two letters swapped count once: prev is one row back, close enough for one swap)
    prev = cur;
  }
  return prev[b.length];
}
// a word as the user may have typed it: short words exactly, longer ones one letter off, long ones two
const like = (w, v) => w === v || (v.length >= 5 && w.length >= 4 && apart(w, v, v.length >= 9 ? 2 : 1) <= (v.length >= 9 ? 2 : 1));
const words = t => low(t).split(/[^a-z0-9åäöé]+/).filter(Boolean);
const any = (ws, vocab) => ws.some(w => vocab.some(v => like(w, v)));

const SCANWORD = /\b(3d[- ]?scan\w*|scan(ned|s)?|skann\w*|inskann\w*|scann\w*|stl|mesh|parts[- ]?(folder|mapp\w*)|mappen parts)\b/i;

function named(text, files) {
  const t = low(text), out = [];
  const typed = (t.match(/[a-z0-9åäö_\-.()]+\.(stl|step|stp|3mf|obj|iges|igs|ply)\b/g) || []);
  for (const f of files || []) {
    if (!CAD.test(f)) continue;
    const n = low(f), stem = n.replace(/\.[^.]+$/, '');
    const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (typed.includes(n)) out.push(f);
    else if (typed.some(x => x.replace(/^.*\./, '') === n.replace(/^.*\./, '') && apart(x.replace(/\.[^.]+$/, ''), stem, stem.length >= 8 ? 2 : 1) <= (stem.length >= 8 ? 2 : stem.length >= 4 ? 1 : 0))) out.push(f);
    else if (stem.length >= 3 && SCANWORD.test(t) && new RegExp(`(^|[^a-z0-9åäö])${esc}($|[^a-z0-9åäö.])`).test(t) && !typed.length) out.push(f);
  }
  return out;
}

const MAKE = ['make', 'create', 'build', 'generate', 'turn', 'convert', 'rebuild', 'recreate', 'redraw', 'draw', 'design', 'construct', 'produce', 'export', 'want', 'need', 'get', 'give',
  'gör', 'göra', 'skapa', 'bygg', 'bygga', 'rita', 'konstruera', 'omvandla', 'konvertera', 'vill', 'behöver', 'exportera', 'ta', 'få', 'fixa', 'återskapa'];
const TARGET = ['cad', 'step', 'stp', 'parametric', 'parametrisk', 'parametriska', 'solid', 'solidmodell', 'cadmodell', 'cadfil', 'stepfil', 'cadpart', 'caddel'];
const NOT = ['compare', 'comparison', 'jämför', 'jämföra', 'jämförelse', 'deviation', 'deviations', 'avvikelse', 'avvikelser', 'measure', 'mät', 'mäta', 'wear', 'worn', 'slitage', 'sliten',
  'print', 'skriv', 'slice', 'slicer', 'repair', 'laga', 'triangles', 'trianglar', 'watertight'];

function ask(text) {
  const t = low(text), ws = words(t);
  if (any(ws, NOT) || /\b(how many|hur många)\b/.test(t)) return false;
  const rev = ws.some(w => like(w, 'reverse') || like(w, 'omvänd')) && ws.some(w => /^eng[a-z]{3,}/.test(w) && apart(w.slice(0, 8), 'engineer', 2) <= 2 || like(w, 'konstruktion') || like(w, 'konstruera'));
  if (rev || /\bscan[- ]?to[- ]?cad\b/.test(t) || /\b(stl|obj|scan\w*|skann\w*|mesh)\b.{0,40}\b(to|till|into|as|som)\b.{0,25}\b(step|stp|cad)\b/.test(t)) return true;
  return any(ws, MAKE) && any(ws, TARGET);
}

// Of several scans: the one that the words name (then nothing is left), or the first and which ones are left.
function pick(text, scans, where) {
  const said = named(text, scans);
  if (said.length === 1) return { file: said[0], where };
  // "a CAD part from these two scans": perhaps one part, scanned in halves. That is for the model to ask about.
  const many = /\b(parts|\p{L}*delar\p{L}*|each|every|separate\p{L}*|separat\p{L}*|varje|var och en|varsin)(?!\p{L})/iu.test(text);
  if (!many && (said.length > 1 || /(?<!\p{L})(these|those|two|both|dessa|de här|båda|bägge|två|\d)(?!\p{L})[^.!?]{0,20}(scans|skanningar|files|filer|stl)/iu.test(text))) return null;
  const list = said.length ? said : scans;
  return { file: list[0], where, ...(list.length > 1 ? { rest: list.slice(1), ...(many ? { all: true } : {}) } : {}) };   // all: "make CAD parts from these": one after the other, in one answer
}
// After one of several scans: the next one, named by the user ("arm.stl", "now arm.stl please", "gör en CAD-del av arm"). Null for a question, a comparison, a change.
function next(text, scans) {
  const said = named(`scan ${text}`, scans); if (said.length !== 1 || /\?\s*$/.test(text)) return null;
  const ws = words(low(text).replace(low(said[0]), ' ').replace(low(said[0]).replace(/\.[^.]+$/, ''), ' '));
  return ask(text) || (ws.length <= 4 && !any(ws, NOT) && !ws.some(w => /\d/.test(w))) ? said[0] : null;
}
// "Now this one too." with a new scan, after a part was built in the chat: the same job once more. Not a question or a change.
function too(text) {
  const ws = words(text);
  return ws.length > 0 && ws.length <= 8 && !/\?/.test(text) && !any(ws, NOT) && !ws.some(w => /\d/.test(w)) && /(?<!\p{L})(too|also|next|same|likewise|också|oxå|med|även|nästa|samma|likadant)(?!\p{L})/iu.test(text) && !/^(how|what|which|why|is|does|hur|vad|vilken|vilket|varför|är)\b/i.test(String(text).trim());
}
function job({ text = '', attached = [], earlier = [], parts = [], before = '' } = {}) {
  if (!ask(text)) return null;
  const now = [...new Set(attached.filter(n => SCAN.test(n)))];
  if (now.length) return pick(text, now, 'attached');
  const old = [...new Set(earlier.filter(n => SCAN.test(n)))];
  if (old.length > 1 && /^scan to cad is (added|updated)\b/i.test(String(text).trim())) return pick(before, old, 'attached');   // the card's button: what was asked before it
  const said = named(text, parts);
  const scans = said.filter(n => SCAN.test(n));
  if (scans.length === 1) return { file: scans[0], where: 'parts' };
  if (scans.length > 1) return null;
  return old.length === 1 && !said.length ? { file: old[0], where: 'attached' } : null;
}

// 2.215: a chat with a 3D file leaves out the tools that CAD work never needs (makeTools, lean). Asked for a page, a game or a document in
// such a chat, the model then said that it cannot open a page at all. One of the user's last three messages names such a thing: all tools.
const OTHER = /(?<![\p{L}\d])(?:web ?(?:pages?|sites?|sida[n]?|sidor)|webb?(?:sid(?:a|an|or)|plats(?:en)?)|hemsida[n]?|home ?page|html|(?:the|a|this|that|my) page(?!-)|sidan|games?|spel(?:et)?|excel|xlsx|spreadsheets?|kalkylark(?:et)?|word(?:-| )?(?:document|dokument|fil|file)|docx|pptx|powerpoint|presentation(?:en)?|pdf|python|javascript)(?![\p{L}\d])/iu;
const otherJob = rows => rows.filter(m => m.role === 'user' && !(m.data && m.data.hidden)).slice(-3).some(m => OTHER.test(String(m.content || '')));

module.exports = { otherJob, named, ask, job, next, too, apart };
