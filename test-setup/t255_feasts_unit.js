// 2.223: days that fall on another date every year are worked out by Oakbloom.   node test-setup/t255_feasts_unit.js
'use strict';
const assert = require('assert'), { note, easter } = require('../app/core/lib/feasts');
const at = new Date(2027, 0, 1, 15), has = (t, ...w) => w.forEach(x => assert(note(t, at).includes(x), `${t} -> ${note(t, at)}`)), none = t => assert.strictEqual(note(t, at), '', t);
for (const [y, d] of [[2024, '03-31'], [2025, '04-20'], [2026, '04-05'], [2027, '03-28'], [2028, '04-16'], [2038, '04-25'], [2285, '03-22']]) assert.strictEqual(easter(y).toISOString().slice(0, 10), `${y}-${d}`);
has('make a page with a countdown to midsummer eve 2027', 'Midsummer Eve (Sweden and Finland): Friday 25 June 2027');
has('När är midsommarafton 2026 och midsommardagen 2026?', 'Friday 19 June 2026', 'Saturday 20 June 2026'); has('midsommarafton 2030', '21 June 2030');
has('When is Easter?', 'Easter Sunday (Western churches): Sunday 28 March 2027'); has('vad gör vi i påsk?', '28 March 2027'); has('öppet på påskafton', 'Easter Eve: Saturday 27 March 2027');
assert(!/Easter Sunday/.test(note('öppet på påskafton', at))); assert(!/Easter Sunday/.test(note('annandag påsk', at)));
has('kristi himmelsfärdsdag', 'Thursday 6 May 2027'); has('pingsten', '16 May 2027'); has('mors dag', 'Sunday 30 May 2027'); has('fars dag', 'Sunday 14 November 2027'); has('alla helgons dag', 'Saturday 6 November 2027');
has('första advent 2027', 'Sunday 28 November 2027'); has('första advent 2028', 'Sunday 3 December 2028'); has('första advent 2022', '27 November 2022');
has('Thanksgiving sale and black friday 2027', 'Thursday 25 November 2027', 'Friday 26 November 2027');
assert(note('when is easter', new Date(2027, 2, 28, 23)).includes('28 March 2027'), 'on the day itself'); assert(note('when is easter', new Date(2027, 2, 29, 1)).includes('16 April 2028'), 'the day after: next year');
for (const t of ['', 'påskägg och påskliljor', 'pingstvännerna', 'the midsummer night dream', 'orthodox easter', 'a trip to Easter Island', 'mother day', 'ett påskrivet papper', 'pingstlilja']) none(t);
assert.strictEqual(note('easter', 'not a date'), '');
console.log('T255 FEASTS PASSED');
