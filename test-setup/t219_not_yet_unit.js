// 2.209: a video or a song without its model: where the download is, how large, whether this computer can run it.
'use strict';
const assert = require('assert'), { line, lacks } = require('../app/core/lib/notyet.js'), { makePictures } = require('../app/core/lib/pictures.js');
const GiB = 1024 ** 3, small = { ram: 32 * GiB, gpu: { vram: 8 * GiB } }, big = { ram: 64 * GiB, gpu: { vram: 12 * GiB } };
const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 't219-')), video = makePictures({ root: dir, platform: 'linux', log: () => {} }).status().models.filter(m => m.video);
assert.equal(video.length, 2);
let t = line('real videos', video, small); assert(/LTX-2\.5, 30 GB/.test(t) && /Wan 2\.2/.test(t) && /Setup → Pictures, video & music/.test(t) && /too much for this computer, which has .*8 GB/.test(t) && !/this computer has that/.test(t), t); console.log(t);
t = line('real videos', video, big); assert(/this computer has that/.test(t) && !/too much/.test(t), t);
t = line('real videos', video, null); assert(!/this computer/.test(t), t);
assert.equal(line('real videos', video.map((m, i) => ({ ...m, installed: !i })), big), ''); assert.equal(line('songs', [], big), '');
assert(/no separate graphics card/.test(lacks(video[0], { ram: 64 * GiB, gpu: null }))); assert(!/needs/.test(line('songs and music', [{ name: 'ACE', bytes: 6.7e9 }], small)));
console.log('T219 NOT YET PASSED');
