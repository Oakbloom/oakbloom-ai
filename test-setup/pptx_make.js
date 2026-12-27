// Makes test decks with lib/pptx.js and reads them back.  node pptx_make.js [outFolder]
const fs = require('fs'), path = require('path'), assert = require('assert');
const L = path.join(__dirname, '..', 'app', 'core', 'lib');
const { makePptx, splitSlides, parseSlide } = require(path.join(L, 'pptx.js')), { zip, build } = require(path.join(L, 'office.js')), docs = require(path.join(L, 'docs.js'));
const out = process.argv[2] || require('os').tmpdir();
const long = Array.from({ length: 16 }, (_, i) => `- Point ${i + 1}: this is a fairly long bullet that tells something useful about the project and its progress during the whole year`).join('\n');
const deck = `# Solceller för villan
Beslutsunderlag för styrelsen
14 december 2026

# Varför nu?
- **Elpriset** har stigit 23 % på två år
- Bidraget *grön teknik* ger 15 % avdrag
  - Gäller arbete och material
  - Max 50 000 kr per person och år
- Läs mer hos [Energimyndigheten](https://www.energimyndigheten.se/a?b=1&c=2)

Notes: Börja med elräkningen från januari.
Fråga vilka som har elbil.

# Kostnad
Tre offerter, inklusive moms:

| Leverantör | Effekt | Pris | Garanti |
|---|---|---|---|
| Solkraft AB | 10 kW | 142 000 kr | 25 år |
| Takel | 11 kW | 151 500 kr | 20 år |
| Norrsol | 9 kW | 128 000 kr | 15 år |

# För och emot
## För
- Lägre elräkning
- Högre värde på huset
## Emot
- Stor kostnad i början
- Taket måste vara i gott skick

# Nästa steg

# Plan
1. Välj leverantör
   - Fråga grannen
2. Ansök om bygglov
3. Boka installation

> Beslut tas senast 31 januari.

# A very long slide that does not fit on one page at all and that also has a long title to test the size
${long}

# Many rows
| Month | Sold |
|---|---|
${Array.from({ length: 25 }, (_, i) => `| Month ${i + 1} | ${(i + 1) * 1250} |`).join('\n')}

# Code
Run this:
\`\`\`
npm install
node *server*.js & <b>
\`\`\``;
(async () => {
  const r = makePptx(deck, { zip });
  fs.writeFileSync(path.join(out, 'deck.pptx'), r.buffer);
  const text = await docs.fullText('deck.pptx', r.buffer);
  console.log(r.slides, 'slides');
  for (const want of ['Solceller för villan', 'Speaker notes: Börja med elräkningen', '142 000 kr', 'Point 16', 'Month 25', 'node *server*.js &']) assert(text.includes(want), want);
  assert(!/\*\*/.test(text));
  const n = md => makePptx(md, { zip }).slides;
  assert.equal(n('# My deck\nsub\n## One\n- a\n## Two\ntext'), 3, '## as slides');
  assert.equal(n('## Intro\n- a\n\n---\n\n## Slide 2: Next\n- b'), 2, 'rules');
  assert.equal(n('# One\n- a\n\n---\n\n# Two\n- b\n\n---'), 2, 'rules and headings');
  assert.equal(n('Just some text'), 1);
  assert.equal(makePptx('# A\n- b\n  - c', { zip, title: 'The title' }).slides, 2);
  assert.equal(makePptx('# Heat pumps\nsub\n# A\n- b', { zip, title: 'Heat pumps for villas' }).slides, 2, 'no extra title slide');
  assert.equal(makePptx('# The title\nsub\n# A\n- b', { zip, title: 'The title' }).slides, 2);
  assert.equal(parseSlide(splitSlides('# Pros\n- a\n- b\n\n## Cons\n- c\n- d')[0]).title, 'Pros / Cons');
  const small = makePptx('# Local AI: a guide\n\n## Slide 1: Title Slide\n*   **Title:** Understanding local AI\n*   **Subtitle:** Five minutes\n*   **Image idea:** a laptop\n\n## Slide 2: What is it?\n* **Definition:** runs here\n* b', { zip });
  assert.equal(small.slides, 2, 'labels'); const st = await docs.fullText('s.pptx', small.buffer);
  assert(/Understanding local AI\s+Five minutes/.test(st) && /Definition: runs here/.test(st) && !/Title:|Subtitle:|Title Slide/.test(st), st);
  assert.equal(n('# One\n- a\n\n# Two\n- b\n\n---\n\n**Noteringar:**\n* say hi'), 2, 'notes at the end');
  assert(/PowerPoint/.test(build({ path: 'x.pptx', markdown: deck }).summary)); assert(build({ path: 'x.pptx' }).error);
  console.log('PPTX TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
