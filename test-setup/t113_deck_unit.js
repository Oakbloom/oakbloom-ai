// 2.113: pictures, charts and SmartArt of an attached PowerPoint file (lib/deck.js, lib/docs.js).  node t113_deck_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const L = f => require('../app/core/lib/' + f);
const docs = L('docs.js'), { sizeOf } = L('deck.js'), { zip } = L('office.js'), { makeTools } = L('tools.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-deck-'));
docs.configure(dir);
const png = (w, h, fill = 0) => { const b = Buffer.alloc(40, fill); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const rels = list => `<Relationships>${list.map(([id, type, target, more = '']) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${more}/>`).join('')}</Relationships>`;
const say = t => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
const pic = (id, descr = '', cx = 5000000) => `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Bild" descr="${descr}"/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cx}"/></a:xfrm></p:spPr></p:pic>`;
const slide = (body, more = '') => `<p:sld${more}><p:cSld>${body}</p:cSld></p:sld>`;
const pts = (list, tag = 'strCache', fmt = '') => `<c:${tag}>${fmt}${list.map((v, i) => (v === null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:${tag}>`;
const ser = (name, cat, val) => `<c:ser><c:tx><c:strRef>${pts([name])}</c:strRef></c:tx><c:cat>${cat}</c:cat><c:val><c:numRef>${pts(val, 'numCache', '<c:formatCode>0.0</c:formatCode>')}</c:numRef></c:val></c:ser>`;
const cats = `<c:strRef>${pts(['Q1', 'Q2 | A', 'Q3'])}</c:strRef>`, days = `<c:numRef>${pts([46000, 46001], 'numCache', '<c:formatCode>yyyy\\-mm\\-dd</c:formatCode>')}</c:numRef>`;
const chart = (kind, body, title) => `<c:chartSpace><c:chart><c:title><c:tx><c:rich>${say(title)}</c:rich></c:tx></c:title><c:plotArea><c:${kind}Chart><c:barDir val="col"/>${body}</c:${kind}Chart><c:valAx><c:title>${say('mkr')}</c:title></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
const files = [
  // slide2.xml is shown first; slide 4 is hidden
  ['ppt/presentation.xml', '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/><p:sldId id="258" r:id="rId3"/><p:sldId id="259" r:id="rId4"/></p:sldIdLst></p:presentation>'],
  ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slide', 'slides/slide1.xml'], ['rId2', 'slide', 'slides/slide2.xml'], ['rId3', 'slide', '/ppt/slides/slide3.xml'], ['rId4', 'slide', 'slides/slide4.xml']])],
  ['ppt/slides/slide2.xml', slide(`<p:bg><a:blip r:embed="rId3"/></p:bg>${say('F&amp;rst')}<a:p><a:r><a:t>Rad ett</a:t></a:r><a:br/><a:r><a:t>rad två</a:t></a:r></a:p><a:p><a:fld id="{1}" type="slidenum"><a:t>1</a:t></a:fld></a:p>${pic('rId1', 'Logotyp')}${pic('rId2', 'En r&#246;d pump')}${pic('rId3', 'liten', 200000)}`)],
  ['ppt/slides/_rels/slide2.xml.rels', rels([['rId1', 'image', '../media/logo.png'], ['rId2', 'image', '../media/pump.png'], ['rId3', 'image', '../media/bg.png'], ['rId4', 'notesSlide', '../notesSlides/notesSlide9.xml']])],
  ['ppt/notesSlides/notesSlide9.xml', `<p:notes>${say('Hälsa alla')}<a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld></a:p></p:notes>`],
  ['ppt/slides/slide1.xml', slide(`${say('Siffror')}${pic('rId1')}`)],
  ['ppt/slides/_rels/slide1.xml.rels', rels([['rId1', 'image', '../media/logo.png'], ['rId2', 'chart', '../charts/chart1.xml'], ['rId3', 'chart', '../charts/chart2.xml'], ['rId4', 'chart', '../charts/chart3.xml'], ['rId5', 'chartEx', '../charts/chartEx1.xml']])],
  ['ppt/charts/chart1.xml', chart('bar', ser('Norr', cats, [12.5, null, '0.30000000000000004']) + ser('S&#246;der', cats, [1, 2, 3]), 'Omsättning')],
  ['ppt/charts/chart2.xml', chart('line', ser('Kurs', days, [5, 6]), 'Kurs')],
  ['ppt/charts/chart3.xml', chart('scatter', [1, 2].map(k => `<c:ser><c:tx><c:strRef>${pts([`S${k}`])}</c:strRef></c:tx><c:xVal><c:numRef>${pts([k, 2 * k], 'numCache')}</c:numRef></c:xVal><c:yVal><c:numRef>${pts([7, 8], 'numCache')}</c:numRef></c:yVal></c:ser>`).join(''), 'Punkter')],
  ['ppt/charts/chartEx1.xml', `<cx:chartSpace><cx:chartData><cx:data id="0"><cx:strDim type="cat"><cx:lvl ptCount="2"><cx:pt idx="0">In</cx:pt><cx:pt idx="1">Ut</cx:pt></cx:lvl></cx:strDim><cx:numDim type="val"><cx:lvl ptCount="2"><cx:pt idx="0">40</cx:pt><cx:pt idx="1">-15</cx:pt></cx:lvl></cx:numDim></cx:data></cx:chartData><cx:chart><cx:title>${say('Kassa')}</cx:title><cx:series layoutId="waterfall"/></cx:chart></cx:chartSpace>`],
  ['ppt/slides/slide3.xml', slide(`${pic('rId1')}${pic('rId2')}${pic('rId4', 'Ritning')}<p:sp><p:spPr><a:blipFill><a:blip r:embed="rId5"/></a:blipFill></p:spPr></p:sp>`)],
  ['ppt/slides/_rels/slide3.xml.rels', rels([['rId1', 'image', '../media/logo.png'], ['rId2', 'image', '../media/copy.png'], ['rId3', 'diagramData', '../diagrams/data1.xml'], ['rId4', 'image', '../media/plan.emf'], ['rId5', 'image', '../media/big.png'], ['rId6', 'image', 'https://example.org/x.png', ' TargetMode="External"']])],
  ['ppt/diagrams/data1.xml', `<dgm:dataModel><dgm:ptLst><dgm:pt modelId="1"><dgm:t>${say('Köp')}</dgm:t></dgm:pt><dgm:pt modelId="2" type="parTrans"><dgm:t><a:p/></dgm:t></dgm:pt><dgm:pt modelId="3"><dgm:t>${say('Bygg')}</dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>`],
  ['ppt/slides/slide4.xml', slide(say('Gömd'), ' show="0"')],
  ['ppt/media/logo.png', png(300, 300, 1)], ['ppt/media/pump.png', png(800, 600, 2)], ['ppt/media/copy.png', png(800, 600, 2)], ['ppt/media/bg.png', png(900, 900, 3)], ['ppt/media/big.png', png(4000, 3000, 4)], ['ppt/media/plan.emf', Buffer.from('not a picture the model can see')],
];
(async () => {
  const buf = zip(files);
  const r = await docs.extract('d.pptx', buf, { pictures: true });
  const want = `[pics:${r.pics.id}] The numbered pictures can be seen with view_picture.

## Slide 1
F&rst
Rad ett rad två
(Picture 1: En röd pump)
(Speaker notes: Hälsa alla)

## Slide 2
Siffror
Chart (column): Omsättning [axes: mkr]
Category | Norr | Söder
Q1 | 12.5 | 1
Q2 / A |  | 2
Q3 | 0.3 | 3
Chart (line): Kurs [axes: mkr]
Category | Kurs
2025-12-09 | 5
2025-12-10 | 6
Chart (scatter): Punkter [axes: mkr]
S1
x | y
1 | 7
2 | 8
S2
x | y
2 | 7
4 | 8
Chart (waterfall): Kassa
Category | Value
In | 40
Ut | -15

## Slide 3
Diagram (SmartArt):
- Köp
- Bygg
(Picture 1)
(Picture that cannot be shown: Ritning)
(Picture 2)

## Slide 4 (hidden)
Gömd`;
  assert.strictEqual(r.text, want);
  assert.deepStrictEqual([r.pics.big, r.pics.points], [[2], 1_200_000], 'only the big one is made smaller');
  // Read from a folder: charts as before, nothing kept on disk, nothing promised.
  const before = fs.readdirSync(path.join(dir, 'docs')).length, plain = await docs.fullText('d.pptx', buf);
  assert(/Omsättning/.test(plain) && !/\[pics:|Picture \d/.test(plain) && fs.readdirSync(path.join(dir, 'docs')).length === before);

  // The tool: only in a chat with such a file, and only for its own pictures.
  const id = r.pics.id, chat = [{ data: { files: [{ text: r.text }] } }, { data: null }];
  const ids = docs.picsIn(docs.textsOf(chat));
  assert.deepStrictEqual(ids, [id]);
  const names = picIds => makeTools({ web: false, docs, picIds }).definitions().map(d => d.function.name);
  assert.deepStrictEqual([names([]), names(ids)], [[], ['view_picture']]);
  const t = makeTools({ web: false, docs, picIds: ids });
  const seen = await t.execute('view_picture', { pics: id, number: 1 });
  assert(seen.ok && seen.image.equals(png(800, 600, 2)) && /on slide 1\./.test(seen.text), seen.text);
  assert((await t.execute('view_picture', { pics: `[pics:${id}]`, number: '2' })).ok, 'id copied with its brackets');
  assert(/has pictures 1-2/.test((await t.execute('view_picture', { pics: id, number: 9 })).text));
  assert(!(await t.execute('view_picture', { pics: '0123456789ab', number: 1 })).ok, 'pictures of another chat');
  assert(!(await t.execute('view_picture', { pics: '../../x', number: 1 })).ok);
  docs.putPicture(id, 2, png(1200, 900)); assert.strictEqual(sizeOf(docs.picture(id, 2).buf).width, 1200);
  assert.throws(() => docs.putPicture(id, 2, Buffer.from('<html>')), /not a picture/);
  assert.throws(() => docs.putPicture(id, 99, png(9, 9)));

  // A deck that is too long for the message still names its pictures in the start; unused pictures are removed.
  const long = await docs.extract('l.pptx', zip(files.map(([n, d]) => (n.endsWith('slide4.xml') ? [n, slide(say('ord '.repeat(20000)))] : [n, d]))), { pictures: true });
  assert(long.doc && docs.picsIn([long.text]).length === 1);
  const old = docs.sweep(new Set([id]), -1000);
  assert.strictEqual(old.removed, 2); assert(docs.picture(id, 1)); assert.throws(() => docs.picture(long.pics.id, 1), /no longer/);

  // Sizes from the first bytes.
  const jpg = Buffer.from('ffd8ffe000040000ffc400040000ffc0001108012c019003', 'hex'), gif = Buffer.from('474946383961900132000000', 'hex');
  assert.deepStrictEqual([sizeOf(jpg), sizeOf(gif), sizeOf(Buffer.from('BM'))], [{ width: 400, height: 300 }, { width: 400, height: 50 }, null]);
  fs.rmSync(dir, { recursive: true });
  console.log('T113 DECK TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
