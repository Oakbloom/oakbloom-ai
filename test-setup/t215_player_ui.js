// 2.209: the player for songs and voices in Oakbloom's window on Linux: play, pause, move, time.   node t215_player_ui.js (SHOTS=folder)
'use strict';
const { chromium } = require('playwright'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const ui = f => fs.readFileSync(path.join(__dirname, '../app/core/ui', f), 'utf8'), js = ui('app.js'), part = js.slice(js.indexOf('const playTime = s =>'), js.indexOf('function previewCard('));
// three seconds of a tone
const n = 8000 * 3, wav = Buffer.alloc(44 + n * 2); wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i / 4) * 2000), 44 + i * 2);
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  for (const scheme of ['light', 'dark']) {
    const pg = await (await b.newContext({ viewport: { width: 640, height: 200 }, colorScheme: scheme, deviceScaleFactor: 2 })).newPage(), errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.setContent(`<style>${ui('style.css')}</style><div class="picture sound" id="c" style="margin:30px"></div>`);
    await pg.evaluate(([code, src]) => { const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x) e.textContent = x; return e; };
      const make = new Function('el', 'flashHint', `${code}; return ownPlayer;`)(el, () => {}); const a = el('audio'); a.controls = true; a.preload = 'metadata'; a.src = src; document.querySelector('#c').append(make(a)); }, [part, `data:audio/wav;base64,${wav.toString('base64')}`]);
    const time = () => pg.innerText('.player-time'); await pg.waitForFunction(() => /0:03$/.test(document.querySelector('.player-time').textContent)); assert.equal(await time(), '0:00 / 0:03');
    await pg.getByRole('button', { name: 'Play' }).click(); await pg.waitForFunction(() => /^0:01/.test(document.querySelector('.player-time').textContent), null, { timeout: 5000 });
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `player-${scheme}.png`) });
    await pg.getByRole('button', { name: 'Pause' }).click(); await pg.getByRole('button', { name: 'Play' }).waitFor();
    await pg.getByRole('slider').press('End'); await pg.waitForFunction(() => document.querySelector('audio').currentTime > 2.9);
    await pg.getByRole('slider').press('Home'); await pg.waitForFunction(() => document.querySelector('audio').currentTime < 0.1); assert.deepEqual(errs, []);
  }
  await b.close(); console.log('t215 player passed');
})().catch(e => { console.error(e); process.exit(1); });
