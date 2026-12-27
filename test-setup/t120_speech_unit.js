// 2.120: Chatterbox with a fake speech program: the text it gets, voices, the graphics card and the processor, odd results,
// the tool, the files.  node test-setup/t120_speech_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const S = require('../app/core/lib/speech'), { makeImages } = require('../app/core/lib/images');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oaktts-')), dataDir = path.join(root, 'data'), cfg = path.join(root, 'fake.json'); process.env.FAKE_TTS = cfg;
const set = o => { fs.writeFileSync(cfg, JSON.stringify(o)); fs.rmSync(cfg + '.calls', { force: true }); };
const calls = () => fs.readFileSync(cfg + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x));
const val = (c, k) => c.args[c.args.indexOf(k) + 1];
const files = Object.fromEntries(Object.entries(S.FILES).map(([k, f]) => [k, { ...f, bytes: 4 }]));
const tone = s => S.writeWav(Buffer.alloc(Math.round(s * 24000) * 2, 7), 24000, '');
(async () => {
  // the text: å as a letter and a ring (without it Chatterbox misreads it), marks it knows, a full stop at the end
  assert.strictEqual(S.clean('  tåget…  går – nu; “ja”: på spår 2 😀'), 'Tåget, går, nu, "ja", på spår 2.'.normalize('NFKD'));
  assert(S.clean('på').includes('a\u030a') && !S.clean('på').includes('å')); assert.strictEqual(S.clean('Kl. 8:15.'), 'Kl. 8:15.'); assert.strictEqual(S.clean(' 😀 '), '');
  const long = 'Det här är en mening som är ungefär sextio tecken lång, tror jag. '.repeat(12) + '\n\nNytt stycke.', p = S.pieces(long);
  assert(p.every(x => x.text.length <= 240) && p.length === 5 && p.at(-1).pause === 0 && p.at(-2).pause === 0.6 && p[0].pause === 0.25, JSON.stringify(p.map(x => [x.text.length, x.pause])));
  assert.strictEqual(p.map(x => x.text).join(' '), long.replace(/\s+/g, ' ')); assert(S.pieces('ord '.repeat(300)).every(x => x.text.length <= 241)); assert.deepStrictEqual(S.pieces('\n--\n'), []);
  const w = S.readWav(S.writeWav(Buffer.alloc(4800))); assert(w.pcm.length === 4800 && w.rate === 24000); assert(S.writeWav(Buffer.alloc(2)).includes('Made with AI')); assert.strictEqual(S.readWav(Buffer.from('RIFFxxxxWAVE')), null);

  let freed = 0, card = false; const said = [];
  const natural = async o => { said.push(o); return S.writeWav(Buffer.alloc(24000), 24000, ''); };
  const make = () => S.makeSpeech({ root, dataDir, files, run: [process.execPath, path.join(__dirname, 'fake_tts.js')], freeChatModel: async () => { freed++; return true; }, hasCard: async () => card, natural });
  let s = make(); set({});
  // the natural voice makes the speech, without Chatterbox; the chat pays for the tool only when it is about speech
  const talks = { said: 'Kan du göra en ljudfil av det här?', hasNatural: true };
  let n = s.tools(talks); assert.deepStrictEqual(n.definitions()[0].function.parameters.properties.voice.enum, ['Female', 'Male']);
  let q = await n.execute('make_speech', { text: 'Tåget går nu.\n\nHej då.' }); assert(q.ok && q.sound.includes('Made with AI in Oakbloom') && !q.sound.includes('Chatterbox'), q.text); assert.deepStrictEqual(said, [{ text: 'Tåget går nu.', lang: 'sv', voice: undefined }, { text: 'Hej då.', lang: 'sv', voice: undefined }]);
  said.length = 0; await s.tools({ ...talks, said: 'a sound file with a male voice' }).execute('make_speech', { text: 'Hello.', voice: 'male' }); assert.deepStrictEqual(said, [{ text: 'Hello.', lang: 'en', voice: 'male' }]);
  for (const t of ['Läs upp texten som en fil', 'put a voice over the video', 'Make an MP3 of it', 'gör en ljudfil', 'en röst till filmen', 'read it out loud', 'narrate this', 'Lägg en berättarröst på svenska över videon', 'med röstpålägg', 'en speakerröst']) assert(s.wanted({ said: t }), t);
  for (const t of ['Hur många meter är det till bron?', 'Write a letter to my landlord', 'read this file and sum it up in a table', 'Läs igenom rapporten', 'det var en tröst', 'ont i bröstet', 'invoice for January']) assert(!s.wanted({ said: t }), t);
  assert(!s.wanted({ said: 'Write a letter to my landlord' }) && !s.wanted({ said: 'invoice for January' })); assert.strictEqual(s.tools({ hasNatural: true, said: 'Hej' }), null); assert(s.tools({ hasNatural: true, said: 'Hej', used: true }));
  assert.strictEqual(s.tools({ said: talks.said }), null, 'no voice at all, no tool');
  await assert.rejects(s.speak({ text: 'Hej' }), /not downloaded/);
  fs.mkdirSync(path.join(root, 'speech/models'), { recursive: true }); for (const f of Object.values(files)) fs.writeFileSync(path.join(root, 'speech/models', f.name), 'test');
  assert(s.status().installed);

  await assert.rejects(s.speak({ text: 'Hej', voice: 'female' }), /gone/, 'Chatterbox only speaks with a voice of the user\'s own');
  const me = s.addVoice('Me', tone(8), true).id;

  // on the processor: Swedish is told from the text, and nothing is left behind
  let r = await s.speak({ text: 'Tåget går nu.', voice: me }), c = calls()[0];
  assert.strictEqual(c.text, 'Tåget går nu.'.normalize('NFKD')); assert.deepStrictEqual([val(c, '--tts-lang'), val(c, '--device'), val(c, '-ngl'), freed], ['sv', 'none', '0', 0]);
  assert.strictEqual(c.size, tone(8).length); assert(!c.args.some(x => /går/.test(x)), 'the text is not on the command line');
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'speech/tmp')), []); assert(r.seconds > 0.4 && S.readWav(r.wav));
  set({}); await s.speak({ text: 'The train leaves now.', voice: me }); assert.strictEqual(val(calls()[0], '--tts-lang'), 'en');
  set({}); await s.speak({ text: 'Der Zug', lang: 'de', voice: me }); assert.strictEqual(val(calls()[0], '--tts-lang'), 'de');

  // the graphics card: the chat model makes room; when the card fails the processor takes over, and stays
  card = true; set({}); await s.speak({ text: long, voice: me }); assert.strictEqual(freed, 1); assert(calls().every(x => val(x, '-ngl') === '99' && !x.args.includes('--device'))); assert.strictEqual(calls().length, 5); assert.strictEqual(s.status().speed.card, true);
  set({ cardFails: true }); r = await s.speak({ text: 'Hej på dig.', voice: me }); assert.deepStrictEqual(calls().map(x => val(x, '-ngl')), ['99', '0'], 'the processor takes over'); set({ cardFails: true }); await s.speak({ text: 'Hej igen.', voice: me }); assert.strictEqual(calls().length, 2, 'one failure can be bad luck'); set({}); await s.speak({ text: 'Igen.', voice: me }); assert.strictEqual(val(calls()[0], '-ngl'), '0', 'not tried on the card again');
  set({ fail: 1 }); await assert.rejects(s.speak({ text: 'Hej', voice: me }), /failed to load model/);
  // babble: made once more with another seed, and the likelier one is used
  set({ odd: 1 }); r = await s.speak({ text: 'En mening som inte är särskilt lång alls.', voice: me }); assert.strictEqual(calls().length, 2); assert.notStrictEqual(val(calls()[0], '--seed'), val(calls()[1], '--seed')); assert(r.seconds < 4, r.seconds);

  // your own voice
  assert.throws(() => s.addVoice('Anna', tone(8), false), /permission/); assert.throws(() => s.addVoice(' ', tone(8), true), /name/); assert.throws(() => s.addVoice('Anna', tone(2), true), /too short/); assert.throws(() => s.addVoice('female', tone(8), true), /already/); assert.throws(() => s.addVoice('X', Buffer.from('no'), true), /could not be read/);
  s.removeVoice(me); const mine = s.addVoice('Anna <b>', tone(30), true); assert.strictEqual(mine.name, 'Anna b'); assert.strictEqual(s.status().use, mine.id, 'a new voice is in use');
  const kept = fs.readFileSync(path.join(dataDir, 'voices', mine.id + '.wav')); assert.strictEqual(S.readWav(kept).pcm.length, 20 * 48000, 'at most 20 seconds');
  set({}); await s.speak({ text: 'Hello there.', voice: mine.id }); assert.strictEqual(calls()[0].size, kept.length);

  // the tool
  let t = s.tools(talks); assert.deepStrictEqual(t.definitions()[0].function.parameters.properties.voice.enum, ['Female', 'Male', 'Anna b']);
  set({}); r = await t.execute('make_speech', { text: 'Hej!' }); assert(r.ok && r.sound && !r.over, r.text); assert.strictEqual(calls()[0].size, kept.length, 'the chosen voice of one\'s own');
  said.length = 0; set({}); r = await t.execute('make_speech', { text: 'Hej!', voice: 'Female' }); assert(r.ok && !said.length && calls().length === 1, 'not a voice that only the model picked');
  set({}); r = await s.tools({ ...talks, said: 'Gör en ljudfil med en kvinnlig röst' }).execute('make_speech', { text: 'Hej!', voice: 'Female' }); assert(r.ok && said.length === 1 && !fs.existsSync(cfg + '.calls'), 'the natural voice when the user asked for it');
  s.use('natural'); await t.execute('make_speech', { text: 'Hej!' }); s.use(mine.id); assert.strictEqual(s.tools({ said: talks.said }).definitions()[0].function.parameters.properties.voice.enum.join(), 'Anna b', 'only one\'s own voice without the natural one');
  assert(!(await t.execute('make_speech', {})).ok); assert.match((await t.execute('make_speech', { text: 'x'.repeat(13000) })).text, /too long/); assert.match((await t.execute('make_speech', { text: 'Hej', over_video: true })).text, /no video/);
  r = await s.tools({ ...talks, clip: () => 'abc.mp4' }).execute('make_speech', { text: 'Hej', over_video: true }); assert.strictEqual(r.over, 'abc.mp4');
  set({ fail: 1 }); r = await t.execute('make_speech', { text: 'Hej' }); assert(!r.ok && /do not say that there is a sound file/.test(r.text));
  // stop, and one at a time
  set({ delay: 500 }); const ac = new AbortController(), first = t.execute('make_speech', { text: 'Hej' }, ac.signal), second = s.speak({ text: 'Efter.', voice: mine.id }); setTimeout(() => ac.abort(), 150); assert.strictEqual((await first).summary, 'stopped'); assert.throws(() => s.remove(), /being made/); await second;

  // removing the program keeps the user's voices; a removed voice falls back
  s.setAloud(true); assert(s.status().aloud); s.remove(); assert(!s.status().installed && !s.status().aloud); s = make(); assert(s.status().voices.some(v => v.id === mine.id));
  s.removeVoice(mine.id); assert.strictEqual(s.status().use, 'natural'); assert(!fs.existsSync(path.join(dataDir, 'voices', mine.id + '.wav')));

  // the chat's storage: a sound file, and a video that waits for a window to put the voice in
  const im = makeImages(root), snd = im.saveSound(tone(1)); assert.strictEqual(im.read(snd.id).type, 'audio/wav');
  const avi = path.join(root, 'x.avi'); fs.writeFileSync(avi, 'RIFF'); const clip = im.saveClip(avi); await assert.rejects(im.saveDub(clip.id, tone(1), 50), /not ready/);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200)]); setTimeout(() => im.putClip(clip.id, mp4), 400);
  const dub = await im.saveDub(clip.id, tone(1)), got = im.read(dub.id); assert.strictEqual(got.type, 'application/x-oakbloom-dub'); assert.strictEqual(got.buf.readUInt32BE(0), mp4.length);
  assert(im.putClip(dub.id, mp4) && im.read(dub.id).type === 'video/mp4' && im.read(clip.id)); assert(!im.putClip(dub.id, mp4), 'only once');
  im.remove([dub, snd, clip]); assert(!im.read(dub.id) && !im.read(snd.id)); assert.strictEqual(im.read('../../x.wav'), null);
  // Linux: a program that puts its child in a group of its own ends with it (engine b13499 does that)
  if (process.platform === 'linux') {
    const P = require('../app/core/lib/platform'), box = path.join(root, 'child.pid'), hold = 'setInterval(() => {}, 1000)';
    const c = require('node:child_process').spawn(process.execPath, ['-e', `const c = require('child_process').spawn(process.execPath, ['-e', '${hold}'], { detached: true, stdio: 'ignore' }); require('fs').writeFileSync(${JSON.stringify(box)}, String(c.pid)); ${hold}`], P.bgOptions({ stdio: 'ignore' }));
    for (let i = 0; i < 50 && !(fs.existsSync(box) && fs.readFileSync(box, 'utf8')); i++) await new Promise(r => setTimeout(r, 100));
    const kid = Number(fs.readFileSync(box, 'utf8')), state = () => { try { return fs.readFileSync(`/proc/${kid}/stat`, 'latin1').replace(/^.*\) /s, '')[0]; } catch { return ''; } };
    assert(kid && state()); await P.killTree(c.pid); await new Promise(r => setTimeout(r, 300)); assert(!state() || state() === 'Z', 'the child in its own group is gone');
  }
  fs.rmSync(root, { recursive: true, force: true }); console.log('T120 SPEECH UNIT PASSED');
})().catch(e => { console.error(e); process.exit(1); });
