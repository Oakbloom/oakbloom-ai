// 2.223: a file with another number of slides than the user asked for is made again, and a movable day's date goes with the message.
//   node test-setup/t256_slides_asked_unit.js
'use strict';
const assert = require('assert'), { slidesAsked: a } = require('../app/core/lib/pptx'), { toModelMessages } = require('../app/core/lib/agent');
for (const [n, t] of [[5, 'Make a PowerPoint with 5 slides about how to look after a bicycle.'], [4, 'Gör en PowerPoint med 4 bilder om hur man sköter en cykel.'], [10, 'a ten-slide presentation on bees'], [5, 'ett bildspel med fem sidor'], [1, 'presentation with 1 slide'],
  [0, 'make 2 more slides'], [0, 'a presentation with 5-7 slides'], [0, 'a presentation, 5 to 7 slides'], [0, 'about 5 slides in a presentation'], [0, 'en presentation med 3 bilder på hundar'], [0, 'a title slide plus 5 slides'], [0, 'PowerPoint, 4 slides or 5'],
  [0, 'Write 5 pages about bees'], [0, 'a 10 minute presentation'], [0, 'change slide 3 in the presentation'], [0, 'at most 8 slides'], [0, 'Gör en presentation om bin'], [0, '']]) assert.strictEqual(a(t), n, t);
const send = (content, at = '2027-01-01 14:50:00') => JSON.stringify(toModelMessages([{ role: 'user', content, at }], null, { stamp: true }));
assert(/Friday 25 June 2027.*\[sent /.test(send('make a page with a countdown to midsummer eve 2027')), send('make a page with a countdown to midsummer eve 2027')); assert(!/worked out/.test(send('make a page with a countdown')));
assert(/\[5 slides in all/.test(send('a presentation with 5 slides'))); assert(/not pictures: 4 slides in all, the title slide counted\]/.test(send('Gör en PowerPoint med 4 bilder om hur man sköter en cykel.'))); assert(!/slides in all/.test(send('Gör en PowerPoint om bin')));
const { noteTwice } = require('../app/core/lib/agent'), u = { role: 'user', content: 'x' }, n = { role: 'tool', content: 'Created a.pptx.\nNote: the user asked for 4 slides and this file has 5. Make it again under the same name with 4 slides in all, the title slide counted.' };
assert(noteTwice([u])); assert(noteTwice([n, n, u, n])); assert(!noteTwice([u, n, n]), 'twice, then no more');
console.log('T256 SLIDES ASKED PASSED');
