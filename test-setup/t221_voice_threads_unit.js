// 2.209: on Windows the voice gets the fast cores, at most 8, and the chat engine the fast ones where there are slow ones beside them.
'use strict';
const assert = require('assert'), { voiceThreads: v, chatThreads: c, threadArgs } = require('../app/core/lib/engine.js');
for (const [cores, logical, n] of [[24, 24, 8], [24, 32, 8], [14, 20, 6], [16, 22, 6], [12, 16, 4], [16, 32, 8], [4, 8, 4], [6, 6, 6], [2, 4, 2], [1, 1, 1], [0, 0, 0]]) assert.equal(v({ cores, logical }, 'win32'), n, `${cores} cores, ${logical} at once`);
assert.equal(v({ cores: 24, logical: 24 }, 'linux'), 0); assert.equal(v(null, 'win32'), 0); assert.equal(v({ cpu: 'x' }, 'win32'), 0);
// Windows' own count wins: 6 fast + 8 slow that do one thing each look like 14 equal ones
assert.equal(v({ cores: 14, logical: 14, fast: 6 }, 'win32'), 6); assert.equal(v({ cores: 16, logical: 32, fast: 16 }, 'win32'), 8);
for (const [cores, logical, fast, n] of [[24, 24, 8, 8], [24, 32, 8, 8], [24, 32, 0, 8], [14, 14, 6, 6], [16, 32, 16, 0], [16, 32, 0, 0], [24, 24, 0, 0], [10, 12, 2, 0], [8, 16, 8, 0], [0, 0, 0, 0]]) assert.equal(c({ cores, logical, fast }, 'win32'), n, `chat: ${cores}, ${logical}, ${fast}`);
assert.equal(c({ cores: 24, logical: 32, fast: 8 }, 'linux'), 0); assert.equal(c(null, 'win32'), 0);
(async () => {
  if (process.platform === 'win32') { const h = await require('../app/core/lib/setup.js').hardware(); console.log(`this computer: ${h.cores} cores, ${h.logical} at once, ${h.fast} fast`); assert(h.fast > 0 && h.fast <= h.cores && h.cores <= h.logical); }
  const a = await threadArgs(); assert(process.platform === 'win32' ? a[0] === '--threads' && +a[1] >= 1 && +a[1] <= 8 : a.length === 0, JSON.stringify(a));
  console.log(`T221 VOICE THREADS PASSED (${a.join(' ') || 'left to the engine here'})`);
})().catch(e => { console.error(e); process.exit(1); });
