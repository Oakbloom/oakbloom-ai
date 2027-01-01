// Makes the long test videos with the real video model: node film.js APP_FOLDER MODELS_FOLDER ENGINE_FOLDER OUT [story,story]
// APP_FOLDER is any version's `app` (to compare two versions). One video at a time; touch OUT/stop to end after the one being made.
// Next to each video lie the one with the sound as the model made it (-raw.avi) and a log with the time it took.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const [app, models, engine, out, only] = process.argv.slice(2).map((x, i) => (i < 4 ? path.resolve(x) : x));
const stories = JSON.parse(fs.readFileSync(path.join(__dirname, 'stories.json'), 'utf8'));
const root = path.join(out, 'root'), lib = path.join(app, 'core', 'lib');
const P = require(path.join(lib, 'pictures.js'));
const make = P.makePictures || P;
fs.mkdirSync(path.join(root, 'pictures', 'engine'), { recursive: true });
const own = path.join(root, 'pictures', 'engine', path.basename(engine));
if (!fs.existsSync(own)) fs.cpSync(engine, own, { recursive: true });
fs.writeFileSync(path.join(root, 'pictures', 'state.json'), JSON.stringify({ video: 'ltx' }));
let raw = '', kept = 0;
// The first picture of each scene is kept as story-scene1.png and so on.
{ const was = fs.rmSync; fs.rmSync = (f, o) => { if (/\.png$/.test(f) && raw && /[0-9a-f-]{36}\.png$/.test(f) && fs.existsSync(f) && kept < 6) fs.copyFileSync(f, raw.replace(/-raw\.avi$/, `-scene${++kept}.png`)); return was(f, o); }; }
try { const l = require(path.join(lib, 'cliplevel.js')), was = l.levelFile; l.levelFile = (f, cuts) => { fs.copyFileSync(f, raw); return was(f, cuts); }; } catch { /* an older version */ }
(async () => {
  for (const name of only ? only.split(',') : Object.keys(stories)) {
    if (fs.existsSync(path.join(out, 'stop'))) break;
    const to = path.join(out, `${name}.avi`);
    if (fs.existsSync(to)) continue;
    raw = path.join(out, `${name}-raw.avi`); kept = 0;
    const s = stories[name], lines = [], log = t => { lines.push(t); console.log(t); };
    const t = make({ root, log, models: () => models }).tools();
    const r = await t.execute('make_video', { prompt: s.prompt, scenes: s.scenes, seconds: s.seconds, shape: s.shape }, undefined, p => console.log(`${name}: ${p.text}`));
    if (r.ok) { fs.renameSync(r.video, to); log(`${name}: ${r.summary}`); } else log(`${name} FAILED: ${r.text}`);
    fs.writeFileSync(path.join(out, `${name}.log`), lines.join('\n') + '\n');
  }
  console.log('ALL DONE');
})();
