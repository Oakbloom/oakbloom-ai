// 2.222: Word and PowerPoint files say which language they are in, so that the spelling is checked with that dictionary (they said English always).
//   node test-setup/t254_text_language_unit.js     LIGHT_ROOT=folder with Pyodide: also a Word file that a Python program makes
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), zlib = require('zlib'), LIB = path.join(__dirname, '../app/core/lib');
const { textLang } = require(path.join(LIB, 'textlang.cjs')), { build } = require(path.join(LIB, 'office.js'));
let n = 0; const is = (a, b, m) => { assert.strictEqual(a, b, m); n++; };
// name -> text of each part of a zip
const parts = b => { const out = {}; let e = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), at = b.readUInt32LE(e + 16); for (let i = b.readUInt16LE(e + 10); i > 0; i--) {
  const how = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), nl = b.readUInt16LE(at + 28), lh = b.readUInt32LE(at + 42), from = lh + 30 + b.readUInt16LE(lh + 26) + b.readUInt16LE(lh + 28), raw = b.subarray(from, from + size);
  out[b.toString('utf8', at + 46, at + 46 + nl)] = (how ? zlib.inflateRawSync(raw) : raw).toString('utf8'); at += 46 + nl + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32); } return out; };
const SV = 'Hej! Här är rapporten om mötet. Vi gick igenom planen för våren, och det blev bra.', EN = 'This is the report about the meeting that we had in March.';

for (const [t, want] of [[SV, 'sv-SE'], [EN, 'en-GB'], ['Der Bericht ist für die Kunden und wird nicht mit der Post verschickt.', 'de-DE'],
  ['Dette er en rapport om møtet, og vi kan ikke komme etter at det er ferdig. Han hadde mye av det.', 'nb-NO'], ['Dette er en rapport om mødet, og vi kan ikke komme efter det. Meget af det er gjort.', 'da-DK'],
  ['Tämä on raportti ja se ei ole valmis, mutta se on hyvä.', 'fi-FI'], ['Le rapport est pour les clients et il ne sera pas envoyé par la poste.', 'fr-FR'], ['El informe es para los clientes y no se envía por correo.', 'es-ES'],
  ['## Att göra på lördag\n- Köp bröd\n- Smör', 'sv-SE'], ['Budget 2027', ''], ['', ''], ['```\n' + SV + '\n```\n' + EN, 'en-GB']]) is(textLang(t), want, t);

const word = (md, title) => /<w:lang w:val="([^"]+)"/.exec(parts(build({ path: 'a.docx', markdown: md, title }).buffer)['word/styles.xml'])[1];
is(word(SV), 'sv-SE'); is(word(EN), 'en-GB'); is(word('Budget 2027'), 'en-GB', 'too short to tell: as before');
const langs = md => { const p = parts(build({ path: 'a.pptx', markdown: md }).buffer); return [...new Set(Object.entries(p).filter(([k]) => /^ppt\/(slides|notesSlides)\/\w+\.xml$/.test(k)).flatMap(([, t]) => [...t.matchAll(/ lang="([^"]+)"/g)].map(m => m[1])))].join(); };
is(langs(`# Mötet\n- ${SV}\n\nNotes: ${SV}`), 'sv-SE'); is(langs(`# The meeting\n- ${EN}`), 'en-US');

(async () => {
  if (!process.env.LIGHT_ROOT) { console.log(`T254 TEXT LANGUAGE PASSED (${n}; no LIGHT_ROOT, so Python was not tried)`); return; }
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'oak254-')); fs.mkdirSync(path.join(D, 'ws')); const ws = require(path.join(LIB, 'lightws.js')); ws.configure({ root: process.env.LIGHT_ROOT, folder: path.join(D, 'ws') });
  const go = async (name, text, more = '') => { const r = await ws.runPython({ code: `from docx import Document\nd = Document()\n${more}d.add_heading('X', 1)\nd.add_paragraph(${JSON.stringify(text)})\nd.save('${name}')\nprint('ok')` }); assert(r.ok && /ok/.test(r.text), r.text); return /<w:docDefaults>[\s\S]*?<w:lang w:val="([^"]+)"/.exec(parts(fs.readFileSync(path.join(D, 'ws', name)))['word/styles.xml'])[1]; };
  is(await go('sv.docx', SV), 'sv-SE'); is(await go('en.docx', EN), 'en-US');
  fs.rmSync(D, { recursive: true, force: true }); console.log(`T254 TEXT LANGUAGE PASSED (${n}, Python too)`);
})().catch(e => { console.error(e); process.exit(1); });
