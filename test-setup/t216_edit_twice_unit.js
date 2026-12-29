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
{ const { onlyGrey: g } = require('../app/core/lib/agent'), i = 'Convert this image to black and white grayscale';
  for (const q of ['Make this photo black and white and give me the file.', 'Gör bilden svartvit', 'can you turn this picture into grayscale?']) assert.ok(g(i, q), q);
  for (const q of ['Make it black and white with a red umbrella', 'Make it look like an old black and white film with grain', 'Make it winter']) assert.ok(!g(i, q), q); assert.ok(!g('Make it winter', 'black and white')); }
// the same document under a second name
{ const { sameDocument: d } = require('../app/core/lib/agent'), text = '# Hyresavtal\n\nMellan Anna och Bo.\n\nHyran är 9 000 kr.\n\nUppsägning tre månader.', t = [{ name: 'create_document', ok: true, args: { path: 'Oakbloom/kontrakt-hybrid.docx', markdown: text } }];
  assert.equal(d(t, { path: 'kontrakt.docx', markdown: text }), 'kontrakt-hybrid.docx'); assert.equal(d(t, { path: 'Oakbloom/kontrakt-hybrid.docx', markdown: text }), null, 'the same file again');
  assert.equal(d(t, { path: 'kontrakt.pdf', markdown: text }), null, 'also as a PDF is meant'); assert.equal(d(t, { path: 'brev.docx', markdown: '# Brev\n\nHej Anna.\n\nTack för senast.\n\nBo' }), null); }
console.log('edit twice unit passed');
// 2.209: an English chat gets an English name (seen: "Lån i Excel"), a Swedish one a Swedish name; others as the model finds
{ const { english: e, swedish: s } = require('../app/core/lib/offertext'), loan = 'Make an Excel sheet for a loan of 285 000 kr over 5 years with the same payment every month.';
  assert.ok(e(loan) && !s(loan)); assert.ok(s('Gör ett Excelark för ett lån') && !e('Gör ett Excelark för ett lån')); assert.ok(!e('Erstelle eine Tabelle') && !e('hi')); }
