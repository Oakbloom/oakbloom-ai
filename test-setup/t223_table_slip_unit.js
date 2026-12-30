// 2.210: a digit copied wrong into a table of the answer is mended from the chat's own numbers, and nothing else is touched.  node test-setup/t223_table_slip_unit.js
'use strict';
const assert = require('node:assert'), { mendTables } = require('../app/core/lib/tableslip');
const tool = 'North 6120.25, South 5637.5, East 5093.75. B5 = 16851.5';
const t = (south = '5,637.50', total = '16,851.50', more = '') => `Here it is.\n\n| Region | Sales |\n|---|---:|\n| North | 6,120.25 kr |\n| South | ${south} kr |\n| East | 5,093.75 kr |\n| **Total** | **${total} kr** |\n\nSouth sold for ${south} kr.${more}`;
let r = mendTables(t('6,637.50'), [tool]); assert.equal(r.text, t()); assert.deepEqual(r.mended, [{ was: '6,637.50', now: '5,637.50' }]);
r = mendTables(t('5,637.50', '16,951.50'), [tool]); assert.equal(r.text, t());
const same = (text, texts, why) => { const x = mendTables(text, texts); assert.equal(x.text, text, why); assert.equal(x.mended.length, 0); };
same(t(), [tool], 'it adds up'); same(t('6,637.50'), ['North 6120.25, East 5093.75'], 'the right number is nowhere'); same(t('6,637.50'), [tool + ' 6637.5'], 'the strange number is known');
same(t('6,637.50', '16,951.50'), [tool], 'two strange numbers'); same(t('9,999.99'), [tool], 'another number altogether');
same('| A | B |\n|---|---|\n| x | 1.5 % |\n| y | 2.5 % |\n| Total | 5 % |', ['4'], 'percent'); same('| A | B |\n|---|---|\n| x | 10 |\n| y | – |\n| Total | 11 |', ['10'], 'a hole'); same('No table 5', ['5']);
// Swedish numbers, and a row with its total at the end
const sv = b => `| Avdelning | Q1 | Q2 | Summa |\n|---|---|---|---|\n| Väst | 12 400,50 | ${b} | 24 501,00 |\n| Öst | 1 000 | 2 000 | 3 000 |`;
r = mendTables(sv('12 700,50'), ['12400.5 12100.5 24501 1000 2000 3000']); assert.equal(r.text, sv('12 100,50'));
// The mended number inside a longer one stays
r = mendTables(t('6,637.50', undefined, ' See 16,637.50 and 6,637.501.'), [tool]); assert(r.text.endsWith('See 16,637.50 and 6,637.501.'));
console.log('t223 table slip: all passed');
