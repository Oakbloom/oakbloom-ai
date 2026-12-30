// Making music with a fake acestep.cpp: when the tool is offered, what the program gets, how far it is, failures, the file.
//   node test-setup/t205_music_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const M = require('../app/core/lib/music'), { makeImages } = require('../app/core/lib/images');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oakmusic-')), cfg = path.join(root, 'fake.json'); process.env.FAKE_ACE = cfg;
const set = o => { fs.writeFileSync(cfg, JSON.stringify(o)); fs.rmSync(cfg + '.calls', { force: true }); };
const calls = () => fs.readFileSync(cfg + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x));
const list = M.MODELS.map(m => ({ ...m, files: Object.fromEntries(Object.entries(m.files).map(([k, f]) => [k, { ...f, bytes: 4 }])) })), RUN = [process.execPath, path.join(__dirname, 'fake_ace.js')];
const { readWav } = require('../app/core/lib/speech');
(async () => {
  for (const t of ['Make a song about my cat', 'gör en låt om sommaren', 'Kan du skapa lite lugn pianomusik?', 'write me a jingle for a bakery', 'compose some background music', 'I want a lullaby in Swedish', 'Skriv en födelsedagssång till mamma', 'Mach ein Lied über Berlin']) assert(M.wanted({ said: t }), t);
  for (const t of ['Write a letter to my landlord', 'What is the capital of France?', 'Who wrote the book?', 'Skriv ett mejl till chefen', 'Vilken musik gillar du?', 'the file is called report.pdf', 'jag gör läxor', 'Create a table of invoices']) assert(!M.wanted({ said: t }), t);
  assert(M.wanted({ said: 'one more, slower', used: true }));
  assert.strictEqual(M.lengthFor(''), 60); assert.strictEqual(M.lengthFor('[Verse]\n' + 'en rad\n'.repeat(14)), 95); assert.strictEqual(M.lengthFor('a line\n'.repeat(200)), 240);

  let freed = 0;
  const m = M.makeMusic({ root, list, run: RUN, freeChatModel: async () => { freed++; return true; } });
  const about = { said: 'make a song of 1 minute' };
  assert.strictEqual(m.tools(about), null, 'nothing downloaded, no tool'); await assert.rejects(m.make({ style: 'x' }), /No music model/);
  fs.mkdirSync(path.join(root, 'music/models'), { recursive: true });
  const put = x => { for (const f of Object.values(x.files)) fs.writeFileSync(path.join(root, 'music/models', f.name), 'test'); }, of = id => m.status().models.find(x => x.id === id);
  assert.throws(() => m.use('ace'), /not downloaded/); assert.throws(() => m.use('nope'), /no such/); put(list[0]);
  assert(of('ace').installed && of('ace').inUse && !of('minimax').installed); assert.strictEqual(m.tools({ said: 'hello' }), null, 'a chat about something else does not pay');
  const t = m.tools(about); assert(t.has('make_music') && t.definitions().length === 1);

  // a song: its lyrics, language and length reach the program; the file says that it is made with AI
  set({}); const seen = [], lyrics = '[Verse]\nHär är sommaren igen\n[Chorus]\nÅ, så ljus den är';
  let r = await t.execute('make_music', { title: 'Sommaren', style: 'Swedish folk pop', lyrics, language: 'sv' }, null, p => seen.push(p));
  assert(r.ok && r.summary === '45 s', r.text); const [plan, sound] = calls();
  assert.deepStrictEqual([plan.name, sound.name, plan.job.lyrics, plan.job.vocal_language, plan.job.duration, freed], ['ace-lm', 'ace-synth', lyrics, 'sv', 45, 1]);
  assert(seen.some(p => p.text === 'Planning the song' && p.done === p.total) && seen.some(p => p.text === 'Making the sound' && p.done === 3 && p.total === 8), JSON.stringify(seen));
  assert(r.sound.includes(Buffer.from('Made with AI', 'utf16le')) && r.sound.includes(Buffer.from('Sommaren', 'utf16le')));
  const size = [6, 7, 8, 9].reduce((n, i) => n * 128 + r.sound[i], 0); assert.strictEqual(r.sound.readUInt16BE(10 + size), 0xfffb, 'the music begins right after the tag');
  const im = makeImages(path.join(root, 'data')), id = im.saveSound(r.sound).id; assert(/\.mp3$/.test(id) && im.read(id).type === 'audio/mpeg' && im.source(id).ext === 'mp3');
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'music/tmp')), []); assert.strictEqual(of('ace').speed.card, 'Vulkan0');

  // a long description: whole up to what the model takes, and the chat is told when it was cut
  const words = n => 'soft guitar '.repeat(500).slice(0, n).trim();
  set({}); r = await t.execute('make_music', { title: 'x', style: words(1400) }); assert(calls()[0].job.caption === words(1400) && !/Only the first/.test(r.text));
  set({}); r = await t.execute('make_music', { title: 'x', style: words(3600) }); assert(calls()[0].job.caption.length === 1500 && /Only the first 1500 characters/.test(r.text), r.text);

  // without singing, and lengths outside what it can do
  set({}); await t.execute('make_music', { title: 'x', style: 'piano', seconds: 9999 }); assert.deepStrictEqual([calls()[0].job.lyrics, calls()[0].job.duration, calls()[0].job.vocal_language], ['[Instrumental]', 240, undefined]);
  set({}); await t.execute('make_music', { title: 'x', style: 'piano', lyrics: '[Instrumental]', seconds: 1 }); assert.deepStrictEqual([calls()[0].job.lyrics, calls()[0].job.duration], ['[Instrumental]', 10]);
  // a failure: once more, then the chat is told
  set({ fail: 1 }); r = await t.execute('make_music', { title: 'x', style: 'rock' }); assert(r.ok, r.text);
  set({ fail: 2 }); r = await t.execute('make_music', { title: 'x', style: 'rock' }); assert(!r.ok && /DeviceLost/.test(r.text) && /do not say that there is a song/.test(r.text)); assert(!m.isBusy());
  assert(!(await t.execute('make_music', { title: 'x' })).ok);
  // stopped by the user; two at once
  set({ delay: 60 }); const stop = new AbortController(); setTimeout(() => stop.abort(), 200); const going = t.execute('make_music', { title: 'x', style: 'rock' }, stop.signal);
  assert(/Other music/.test((await t.execute('make_music', { title: 'y', style: 'pop' })).text)); assert.strictEqual((await going).summary, 'stopped');

  // the second model: chosen in Setup, ends the song itself, keeps to its licence
  put(list[1]); assert(of('ace').inUse, 'the first one stays until the user chooses'); m.use('minimax'); assert(of('minimax').inUse && !of('ace').inUse && of('minimax').terms && /^https:/.test(of('minimax').licenseUrl));
  set({ frames: 500 }); seen.length = 0; r = await t.execute('make_music', { title: 'Sommaren', style: 'Swedish folk\npop', lyrics, language: 'sv', seconds: 60 }, null, p => seen.push(p));
  assert(r.ok && r.summary === '20 s', r.text); assert.deepStrictEqual(calls().map(c => [c.name, c.job]), [['llama-tts', { text: `[Tags]\nSwedish folk pop\n[Lyrics]\n${lyrics}\n`, frames: 1500, places: 4096 }]]);
  assert(seen.some(p => p.text === 'Making the song' && p.done === 750 && p.total === 1500) && seen.at(-1).text === 'Finishing the sound'); assert(r.sound.includes('Made with AI') && r.sound.includes('INAM')); assert.strictEqual(r.sound.readUInt32LE(4), r.sound.length - 8);
  const w = readWav(r.sound); assert(w.channels === 2 && w.pcm.length === 20 * 176400); assert(/\.wav$/.test(im.saveSound(r.sound).id));
  set({}); await t.execute('make_music', { title: 'x', style: 'piano', seconds: 240 }); assert(calls()[0].job.frames === 4500 && calls()[0].job.places >= 2 * 4500 + 60 && /\[intro\]\n\[verse\]/.test(calls()[0].job.text));
  set({}); r = await t.execute('make_music', { title: 'x', style: words(3600), seconds: 180 }); assert(calls()[0].job.text.includes(words(3600)) && !/Only the first/.test(r.text)); assert(calls()[0].job.places >= 2 * (4500 + 3600 / 3) && calls()[0].job.places <= 12288, 'the description counts in both passes');
  set({}); r = await t.execute('make_music', { title: 'x', style: words(5600) }); assert(/Only the first 5000 characters/.test(r.text));
  set({ frames: 10 }); r = await t.execute('make_music', { title: 'x', style: 'rock' }); assert(!r.ok && /ended at once/.test(r.text));
  set({}); r = await t.execute('make_music', { title: 'x', style: 'Pop in the style of Abba, 120 bpm' }); assert(!r.ok && /real artist/.test(r.text) && !fs.existsSync(cfg + '.calls'));
  for (const x of ['Swedish folk in the style of Swedish ballads', 'in the style of French chanson', 'sounds like a rainy evening', 'Voice of a young woman', 'Warm pop, Rhodes piano', 'Latin-style percussion']) assert(!M.artistIn(x, 'make a song like a summer day'), x);
  for (const x of ['sounds like Adele', 'sung by Frank Sinatra', 'in the style of the Beatles', 'imitating Elvis', 'a ballad in the vein of Adele', 'an Adele-style piano ballad']) assert(M.artistIn(x), x);
  assert(M.artistIn('Soulful ballad, Adele, piano', 'Make a song that sounds like Adele about rain')); assert(!M.artistIn('Soulful piano ballad, female voice', 'Make a song that sounds like Adele'));
  // at its limit the song would stop in the middle of a note: it fades out. One that ended by itself is left alone
  const level = (b, back) => { const x = readWav(b); return x.pcm.readInt16LE(x.pcm.length - 4 - Math.round(back * 44100) * 4); };
  set({}); r = await t.execute('make_music', { title: 'x', style: 'piano', seconds: 60 }); assert.deepStrictEqual([level(r.sound, 0), level(r.sound, 4)], [0, 10000]); assert(level(r.sound, 1.5) > 2000 && level(r.sound, 1.5) < 5000);
  set({ frames: 500 }); r = await t.execute('make_music', { title: 'x', style: 'piano', seconds: 60 }); assert.strictEqual(level(r.sound, 0), 10000);
  // "short": a full song's words are sent back once
  for (const x of ['gör en kort låt på svenska', 'make a short happy song', 'make a long song\nno, a shorter one\na short song please']) assert(M.wantsShort(x), x);
  for (const x of ['make a song', 'make a short song\nnow a long song', 'a song about a short man', 'gör en lång låt']) assert(!M.wantsShort(x), x);
  { const s = m.tools({ said: 'gör en kort låt om regn' }), full = { title: 'x', style: 'pop', lyrics: '[Verse]\nen rad\n'.repeat(18) };
    set({}); r = await s.execute('make_music', full); assert(!r.ok && /have 18 lines/.test(r.text) && !fs.existsSync(cfg + '.calls')); r = await s.execute('make_music', full); assert(r.ok, 'only once'); }
  // a length the model chose by itself does not count
  set({}); await m.tools({ said: 'gör en kort låt' }).execute('make_music', { title: 'x', style: 'pop', lyrics: 'en rad\n'.repeat(6), seconds: 180 }); assert.strictEqual(calls()[0].job.frames, 80 * 25);
  // 2.215: a song that ends before the length the user named: the answer says so (500 frames are 20 seconds)
  for (const [said, less] of [['gör en låt på 3 minuter', true], ['make a song, 0:22 long', false], ['make a 120 bpm song', false]]) {
    set({ frames: 500 }); r = await m.tools({ said }).execute('make_music', { title: 'x', style: 'pop', seconds: less ? 180 : 21 }); assert.strictEqual(/song came out shorter, 20 seconds/.test(r.text), less, r.text); }
  m.remove('minimax'); assert(!of('minimax').installed && of('ace').inUse, 'the other one takes over'); m.remove('ace'); assert(!m.installed());
  set({ blocked: true }); await assert.rejects(M.makeMusic({ root, list, run: RUN }).install('ace'), /did not start|blocked/);
  // a downloaded program is unpacked in place of an older one, with this system's own tar
  const { execFileSync } = require('node:child_process'), { unpack } = require('../app/core/lib/unpack'), win = process.platform === 'win32', at = path.join(root, 'engine/x'), pack = path.join(root, win ? 'p.zip' : 'p.tar.gz');
  const tar = win ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  fs.mkdirSync(path.join(root, 'top'), { recursive: true }); fs.writeFileSync(path.join(root, 'top/a.txt'), 'new'); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'old.txt'), 'old');
  execFileSync(tar, [win ? '-acf' : '-czf', pack, '-C', root, 'top']); await unpack(pack, at, { strip: true });
  assert.deepStrictEqual(fs.readdirSync(at), ['a.txt']); assert(!fs.existsSync(pack) && !fs.existsSync(at + '.new'));
  fs.writeFileSync(pack, 'no pack'); await assert.rejects(unpack(pack, at, { what: 'the music program' }), /Could not unpack the music program/); assert.deepStrictEqual(fs.readdirSync(at), ['a.txt'], 'the old one stays');
  fs.rmSync(root, { recursive: true, force: true }); console.log('T205 MUSIC TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
