// Makes real songs with lib/music.js and the real programs and models, by hand (no Core, no chat model), and says how long each took
// and how much of the graphics card it used (Linux). Only one engine may be on a graphics card at a time.
//   node test-setup/real_songs.js <folder> ace|minimax [english swedish piano synth short]
// <folder> plays Oakbloom's folder: music/models and music/engine/<build> hold the files Setup would download. Songs go to <folder>/songs.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { makeMusic, label } = require('../app/core/lib/music');
const SONGS = {
  short: { style: 'Bright acoustic pop, warm female voice, guitar and soft drums, 100 bpm', language: 'en', seconds: 20, lyrics: '[Chorus]\nStay a little longer, let the evening wait\nSummer by the lake now, never leaving late' },
  english: { style: 'Warm acoustic indie pop, female voice, fingerpicked guitar, soft drums, hopeful, 100 bpm', language: 'en', lyrics: `[Verse]
Morning on the water, not a cloud in sight
Coffee on the old pier, everything is light
You were humming something I had never heard
I have learned the tune now, every single word
[Chorus]
Stay a little longer, let the evening wait
Summer by the lake now, never leaving late
Stay a little longer, sing it one more time
All the days are golden when your hand is in mine
[Verse]
Rowing past the islands, laughing at the rain
Shoes along the shoreline, sand on every pane
If the world is turning, let it turn for two
Every road I wander leads me back to you
[Chorus]
Stay a little longer, let the evening wait
Summer by the lake now, never leaving late` },
  swedish: { style: 'Swedish folk pop, male voice, acoustic guitar, accordion, cosy and warm, 95 bpm', language: 'sv', lyrics: `[Verse]
Snön har lagt sig över taken, staden är så tyst
Ljusen brinner i vårt fönster, hela natten lyst
Du har kokat starkt med kaffe, jag har bakat bröd
Kylan får stå kvar där ute, elden glöder röd
[Chorus]
Kom och sätt dig här bredvid mig, vintern är så lång
Vi har värme, vi har tid nu, vi har denna sång
Kom och sätt dig här bredvid mig, låt det bli så här
Allt jag någonsin har önskat finns ju redan här` },
  piano: { style: 'Calm solo piano with soft strings, slow, peaceful, 70 bpm, instrumental, no vocals', seconds: 60 },
  synth: { style: 'Energetic synthwave, driving bass, punchy drums, bright arpeggios, 118 bpm, instrumental, no vocals', seconds: 60 },
};
const [root, id, ...names] = process.argv.slice(2);
// The most graphics memory the children of this program held, from the kernel's own count of each open card.
let top = 0;
const look = () => {
  let sum = 0;
  for (const pid of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try {
      if (!new RegExp(`^PPid:\\s*${process.pid}$`, 'm').test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))) continue;
      const seen = new Map();
      for (const f of fs.readdirSync(`/proc/${pid}/fdinfo`)) {
        const t = fs.readFileSync(`/proc/${pid}/fdinfo/${f}`, 'utf8'), n = /^drm-total-vram\d*:\s*(\d+) (KiB|MiB)/m.exec(t), who = /^drm-client-id:\s*(\d+)/m.exec(t);
        if (n && who) seen.set(who[1], +n[1] / (n[2] === 'KiB' ? 1024 : 1));
      }
      for (const n of seen.values()) sum += n;
    } catch { /* it ended */ }
  }
  top = Math.max(top, sum);
};
(async () => {
  const m = makeMusic({ root: path.resolve(root), log: t => console.log(t) }), out = path.join(root, 'songs'); fs.mkdirSync(out, { recursive: true });
  m.use(id);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { m.stop(); process.exit(1); });
  const timer = process.platform === 'linux' ? setInterval(look, 500) : null;
  for (const name of names.length ? names : ['english', 'swedish', 'piano', 'synth']) {
    top = 0;
    const steps = [], t0 = Date.now();
    try {
      const r = await m.make(SONGS[name], null, p => { if (!steps.length || steps.at(-1)[0] !== p.text) steps.push([p.text, Math.round((Date.now() - t0) / 1000)]); });
      const file = path.join(out, `${id}-${name}.${r.sound.toString('latin1', 0, 4) === 'RIFF' ? 'wav' : 'mp3'}`);
      fs.writeFileSync(file, label(r.sound, name, `Made with AI in Oakbloom (${r.model.name})`));
      console.log(`RESULT ${id} ${name}: ${r.seconds} s of music in ${r.took.toFixed(1)} s, at most ${Math.round(top)} MiB of the graphics card; ${steps.map(([t, s]) => `${t} at ${s} s`).join(', ')}`);
    } catch (e) { console.log(`RESULT ${id} ${name}: FAILED ${e.message}`); }
  }
  clearInterval(timer);
})();
