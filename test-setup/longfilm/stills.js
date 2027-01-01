// Only the first pictures of a story's scenes (about 90 s), to see who is in them: node stills.js APP_FOLDER MODELS_FOLDER ENGINE_FOLDER OUT STORY
// It takes the app's own way and stops it when the video engine would start.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const [app, models, engine, out, story] = process.argv.slice(2).map((x, i) => (i < 4 ? path.resolve(x) : x));
const P = require(path.join(app, 'core/lib/pictures.js')), L = require(path.join(app, 'core/lib/longclip.js')), s = JSON.parse(fs.readFileSync(path.join(__dirname, 'stories.json'), 'utf8'))[story];
const root = path.join(out, 'root'), own = path.join(root, 'pictures', 'engine', path.basename(engine)), stop = new AbortController();
fs.mkdirSync(own, { recursive: true }); fs.cpSync(engine, own, { recursive: true }); fs.writeFileSync(path.join(root, 'pictures', 'state.json'), '{"video":"ltx"}');
L.script = ({ stills }) => { stills.forEach((f, i) => f && fs.copyFileSync(f, path.join(out, `${story}-scene${i + 1}.png`))); stop.abort(); return ''; };
P.makePictures({ root, log: console.log, models: () => models }).tools().execute('make_video', { prompt: s.prompt, scenes: s.scenes, seconds: s.seconds }, stop.signal, p => console.log(p.text)).then(r => console.log('DONE', r.summary));
