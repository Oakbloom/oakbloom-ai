// 2.204: a question never downloads a model again (lib/hubcache.js, engine.start's offline = 1).
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert');
const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-hub-'));
const H = require('../app/core/lib/hubcache');
let n = 0; const ok = (name, c) => { assert(c, name); n++; };
const put = (repo, v, files, at) => { for (const f of files) { const p = path.join(hub, repo, 'snapshots', v, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); } fs.mkdirSync(path.join(hub, repo, 'snapshots', v), { recursive: true }); fs.utimesSync(path.join(hub, repo, 'snapshots', v), at, at); };
const main = (repo, v) => { fs.mkdirSync(path.join(hub, repo, 'refs'), { recursive: true }); fs.writeFileSync(path.join(hub, repo, 'refs', 'main'), v); };
const is = repo => fs.readFileSync(path.join(hub, repo, 'refs', 'main'), 'utf8');
const P1 = 'UD-IQ4_XS/m-UD-IQ4_XS-00001-of-00002.gguf', P2 = 'UD-IQ4_XS/m-UD-IQ4_XS-00002-of-00002.gguf', PIC = 'mmproj-BF16.gguf', SIDE = 'MTP/dflash-m.gguf';

put('models--a--half', 'old', [P1, P2, PIC], 1000); put('models--a--half', 'new', [P1, PIC, SIDE], 2000); main('models--a--half', 'new');
put('models--a--gone', 'old', ['m-Q4_0.gguf'], 1000); main('models--a--gone', 'new');
put('models--a--whole', 'old', [P1, P2, PIC], 1000); put('models--a--whole', 'new', [P1, P2, PIC], 2000); main('models--a--whole', 'new');
put('models--a--blind', 'old', [P1, P2, PIC], 1000); put('models--a--blind', 'new', [P1, P2], 2000); main('models--a--blind', 'new');
put('models--a--other', 'old', [P1, P2, PIC], 1000); put('models--a--other', 'new', ['m-Q4_K_M.gguf'], 2000); main('models--a--other', 'new');
put('models--a--first', 'new', [P1], 2000); main('models--a--first', 'new');
put('models--a--three', 'v1', ['m.gguf'], 1000); put('models--a--three', 'v2', ['m.gguf'], 2000); main('models--a--three', 'v3');
const said = []; H.usable(hub, t => said.push(t));
ok('a half new version: the whole one is used', is('models--a--half') === 'old');
ok('a new version without files: the old one', is('models--a--gone') === 'old');
ok('a whole new version stays', is('models--a--whole') === 'new');
ok('without its picture file, which the old one has: the old one', is('models--a--blind') === 'old');
ok('another size was chosen: it stays', is('models--a--other') === 'new');
ok('a first download that is not done stays', is('models--a--first') === 'new');
ok('the newest whole one', is('models--a--three') === 'v2');
ok('each change is said in the log', said.length === 4 && said.every(t => /is not whole, using/.test(t)));
ok('nothing removed', fs.existsSync(path.join(hub, 'models--a--half', 'snapshots', 'new', P1)));
ok('current()', H.current(path.join(hub, 'models--a--half')).endsWith('old') && H.current(path.join(hub, 'models--b--none')) === null);
ok('no model folder', H.usable(path.join(hub, 'none')).length === 0);

// The pin looks at the version in use only.
const pin = require('../app/core/lib/pin').make({ dataDir: hub, hfCache: hub, pins: {} });
ok('pin: the version in use', pin.files('a/whole:IQ4_XS').length === 3 && pin.files('a/whole:IQ4_XS').every(f => f.includes(`${path.sep}new${path.sep}`)));

// models.ini: offline for all models, and the user's own value stays.
const setup = require('../app/core/lib/setup'), ini = path.join(hub, 'models.ini');
fs.writeFileSync(ini, '[*]\r\nfit-ctx = 32768\r\n\r\n[a/b:Q4_0]\r\nctx-size = 65536\r\n');
setup.ensureGlobal({ offline: 1 }, ini);
ok('offline = 1 in [*]', setup.iniSections(fs.readFileSync(ini, 'utf8'))['*'].offline === '1' && setup.iniSections(fs.readFileSync(ini, 'utf8'))['a/b:Q4_0']['ctx-size'] === '65536');
fs.writeFileSync(ini, '[*]\r\noffline = 0\r\n'); setup.ensureGlobal({ offline: 1 }, ini);
ok("the user's own value stays", /offline = 0/.test(fs.readFileSync(ini, 'utf8')));
const src = fs.readFileSync(path.join(__dirname, '../app/core/lib/engine.js'), 'utf8');
ok('the engine start does both, the voice too', /tidyModels\(\); \}\n    noSurprises\(\);/.test(src) && /VOICE_MODEL, '--offline'/.test(src));
ok('never as a variable for all: Setup could not download then', !/env\.LLAMA_ARG_OFFLINE/.test(src));
fs.rmSync(hub, { recursive: true, force: true });
console.log(`all ${n} checks passed`);
