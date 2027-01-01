// One scene from its first picture, made in several ways, to see which fits the card and how fast each is:
//   node ways.js APP_FOLDER MODELS_FOLDER ENGINE_FOLDER OUT STORY SCENE PICTURE.png [way,way]
'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const [app, models, engine, out, story, scene, picture, only] = process.argv.slice(2);
const L = require(path.resolve(app, 'core/lib/longclip.js')), P = require(path.resolve(app, 'core/lib/pictures.js')), S = JSON.parse(fs.readFileSync(path.join(__dirname, 'stories.json'), 'utf8'));
const file = k => path.join(models, P.FILES[k].name), SIGMAS = '1.0,0.99375,0.9875,0.98125,0.975,0.909375,0.725,0.421875,0.0';
const text = `A realistic live-action film. ${S[story].scenes[scene - 1]} `;
const WAYS = {
  p105: { limit: '7.3', first: 105 }, p97: { limit: '7.3', first: 97 },
  roomy: { limit: '8.3', first: 97 }, atonce: { limit: '7.3', first: 97, end: 'The movement and the sounds begin at once, and the sounds are loud and clear.' },                               // fewer pictures
  more: { limit: '8.6' },                                                                            // more of the card
  blind: { limit: '7.3', edit: s => s.replace(/mask_input = true/g, 'mask_input = false') },         // the model is not told which pictures are given
  flash: { limit: '7.3', edit: s => s.replace(/(load_dit\([^\n]*)\)\n/, '$1, attn_type = "flash")\n') },
};
fs.mkdirSync(out, { recursive: true });
for (const w of only ? only.split(',') : Object.keys(WAYS)) {
  const { limit, first = 121, end = 'The sounds are loud and clear.', edit = s => s } = WAYS[w], name = path.join(path.resolve(out), `${story}${scene}-${w}`);
  const plan = L.planFor(text + end, first / 24, first);
  fs.writeFileSync(`${name}.dgl`, edit(L.script({ files: { text: file('ltxtext'), model: file('ltx'), vae: file('ltxvae'), audio: file('ltxaudio') }, plan, stills: [path.resolve(picture)], width: 768, height: 512, sigmas: SIGMAS, seed: 7, out: `${name}.avi`, device: '' })));
  const t = Date.now(), r = spawnSync(path.resolve(engine, 'sd-cli'), ['-M', 'dgl', '--script', `${name}.dgl`, '-v', '--max-vram', limit], { cwd: path.resolve(engine), encoding: 'utf8', maxBuffer: 1e9 });
  const log = (r.stdout || '') + (r.stderr || ''); fs.writeFileSync(`${name}.log`, log);
  const steps = [...log.matchAll(/8\/8 - ([\d.]+)(s\/it|it\/s)/g)].map(m => m[0]);
  console.log(w, r.status === 0 ? 'made' : `FAILED: ${log.split(/[\r\n]+/).filter(l => /error|failed/i.test(l)).pop()}`, Math.round((Date.now() - t) / 1000), 's', steps.join(' '));
}
