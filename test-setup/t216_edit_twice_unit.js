// 2.209: the same change of a picture is not made twice in one answer.   node t216_edit_twice_unit.js
'use strict';
const assert = require('node:assert'), { editedTwice: f } = require('../app/core/lib/agent');
const did = i => [{ name: 'edit_picture', ok: true, args: { instruction: i } }], a = 'Change the bicycle to blue, keep everything else exactly the same.';
assert.ok(f(did(a), { instruction: a }, 'Now make the bicycle blue, and keep everything else the same.'));
assert.ok(f(did(a), { instruction: 'Change the bicycle to blue and keep everything else the same.' }, 'make it blue'));
assert.ok(!f(did(a), { instruction: 'Add snow on the roof of the house, keep the bicycle blue.' }, 'blue bicycle, and snow on the roof'));
assert.ok(!f(did(a), { instruction: a }, 'Give me three versions with a blue bicycle')); assert.ok(!f([], { instruction: a }, 'blue'));
assert.ok(!f([{ ...did(a)[0], ok: false }], { instruction: a }, 'blue'), 'one that failed may be tried again');
// a question about something the user said no to is answered, not asked about once more
{ const { asksWhyNot: w } = require('../app/core/lib/agent');
  const rows = (q, summary = 'not allowed by you') => [{ role: 'user', content: 'Add a cone' }, { role: 'assistant', content: '' }, { role: 'tool', content: 'x', data: { summary } }, { role: 'assistant', content: 'The cone was not made.' }, { role: 'user', content: q }];
  for (const q of ['Why is there no cone?', 'why?', 'But why is it not there?', 'Varför finns det ingen kon?', 'Where is the cone?']) assert.ok(w(rows(q)), q);
  for (const q of ['Try again', 'Yes, add it', 'Why not? Add it now.', 'Add the cone anyway?', 'Can you add it after all?']) assert.ok(!w(rows(q)), q);
  assert.ok(!w(rows('Why is there no cone?', 'done'))); assert.ok(!w([{ role: 'user', content: 'Why?' }])); }
// a photo in black and white needs no picture model
{ const { plainEdit: g } = require('../app/core/lib/agent'), i = 'Convert this image to black and white grayscale', b = 'Increase brightness, add warm tones, crop, resize, sharper, rotate';
  for (const q of ['Make this photo black and white and give me the file.', 'Gör bilden svartvit', 'can you turn this picture into grayscale?']) assert.ok(g(i, q), q);
  for (const q of ['Make this photo a bit brighter and warmer, and check that it looks natural.', 'Crop it to 600x600', 'rotate the picture 90 degrees to the left', 'Gör fotot lite ljusare, men inte för mycket', 'Resize my photo to 1200 px wide', 'more contrast please', 'Gör bilden lite ljusare och rakare, den lutar åt höger.', 'straighten the horizon', 'Räta upp fotot', 'It is a bit tilted, make it straight', 'Vrid bilden 90 grader åt höger']) assert.ok(g(b, q), q);
  for (const q of ['Make it black and white with a red umbrella', 'Make it look like an old black and white film with grain', 'Make it winter', 'Make the sky brighter', 'Remove the car and make it brighter', 'Make it cooler', 'Give the dog a smaller hat', 'Gör huset större', 'Make it look like a warm summer evening', 'Make her hair darker', 'cut out the person', 'straighten her hair', 'raka mannen', 'make the tower lean', 'make the background black and white']) assert.ok(!g(b + i, q), q); assert.ok(!g('Make it winter', 'black and white')); }
// the same document under a second name
{ const { sameDocument: d } = require('../app/core/lib/agent'), text = '# Hyresavtal\n\nMellan Anna och Bo.\n\nHyran är 9 000 kr.\n\nUppsägning tre månader.', t = [{ name: 'create_document', ok: true, args: { path: 'Oakbloom/kontrakt-hybrid.docx', markdown: text } }];
  assert.equal(d(t, { path: 'kontrakt.docx', markdown: text }), 'kontrakt-hybrid.docx'); assert.equal(d(t, { path: 'Oakbloom/kontrakt-hybrid.docx', markdown: text }), null, 'the same file again');
  assert.equal(d(t, { path: 'kontrakt.pdf', markdown: text }), null, 'also as a PDF is meant'); assert.equal(d(t, { path: 'brev.docx', markdown: '# Brev\n\nHej Anna.\n\nTack för senast.\n\nBo' }), null); }
// 2.215: a workbook with a fault, made again under a second name (seen); two good ones are meant
{ const { sameDocument: d } = require('../app/core/lib/agent'), { build } = require('../app/core/lib/office'), rows = sum => [['Post', 'Belopp'], ['Hyra', 9000], ['Mat', 4000], ['Resor', 1500], ['Summa', sum]], a = (path, sum) => ({ path, sheets: [{ name: 'Budget', rows: rows(sum) }] });
  const bad = a('budget.xlsx', 13500), note = build(bad, new Map()).note; assert.ok(/create the file again/.test(note), note); const t = [{ name: 'create_document', ok: true, args: bad, text: 'Created budget.xlsx.\n' + note }];
  assert.equal(d(t, a('budget-2.xlsx', '=SUM(B2:B4)')), 'budget.xlsx'); assert.equal(d(t, a('budget.xlsx', '=SUM(B2:B4)')), null, 'the same file again');
  assert.equal(d([{ ...t[0], text: 'Created budget.xlsx.' }], a('februari.xlsx', '=SUM(B2:B4)')), null, 'two good ones'); assert.equal(d(t, { path: 'x.xlsx', sheets: [{ rows: [['Namn', 'Ålder'], ['Anna', 4], ['Bo', 5]] }] }), null); }
console.log('edit twice unit passed');
// 2.209: an English chat gets an English name (seen: "Lån i Excel"), a Swedish one a Swedish name; others as the model finds
{ const { english: e, swedish: s } = require('../app/core/lib/offertext'), loan = 'Make an Excel sheet for a loan of 285 000 kr over 5 years with the same payment every month.';
  assert.ok(e(loan) && !s(loan)); assert.ok(s('Gör ett Excelark för ett lån') && !e('Gör ett Excelark för ett lån')); assert.ok(!e('Erstelle eine Tabelle') && !e('hi')); }
