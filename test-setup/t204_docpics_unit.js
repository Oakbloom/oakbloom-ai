// 2.204: pictures in the Word and PDF files Oakbloom makes: ![what it shows](photo.jpg).
//   node test-setup/t204_docpics_unit.js [folder to keep the files in]
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const LIB = path.join(__dirname, '..', 'app', 'core', 'lib');
const office = require(path.join(LIB, 'office')), docpics = require(path.join(LIB, 'docpics')), { blocks } = require(path.join(LIB, 'markdown')), { unzip } = require(path.join(LIB, 'docs'));
const DIR = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 't204-')); fs.mkdirSync(DIR, { recursive: true });

// A PNG of each kind: a red field with a blue corner at the top left.
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t, 'latin1'), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(office.crc32(b)); return Buffer.concat([l, b, c]); };
function png(w, h, colour, bits = 8, extra = []) {
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = bits; head[9] = colour; const rows = [];
  for (let y = 0; y < h; y++) {
    const px = []; for (let x = 0; x < w; x++) { const blue = x < w / 4 && y < h / 4; px.push(...{ 0: [blue ? 0 : 255], 2: blue ? [0, 0, 255] : [255, 0, 0], 3: [blue ? 1 : 0], 4: [blue ? 0 : 200, x < w / 2 ? 255 : 0], 6: [blue ? 0 : 255, 0, blue ? 255 : 0, x < w / 2 ? 255 : 0] }[colour]); }
    let b = Buffer.from(px); if (bits === 1) { const s = Buffer.alloc(Math.ceil(w / 8)); px.forEach((v, i) => { if (v) s[i >> 3] |= 128 >> (i & 7); }); b = s; } if (bits === 16) b = Buffer.from(px.flatMap(v => [v, v]));
    rows.push(Buffer.from([0]), b);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const palette = [chunk('PLTE', Buffer.from([255, 0, 0, 0, 0, 255]))];
// A small JPEG's head is all the size is read from; the turn is a note in it.
const jpg = turn => Buffer.concat([Buffer.from([255, 216, 255, 225, 0, 34]), Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0', 'latin1'), Buffer.from([turn, 0, 0, 0, 0, 0, 0]), Buffer.from([255, 192, 0, 17, 8, 0, 100, 0, 200, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0, 255, 217])]);

(async () => {
  // What counts as a picture in the text
  const kinds = md => blocks(md).map(b => (b.type === 'image' ? `[${b.alt}|${b.src}]` : b.type)).join(' ');
  assert.equal(kinds('# T\nSome words\n![A chart](chart.png)\nmore words'), 'heading para [A chart|chart.png] para');
  assert.equal(kinds('![a](my photo (1).jpg) ![b](</x/y z.png>)\n- ![c](c.png "Title")'), '[a|my photo (1).jpg] [b|/x/y z.png] [c|c.png]');
  assert.equal(kinds('See ![a](b.png) here'), 'para');
  // Sizes and turns
  assert.deepEqual([1, 3, 6, 8].map(n => docpics.read(jpg(n), 'x').turn), [0, 180, 90, 270]);
  const p = docpics.read(jpg(6), 'x'); assert.deepEqual([p.w, p.h, docpics.size(p, 453, 700)], [200, 100, { w: 75, h: 150 }]);
  assert.throws(() => docpics.read(Buffer.from('GIF89a, and so on, and so on, and so on'), 'a.gif'), /a\.gif is not a PNG or JPEG/);
  assert.throws(() => docpics.read(jpg(1).subarray(0, 40), 'a.jpg'), /damaged/);
  // The files themselves
  const files = { 'rgb.png': png(400, 200, 2), 'clear.png': png(400, 200, 6), 'grey.png': png(40, 40, 0), 'greyclear.png': png(40, 40, 4), 'few.png': png(64, 64, 3, 1, palette), 'deep.png': png(64, 64, 2, 16), 'big.png': png(900, 3000, 2) };
  const readBytes = async f => { const n = String(f).replace(/^sub\//, ''); if (!files[n] || n === f && /only/.test(f)) throw new Error(`there is no picture ${f}`); return files[n]; };
  const md = '# Pictures\n\nBefore.\n\n' + Object.keys(files).map(f => `![${f} & "more"](${f})\n\nThat was ${f}.`).join('\n\n');
  for (const name of ['a.pdf', 'a.docx']) {
    const args = { path: name, markdown: md }, r = office.build(args, await office.picturesFor(args, readBytes));
    assert.ok(!r.error, r.error); assert.match(r.summary, /, 7 pictures, about/); fs.writeFileSync(path.join(DIR, name), r.buffer);
    if (name === 'a.pdf') assert.equal((r.buffer.toString('latin1').match(/\/Subtype \/Image/g) || []).length, 9);        // two of them with what is seen through
    else { const z = unzip(r.buffer), get = n => z.bytes(n); assert.ok(get('word/media/picture7.png')); assert.equal(String(get('word/document.xml')).split('<pic:pic>').length, 8); assert.match(String(get('word/document.xml')), /descr="rgb\.png &amp; &quot;more&quot;"/); }
  }
  { const args = { path: 'a.pptx', markdown: '# Trip\nSummer\n\n# Beach\n- Sun\n- Sea\n![The beach](rgb.png)\n\n# Many\n![1](rgb.png) ![2](grey.png)\n![3](few.png)\n![4](deep.png)\n![5](rgb.png)\nNotes: say this' }, r = office.build(args, await office.picturesFor(args, readBytes));
    assert.ok(!r.error, r.error); assert.equal(r.summary, 'PowerPoint presentation, 4 slides, 4 pictures'); const z = unzip(r.buffer), pics = n => (z.text(`ppt/slides/slide${n}.xml`).match(/<p:pic>/g) || []).length;
    assert.deepEqual([1, 2, 3, 4].map(pics), [0, 1, 4, 1]); assert.equal(z.names.filter(n => /media/.test(n)).length, 4); assert.match(z.text('ppt/slides/slide2.xml'), /Sun.*descr="The beach"/s); assert.match(z.text('ppt/slides/_rels/slide2.xml.rels'), /media\/picture1\.png/); }
  assert.ok((await office.picturesFor({ path: 'sub/a.pdf', markdown: '![x](rgb.png)' }, async f => { if (f !== 'sub/rgb.png') throw new Error('no'); return files['rgb.png']; })).size === 1, 'named from the folder of the document');
  await assert.rejects(office.picturesFor({ path: 'a.pdf', markdown: '![x](none.png)' }, readBytes), /there is no picture none\.png/);
  await assert.rejects(office.picturesFor({ path: 'a.pdf', markdown: '![x](https://a.se/b.png)' }, readBytes), /not an address/);
  assert.match(office.build({ path: 'a.docx', markdown: 'Just words.' }).summary, /^Word document, about 2 words$/);
  if (!process.argv[2]) fs.rmSync(DIR, { recursive: true, force: true });
  console.log('t204 pictures in documents: all passed');
})().catch(e => { console.error(e); process.exit(1); });
