// 2.66 unit test: the key between the Core and the engine (lib/engine.js useKey).
// - the Core's requests to the engine (and only those) carry "Authorization: Bearer <key>"
// - the key is kept in the data folder and used again after a restart of the Core
// - it reaches the engine as LLAMA_API_KEY in its environment, never as --api-key (test round 265b: the router's model
//   processes only get the environment; with --api-key their own ports answered without a key)
// - no key for an engine someone else runs (OAK_ENGINE_URL, the tests)
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 't66-'));
const seen = [];
const recorder = async (input, init = {}) => { seen.push({ url: String(input), headers: init.headers || {} }); return { ok: true }; };
const load = () => { delete require.cache[require.resolve('../app/core/lib/engine.js')]; globalThis.fetch = recorder; return require('../app/core/lib/engine.js'); };
delete process.env.OAK_ENGINE_URL;
(async () => {
  let E = load();
  E.configure({ presetsFile: path.join(D, 'models.ini'), logDir: D, pidFile: path.join(D, 'engine.pid') });
  const key = fs.readFileSync(path.join(D, 'engine.key'), 'utf8');
  assert(/^[0-9a-f]{64}$/.test(key), 'a 64-hex key in the data folder');
  await fetch(`${E.URL}/v1/models`, { signal: undefined });
  await fetch(`${E.URL}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await fetch('https://huggingface.co/api/models/x');
  await fetch('http://127.0.0.1:99321/v1/models');   // another port that only starts the same way
  assert.strictEqual(seen[0].headers.Authorization, `Bearer ${key}`);
  assert.deepStrictEqual(seen[1].headers, { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, 'other headers kept');
  assert(!seen[2].headers.Authorization && !seen[3].headers.Authorization, 'nothing else gets the key');
  // the Core starts again: the same key (a running engine keeps working)
  E = load(); E.configure({ presetsFile: path.join(D, 'models.ini'), logDir: D, pidFile: path.join(D, 'engine.pid') });
  assert.strictEqual(E.state.key, key, 'the key is used again');
  // a damaged key file gets a new key
  fs.writeFileSync(path.join(D, 'engine.key'), 'nope'); E = load(); E.configure({ presetsFile: path.join(D, 'models.ini'), logDir: D, pidFile: path.join(D, 'engine.pid') });
  assert(E.state.key !== key && /^[0-9a-f]{64}$/.test(E.state.key));
  // an engine started before the key answers without it too: it is not taken as "already running" (started again with the key)
  E = load(); E.configure({ presetsFile: path.join(D, 'models.ini'), logDir: D, pidFile: path.join(D, 'engine.pid') });
  const r1 = await E.start(); E.state.starting = null;
  assert(!r1.already, 'keyless engine is started again: ' + JSON.stringify(r1));
  // an engine with the key (refuses requests without it) is used as it is
  globalThis.fetch = async (input, init = {}) => ({ ok: !!(init.headers && init.headers.Authorization) });
  E = (() => { delete require.cache[require.resolve('../app/core/lib/engine.js')]; return require('../app/core/lib/engine.js'); })();
  E.configure({ presetsFile: path.join(D, 'models.ini'), logDir: D, pidFile: path.join(D, 'engine.pid') });
  const r2 = await E.start(); E.state.starting = null;
  assert(r2.already, 'engine with the key: used as it is: ' + JSON.stringify(r2));
  // environment only, never --api-key
  const src = fs.readFileSync(require.resolve('../app/core/lib/engine.js'), 'utf8');
  assert(/env\.LLAMA_API_KEY = state\.key/.test(src) && !/'--api-key'/.test(src));
  // an outside engine (tests): no key, no header
  process.env.OAK_ENGINE_URL = 'http://127.0.0.1:9555';
  const D2 = fs.mkdtempSync(path.join(os.tmpdir(), 't66b-'));
  E = load(); E.configure({ presetsFile: path.join(D2, 'models.ini'), logDir: D2, pidFile: path.join(D2, 'engine.pid') });
  seen.length = 0; await fetch('http://127.0.0.1:9555/v1/models');
  assert(!E.state.key && !fs.existsSync(path.join(D2, 'engine.key')) && !seen[0].headers.Authorization, 'no key for an outside engine');
  console.log('T66 ENGINE KEY TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
