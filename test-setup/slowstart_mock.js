// test only (2.30.1): the engine takes 12 s to come up after the Core starts (like a real llama.exe after its
// signature check). Use with OAK_ENGINE_URL=http://127.0.0.1:9931 and NO fake engine running: this mock starts
// fake_llama.py after the delay. SLOW_FAIL=1: the start fails instead.
const path = require('path'), { spawn } = require('child_process');
const e = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/engine.js');
const orig = e.start;
let first = true;
e.start = function (onStatus) {
  if (!first) return orig.call(this, onStatus);
  first = false;
  e.state.starting = (async () => {
    await new Promise(r => setTimeout(r, 12000));
    if (process.env.SLOW_FAIL) return { ok: false, error: 'The engine did not start. See logs\\engine.log.' };
    spawn('python3', [path.join(__dirname, 'fake_llama.py')], { stdio: 'ignore', detached: true }).unref();
    await new Promise(r => setTimeout(r, 1500));
    return { ok: true };
  })().finally(() => { e.state.starting = null; });
  return e.state.starting;
};
