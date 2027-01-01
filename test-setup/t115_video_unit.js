// 2.115: making a video with a fake engine: the arguments, the progress, a crash, stopping, the files.  node t115_video_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const P = require('../app/core/lib/pictures'), { makeImages } = require('../app/core/lib/images'), agent = require('../app/core/lib/agent');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oakvid-')), cfg = path.join(root, 'fake.json'); process.env.FAKE_SD = cfg;
const set = o => { fs.writeFileSync(cfg, JSON.stringify(o)); fs.rmSync(cfg + '.calls', { force: true }); };
const calls = () => fs.readFileSync(cfg + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x)).filter(a => !a.includes('--list-devices'));
const files = Object.fromEntries(Object.entries(P.FILES).map(([k, f]) => [k, { ...f, bytes: 4 }]));
const put = id => { for (const k of P.MODELS[id].files) { const f = path.join(root, 'pictures/models', files[k].name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'test'); } };
(async () => {
  let freed = 0;
  const p = P.makePictures({ root, files, run: [process.execPath, path.join(__dirname, 'fake_sd.js')], freeChatModel: async () => { freed++; return true; } });
  set({});
  assert.strictEqual(p.tools(), null, 'no tools, so no tokens, before the model is there');
  put('zimage'); assert.deepStrictEqual(p.tools().definitions().map(d => d.function.name), ['make_picture'], 'pictures alone do not bring the video tool');
  put('ltx'); assert.deepStrictEqual(p.tools().definitions().map(d => d.function.name), ['make_picture', 'make_video']);
  p.remove('zimage'); const t = p.tools(); assert.deepStrictEqual(t.definitions().map(d => d.function.name), ['make_video'], 'video without pictures');
  assert(!t.has('make_picture')); assert(p.installed('ltx'), 'removing pictures leaves the video model');
  await assert.rejects(p.tune(), /Download a picture model first/);

  // the normal size, and a prompt with every awkward sign
  const prompt = 'A "quoted" boat & $(rm) %PATH%', seen = [];
  let r = await t.execute('make_video', { prompt }, undefined, x => seen.push(x));
  assert(r.ok, r.text); assert.strictEqual(r.summary.split(',')[0], '768 × 512'); assert.strictEqual(freed, 1, 'the chat model goes first');
  let a = calls()[0]; const val = k => a[a.indexOf(k) + 1];
  assert.strictEqual(a.at(-1), prompt); assert.deepStrictEqual([val('-W'), val('-H'), val('--video-frames')], ['768', '512', '121']);
  assert(!a.includes('--attn-type') && !a.includes('--hires') && !a.includes('--backend'));
  assert(seen.some(x => x.text === 'Making the video, step 2 of 8' && x.done === 1) && /Finishing/.test(seen.at(-1).text), JSON.stringify(seen));
  assert.strictEqual(seen.filter(x => x.done === 4 && x.total === 8).length, 1, 'the tiles at the end are not taken for steps');
  // each step shows when it is done, not when the next one is (the engine writes ESC[K after the bar, and no line end)
  set({ delay: 250 }); const at = {}; let t1 = 0; await p.film({ prompt: 'x' }, undefined, x => { if (x.done === 0) t1 = Date.now(); if (x.done === 1) at.one = at.one || Date.now() - t1; }); assert(at.one < 450, 'step 1 shown after ' + at.one + ' ms');

  // sharper and upright: two stages, half the size first
  set({}); seen.length = 0; r = await t.execute('make_video', { prompt, shape: 'portrait', sharp: true }, undefined, x => seen.push(x)); assert(r.ok, r.text);
  a = calls()[0]; assert.deepStrictEqual([val('-W'), val('-H'), val('--attn-type'), val('--hires-steps')], ['352', '640', 'flash', '3']); assert.match(r.summary, /^704 × 1280/);
  const order = seen.filter(x => x.total).map(x => x.done); assert.deepStrictEqual(order, [...order].sort((x, y) => x - y), 'the bar never goes back: ' + order); assert(seen.some(x => x.text === 'Making the video, step 10 of 11'));

  // Wan next to it: LTX stays in use until the other is chosen; the tool is worded for the one in use
  const words = () => JSON.stringify(p.tools().definitions()); const inUse = () => p.status().models.filter(m => m.inUse).map(m => m.id).join();
  assert.throws(() => p.use('wan'), /Download that video model first/); put('wan'); assert.strictEqual(inUse(), 'ltx'); assert.match(words(), /with sound.*4 minutes/);
  p.use('wan'); assert.strictEqual(inUse(), 'wan'); assert.match(words(), /without sound.*9 minutes/); assert(!/heard|Spoken/.test(words()), words());
  set({}); seen.length = 0; r = await p.tools().execute('make_video', { prompt: prompt + ' <lora:../evil:1>', shape: 'portrait' }, undefined, x => seen.push(x)); assert(r.ok && /without sound/.test(r.text), r.text);
  a = calls()[0]; assert.deepStrictEqual([val('-W'), val('-H'), val('--video-frames'), val('--fps'), val('--attn-type')], ['384', '512', '81', '16', 'flash']);
  assert.strictEqual(a.at(-1), prompt + ' <lora:wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise:1><lora:|high_noise|wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise:1>', 'no other add-on gets in through the chat');
  assert(seen.some(x => x.text === 'Making the video, step 4 of 4' && x.done === 3)); assert.deepStrictEqual(seen.filter(x => x.total).map(x => x.done), [0, 1, 2, 2, 3, 4], 'two rounds of two steps');
  p.remove('wan'); assert.strictEqual(inUse(), 'ltx', 'removed: the other one takes over');

  // a crash is tried again once; no graphics card; stop; one at a time
  set({ fail: 1, lost: true }); assert((await t.execute('make_video', { prompt })).ok);
  set({ fail: 2, lost: true }); assert.match((await t.execute('make_video', { prompt })).text, /reset the card twice/);
  set({ noGpu: true }); assert.match((await t.execute('make_video', { prompt })).text, /need a graphics card/);
  assert(!(await t.execute('make_video', {})).ok);
  set({ delay: 400 }); const c = new AbortController(), t0 = Date.now(); setTimeout(() => c.abort(), 700);
  const running = t.execute('make_video', { prompt }, c.signal); await new Promise(z => setTimeout(z, 100));
  assert.match((await t.execute('make_video', { prompt })).summary, /Another picture or video/);
  assert.strictEqual((await running).summary, 'stopped'); assert(Date.now() - t0 < 2500 && !p.isBusy());

  // 2.119: a longer clip is made in parts by a script; the bar runs over all parts, and each part gets its scene
  const L = require('../app/core/lib/longclip'); 
  // 2.223: every scene begins with a cut, one shot carries on, and the time is shared out between the scenes
  { const of = (n, sec) => L.planFor(Array.from({ length: n }, (_, i) => `s${i}`).join('\n'), sec), shape = pl => pl.parts.map(x => `${x.scene}${x.fresh ? '!' : ''}`).join(' '), secs = pl => Math.round(pl.pictures / 24);
    assert.deepStrictEqual([shape(of(1, 15)), shape(of(1, 30)), secs(of(1, 15)), secs(of(1, 30))], ['0! 0 0 0 0', '0! 0 0 0 0 0 0 0 0 0', 16, 29]);
    assert.strictEqual(shape(of(6, 30)), '0! 1! 2! 3! 4! 5!'); assert.strictEqual(shape(of(3, 15)), '0! 1! 2!'); assert.strictEqual(shape(of(4, 30)), '0! 0 1! 1 2! 2 3! 3');
    for (const sec of [15, 30]) for (let n = 1; n <= 9; n++) { const pl = of(n, sec); assert(Math.abs(pl.pictures / 24 - sec) < 1.6, `${n} scenes in ${sec} s: ${pl.pictures / 24}`); assert.strictEqual(pl.cuts.length, pl.texts.length - 1); assert(pl.texts[0] === 's0' && (n === 1 || pl.texts.at(-1) === `s${n - 1}`), 'the first and the last scene stay'); }
    assert.strictEqual(of(6, 30).cuts[0], 121 / 24); }
  set({}); seen.length = 0; r = await t.execute('make_video', { prompt: 'A boat story.', scenes: ['A "red" boat.', 'It \\ stops\n<lora:bad:1>.', '', 'Night falls.'], seconds: 15, sharp: true, shape: 'portrait' }, undefined, x => seen.push(x)); assert(r.ok, r.text);
  a = calls()[0]; assert.deepStrictEqual(a.slice(0, 3), ['-M', 'dgl', '--script']); assert.strictEqual(val('--max-vram'), '7.3'); assert.match(r.summary, /^512 × 768/, 'longer clips have the normal size'); assert.match(r.text, /15 seconds, with sound/);
  const sc = fs.readFileSync(cfg + '.script', 'utf8'); assert(sc.includes('encode_prompt(text, "A realistic live-action film. A \\"red\\" boat.') && sc.includes(' It \\\\ stops .'), 'awkward signs are safe in the script');
  assert(!sc.includes('A boat story') && !/tensor::lerp/.test(sc), 'three scenes of one part each: cuts, no joins');
  assert.strictEqual((L.script({ files: { text: 'a', model: 'b', vae: 'c', audio: 'd' }, plan: L.planFor('one shot', 15), width: 768, height: 512, sigmas: '1.0,0.0', seed: 1, out: 'x.avi' }).match(/tensor::lerp/g) || []).length, 4, 'one fade for each join'); assert(!/lerp|ramp/.test(L.script({ files: { text: 'a', model: 'b', vae: 'c', audio: 'd' }, plan: L.planFor('x', 5), width: 768, height: 512, sigmas: '1.0,0.0', seed: 1, out: 'x.avi' })));
  set({}); r = await t.execute('make_video', { prompt: 'Short.', scenes: ['no'], seconds: 5 }); assert.strictEqual(calls()[0].at(-1), 'Short.', 'scenes are for longer clips');
  assert(/audio_format = "pcm16"/.test(sc), 'the window reads only 16-bit sound');
  assert.deepStrictEqual([...sc.matchAll(/predictor\(model, (scene\d)/g)].map(x => x[1]), ['scene0', 'scene1', 'scene2']); assert(!sc.includes('lora'));
  { const d = seen.filter(x => x.total).map(x => x.done); assert.strictEqual(seen.find(x => x.total).total, 24); assert.deepStrictEqual(d, [...d].sort((x, y) => x - y), 'the bar never goes back'); assert(seen.some(x => x.text === 'Making the video, step 24 of 24')); }
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'pictures/tmp')).filter(f => /dgl$/.test(f)), [], 'the script is gone'); { const f = path.join(root, 'pictures/state.json'), st = JSON.parse(fs.readFileSync(f, 'utf8')); assert('ltx-15' in st.seconds); st.seconds['ltx-15'] = 900; fs.writeFileSync(f, JSON.stringify(st)); assert.deepStrictEqual(p.status().models.find(x => x.id === 'ltx').longSeconds, [[15, 900]]); }
  // 2.223: with FLUX.2 klein the first picture of each scene is drawn first, from the scenes that describe the same person
  assert.deepStrictEqual(L.looksFrom(['A man with a red beard bakes.', 'A cat sleeps.', 'The cat meets a man with a red beard.', 'A man with a red beard sings.', 'A cat sleeps on a man with a red beard.']), [[], [], [0], [0], [0]]);
  assert.deepStrictEqual(L.looksFrom(['A small yellow robot rolls.', 'A tiny grey kitten cries.', 'A small yellow robot holds a tiny grey kitten.']), [[], [], [0, 1]]);
  { const c = L.castIn(['The fox leaves the forest.', 'She sniffs a bin.', 'An old woman waves.', 'Mira hugs the small fox.', 'Rain falls.'], 'the small fox: red, amber eyes; Mira: a girl with a braid.');
    assert.deepStrictEqual(c.people, [[0], [0], [], [1, 0], []]); assert.strictEqual(c.texts[0], 'The fox (red, amber eyes) leaves the forest.'); assert.match(c.texts[1], /bin\. In the picture: small fox \(red, amber eyes\)\.$/); assert.strictEqual(c.texts[3], 'Mira (a girl with a braid) hugs the small fox (red, amber eyes).'); assert.strictEqual(c.texts[4], 'Rain falls.');
    assert.deepStrictEqual(L.sourcesFor(c.texts, c.people), [[], [0], [], [0], []]); assert.deepStrictEqual(L.castIn(['The old woman sits. The young woman stands.'], 'old woman: grey; young woman: blonde').texts, ['The old woman (grey) sits. The young woman (blonde) stands.']);
    { const src = people => L.sourcesFor(people.map((_, i) => `w${i}`), people); assert.deepStrictEqual(src([[0], [0], [0], [0], [0, 1], [0, 1]])[5], [4], 'both from the one picture that has both'); assert.deepStrictEqual(src([[0], [0], [1], [0, 1], [0, 1]]).slice(3), [[0, 2], [0, 2]], 'each from where they are alone'); assert.deepStrictEqual(src([[0], [0, 1], [1]])[2], [1]); assert.deepStrictEqual(src([[0], [1, 0]])[1], [0]); }
    const mice = L.castIn(['The mouse stirs.', 'Grandmother mouse waves.', 'The mouse Pip runs to the grandmother mouse.', "The little mouse's nose twitches.", 'Pip sleeps behind her.', 'A rocket flies behind her.'], 'the little mouse Pip: grey, yellow apron; grandmother mouse: white, glasses');
    assert.deepStrictEqual(mice.people, [[0], [1], [0, 1], [0], [0], []]); assert.strictEqual(mice.texts[2], 'The mouse Pip (grey, yellow apron) runs to the grandmother mouse (white, glasses).'); assert.strictEqual(mice.texts[3], "The little mouse's nose twitches. In the picture: little mouse Pip (grey, yellow apron).");
    assert.strictEqual(L.castIn(['A small red fox with a white tail runs.'], 'the fox: small, red, white tail').texts[0], 'A small red fox with a white tail runs.', 'not said twice');
    assert.deepStrictEqual(L.castIn(['The girl cuts cardboard.', 'The rocket stands there.', "The girl walks to Grandma's cottage."], 'the girl: a braid; the red cardboard rocket: silver fins; Grandma Mouse: glasses').people, [[0], [1], [0]]);
    assert.deepStrictEqual(L.castIn(['Grandma smiles.'], 'Grandma Mouse: glasses; the mouse: grey').people, [[0]]);
    assert.deepStrictEqual(L.castIn(['A cat.'], undefined), { texts: ['A cat.'], people: [[]] });
    for (const [x, y] of [['A 3D-animation style mouse.', '3d animation'], ['A cartoon mouse', 'cartoon'], ['Painted style.', 'painted'], ['A man looks at a painting and a clay pot.', ''], ['An animated film', 'animated']]) assert.strictEqual(P.drawnStyle(x), y, x);
    for (const x of ['Make a cartoon, 30 seconds, about a mouse', 'Gör en tecknad historia på 30 sekunder']) assert(P.wantsVideo({ said: x }), x); assert(!P.wantsVideo({ said: 'Draw a cartoon cat.' })); }
  { put('klein'); const tk = p.tools(), sc3 = ['A small yellow robot rolls.', 'A tiny grey kitten cries.', 'A small yellow robot holds a tiny grey kitten.']; seen.length = 0;
    p.status(); set({}); r = await tk.execute('make_video', { prompt: 'A robot story.', scenes: sc3, seconds: 15 }, undefined, x => seen.push(x)); assert(r.ok, r.text);
    const all = calls().filter(c => c[0] !== '-M' && !c.includes('a red apple on a table')); assert.deepStrictEqual(all.map(c => c.filter(x => x === '-r').length), [0, 0, 2]); assert(all.every(c => c[c.indexOf('-W') + 1] === '768')); assert.match(all[2].at(-1), /A small yellow robot holds.*same faces/);
    const s2 = fs.readFileSync(cfg + '.script', 'utf8'); assert.strictEqual((s2.match(/image::load/g) || []).length, 3); assert(seen.some(x => x.text === 'Drawing the start of scene 3 of 3'));
    assert.deepStrictEqual(fs.readdirSync(path.join(root, 'pictures/tmp')).filter(f => /png$/.test(f)), [], 'the pictures are gone');
    r = await tk.execute('make_video', { prompt: 'x', scenes: ['A cartoon fox runs.', 'The cartoon fox sleeps.'], seconds: 15 }); assert(r.ok); assert(!/live-action/.test(fs.readFileSync(cfg + '.script', 'utf8')), 'a drawn film stays drawn');
    // not enough room on the card for starting from pictures: the second try starts from the texts
    fs.writeFileSync(cfg, JSON.stringify({ failDgl: 1 })); r = await tk.execute('make_video', { prompt: 'x', scenes: sc3, seconds: 15 }); assert(r.ok, r.text); assert(!/image::load/.test(fs.readFileSync(cfg + '.script', 'utf8')));
    r = await tk.execute('make_video', { prompt: 'A story in 3D-animation style.', who: 'the fox: small, red', scenes: ['The fox runs.', 'The fox sleeps.'], seconds: 15 }); assert(r.ok); assert.match(fs.readFileSync(cfg + '.script', 'utf8'), /"A 3d animation film\. The fox \(small, red\) sleeps\./);
    r = await tk.execute('make_video', { scenes: ['The fox runs.', 'The fox sleeps.'], seconds: 15 }); assert(r.ok, 'scenes without a prompt are enough');
    p.remove('klein'); }
  set({}); r = await t.execute('make_video', { prompt: 'x', seconds: 60 }); assert.match(r.text, /30 seconds/, 'the nearest length there is');
  // the clip in the chat's storage: AVI until a window has made the MP4, and gone with the chat
  const im = makeImages(root), tmp = path.join(root, 'pictures/tmp');
  set({}); r = await t.execute('make_video', { prompt }); for (const f of fs.readdirSync(tmp)) if (path.join(tmp, f) !== r.video) fs.rmSync(path.join(tmp, f));
  const clip = im.saveClip(r.video); assert.deepStrictEqual(fs.readdirSync(tmp), [], 'moved, not copied');
  assert.match(clip.id, /\.mp4$/); assert.strictEqual(im.read(clip.id).type, 'video/x-msvideo');
  assert.throws(() => im.putClip(clip.id, Buffer.alloc(200)), /not an MP4/);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200)]);
  assert(im.putClip(clip.id, mp4)); assert.strictEqual(im.read(clip.id).type, 'video/mp4'); assert(!im.putClip(clip.id, mp4), 'only once');
  assert(!im.putClip('../../x.mp4', mp4)); im.remove([clip]); assert.strictEqual(im.read(clip.id), null); assert.deepStrictEqual(fs.readdirSync(path.join(root, 'images')), []);
  // never sent to the chat model
  const rows = [{ role: 'user', content: 'x', data: {} }, { role: 'assistant', content: '', data: { toolCalls: [{ id: '1', name: 'make_video', arguments: '{}' }] } }, { role: 'tool', content: 'ok', data: { name: 'make_video', toolCallId: '1', images: [clip] } }];
  assert.strictEqual(agent.toModelMessages(rows, () => 'data:x').length, 3);
  // measuring the pictures' settings again keeps what is known about how long videos take
  const state = path.join(root, 'pictures/state.json'); put('zimage'); set({});
  fs.writeFileSync(state, JSON.stringify({ seconds: { ltx: 219, 'ltx-sharp': 506, zimage: 27 } })); await p.tune();
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(state, 'utf8')).seconds, { ltx: 219, 'ltx-sharp': 506 });
  fs.rmSync(root, { recursive: true, force: true }); console.log('T115 VIDEO UNIT PASSED');
})().catch(e => { console.error(e); process.exit(1); });
