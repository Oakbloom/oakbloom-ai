// Making music with a fake acestep.cpp: when the tool is offered, what the program gets, how far it is, failures, the file.
//   node test-setup/t205_music_unit.js
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const M = require('../app/core/lib/music'), { makeImages } = require('../app/core/lib/images');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oakmusic-')), cfg = path.join(root, 'fake.json'); process.env.FAKE_ACE = cfg;
const set = o => { fs.writeFileSync(cfg, JSON.stringify(o)); fs.rmSync(cfg + '.calls', { force: true }); };
const calls = () => fs.readFileSync(cfg + '.calls', 'utf8').trim().split('\n').map(x => JSON.parse(x));
const files = Object.fromEntries(Object.entries(M.FILES).map(([k, f]) => [k, { ...f, bytes: 4 }]));
(async () => {
  for (const t of ['Make a song about my cat', 'gör en låt om sommaren', 'Kan du skapa lite lugn pianomusik?', 'write me a jingle for a bakery', 'compose some background music', 'I want a lullaby in Swedish', 'Skriv en födelsedagssång till mamma', 'Mach ein Lied über Berlin']) assert(M.wanted({ said: t }), t);
  for (const t of ['Write a letter to my landlord', 'What is the capital of France?', 'Who wrote the book?', 'Skriv ett mejl till chefen', 'Vilken musik gillar du?', 'the file is called report.pdf', 'jag gör läxor', 'Create a table of invoices']) assert(!M.wanted({ said: t }), t);
  assert(M.wanted({ said: 'one more, slower', used: true }));
  assert.strictEqual(M.lengthFor(''), 60); assert.strictEqual(M.lengthFor('[Verse]\n' + 'en rad\n'.repeat(16)), 90); assert.strictEqual(M.lengthFor('a line\n'.repeat(200)), 240);

  let freed = 0;
  const m = M.makeMusic({ root, files, run: [process.execPath, path.join(__dirname, 'fake_ace.js')], freeChatModel: async () => { freed++; return true; } });
  const about = { said: 'make a song' };
  assert.strictEqual(m.tools(about), null, 'nothing downloaded, no tool'); await assert.rejects(m.make({ style: 'x' }), /not downloaded/);
  fs.mkdirSync(path.join(root, 'music/models'), { recursive: true }); for (const f of Object.values(files)) fs.writeFileSync(path.join(root, 'music/models', f.name), 'test');
  assert(m.status().installed); assert.strictEqual(m.tools({ said: 'hello' }), null, 'a chat about something else does not pay');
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
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'music/tmp')), []); assert.strictEqual(m.status().speed.card, 'Vulkan0');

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
  m.remove(); assert(!m.installed() && m.status().engine, 'the program stays');
  set({ blocked: true }); await assert.rejects(M.makeMusic({ root, files, run: [process.execPath, path.join(__dirname, 'fake_ace.js')] }).install(), /did not start|blocked/);
  fs.rmSync(root, { recursive: true, force: true }); console.log('T205 MUSIC TEST PASSED');
})().catch(e => { console.error(e); process.exit(1); });
