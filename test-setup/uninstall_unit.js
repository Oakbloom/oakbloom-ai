// The installers and uninstallers. Everywhere: the Windows uninstaller knows every model Oakbloom offers. On Linux it
// also runs the real start.sh, stop.sh and uninstall.sh in a home folder of its own (nothing of yours is touched):
// a new version leaves no old files behind, stop ends what runs from Oakbloom's folder, and uninstall removes what
// was ticked and keeps the rest.   node test-setup/uninstall_unit.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawnSync, spawn } = require('child_process');
const APP = path.join(__dirname, '..', 'app');
const setup = require(path.join(APP, 'core/lib/setup.js')), engine = require(path.join(APP, 'core/lib/engine.js'));

const ps1 = fs.readFileSync(path.join(APP, 'uninstall.ps1'), 'utf8');
const offered = /\$offered = @\(([\s\S]*?)\)\r?\n/.exec(ps1)[1];
const ids = [...setup.MODELS, ...setup.ALTS].flatMap(m => [m.id, m.uncensored && m.uncensored.id]).concat(engine.VOICE_MODEL).filter(Boolean).map(id => id.split(':')[0]);
for (const id of new Set(ids)) assert(offered.includes(`'${id}'`), `uninstall.ps1 does not know the model ${id}`);
for (const key of [...ps1.matchAll(/Key = '(\w+)'/g)].map(m => m[1])) assert(ps1.includes(`$c.${key}`), `uninstall.ps1 offers ${key} but never does it`);
console.log(`ok: uninstall.ps1 knows all ${new Set(ids).size} models and acts on every choice`);

if (process.platform !== 'linux') { console.log('(the rest runs on Linux only)'); process.exit(0); }
// The scripts run inside that folder too: a path split at its spaces must never reach the folder this was started from.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oak install ')), root = path.join(home, '.local/share/oakbloom');
const bin = path.join(home, 'bin'), port = 3300 + process.pid % 500;
const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, LANG: 'C.UTF-8', TMPDIR: home };
const put = (f, text = 'x', mode = 0o644) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); fs.chmodSync(f, mode); };
const has = p => fs.existsSync(path.join(root, p));
const sh = (args, more = {}) => { const r = spawnSync('sh', args, { cwd: home, env: { ...env, ...more }, encoding: 'utf8', timeout: 90000 }); assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`); return r.stdout; };
const alive = pid => { try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'latin1')); } catch { return false; } };
function furnish() {   // what an installed and used Oakbloom has
  fs.mkdirSync(path.join(root, 'node/bin'), { recursive: true });
  if (!has('node/bin/node')) fs.copyFileSync(process.execPath, path.join(root, 'node/bin/node'));
  for (const f of ['app/lib/gone.js', 'app/ui/gone.js', 'app.previous/core.js', 'tools/uv/1/uv', 'light/x', 'webview2/x', 'pictures/models/z.gguf', 'pictures/state.json', 'speech/models/v.gguf', 'music/models/m.gguf', 'data/keep.txt', 'data/drafters/d.gguf']) put(path.join(root, f));
  put(path.join(root, 'installed.json'), JSON.stringify({ v: 1, items: {}, models: ['maker/model-GGUF:Q4_0'] }));
  put(path.join(home, '.cache/huggingface/hub/models--maker--model-GGUF/blob'));
}
const model = () => fs.existsSync(path.join(home, '.cache/huggingface/hub/models--maker--model-GGUF'));
try {
  furnish();
  sh([path.join(APP, 'linux/start.sh'), '--no-window', '--no-dialog', '--port', String(port)]);
  assert(!has('app/lib/gone.js') && !has('app/ui/gone.js') && has('app/core.js') && has('app/window.js'), 'old app files are gone, the new ones are there');
  assert(has('data/keep.txt') && has('pictures/models/z.gguf'), 'an install keeps chats and models');
  const core = Number(fs.readFileSync(path.join(root, 'core.pid'), 'utf8'));
  assert(alive(core), 'the Core runs');
  put(path.join(root, 'pictures/engine/sd-cli'), fs.readFileSync('/bin/sleep'), 0o755);
  const own = spawn(path.join(root, 'pictures/engine/sd-cli'), ['100'], { stdio: 'ignore' }), other = spawn('/bin/sleep', ['100'], { stdio: 'ignore' });
  sh([path.join(root, 'app/stop.sh')]);
  assert(!alive(core) && !alive(own.pid), 'stop ends the Core and what runs from its folder');
  assert(alive(other.pid), 'stop leaves other programs alone'); other.kill();
  console.log('ok: start.sh leaves no old files, stop.sh ends everything of its own and nothing else');

  sh([path.join(root, 'app/uninstall.sh'), '--yes']);
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['data', 'installed.json', 'music', 'pictures', 'speech'], 'nothing ticked: chats, models and the record stay, the rest goes');
  assert(model() && has('data/drafters/d.gguf'));
  // Ticks through a stand-in for zenity: --list answers what is in $TICK.
  put(path.join(bin, 'zenity'), '#!/bin/sh\ncase "$*" in *--checklist*) printf "%s\\n" "$*" >> "$HOME/asked"; echo "$TICK" ;; esac\n', 0o755);
  const tick = t => { furnish(); for (const f of ['uninstall.sh', 'stop.sh']) fs.copyFileSync(path.join(APP, 'linux', f), path.join(root, 'app', f)); sh([path.join(root, 'app/uninstall.sh')], { DISPLAY: ':9', TICK: t }); };
  tick('pictures');
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['data', 'installed.json', 'music', 'speech']); assert(model());
  tick('data');
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['music', 'pictures', 'speech'], 'chats go, models that were not ticked stay');
  tick('data models pictures speech music');
  assert(!fs.existsSync(root) && !model(), 'everything ticked: nothing is left');
  const asked = fs.readFileSync(path.join(home, 'asked'), 'utf8');
  for (const w of ['Your chats', 'The models Oakbloom downloaded', 'picture and video models', 'Chatterbox', 'ACE-Step']) assert(asked.includes(w), `the window offers: ${w}`);
  assert(!fs.existsSync(path.join(home, '.local/share/applications/ai.oakbloom.Oakbloom.desktop')), 'the app-grid entry is gone');
  // 2.163: the models are in a folder of their own on another disk.
  const disk = path.join(home, 'my disk/Oakbloom Models'), on = f => fs.existsSync(path.join(disk, f));
  const chosen = () => { for (const f of ['chat/models--maker--model-GGUF/blob', 'chat/models--other--adopted-GGUF/blob', 'chat/.locks/x', 'pictures/z.gguf', 'speech/v.gguf', 'music/m.gguf', 'listening/l.bin', 'guess-ahead/d.gguf']) put(path.join(disk, f)); put(path.join(root, 'data/settings.json'), JSON.stringify({ modelsFolder: disk })); };
  chosen(); tick('models');
  assert(!on('chat') && !on('guess-ahead') && on('pictures/z.gguf') && on('speech/v.gguf') && on('music/m.gguf') && on('listening/l.bin') && model(), 'chosen folder: the ticked models go, the rest and the shared folder stay');
  chosen(); tick('data models pictures speech music');
  assert(!fs.existsSync(disk) && fs.existsSync(path.dirname(disk)), 'chosen folder: everything ticked, it is gone');
  put(path.join(home, 'mine/keep.txt')); put(path.join(home, 'mine/pictures/me.png')); furnish(); put(path.join(root, 'data/settings.json'), JSON.stringify({ modelsFolder: path.join(home, 'mine') }));
  tick('data models pictures speech music'); assert(fs.existsSync(path.join(home, 'mine/pictures/me.png')), 'a folder of another name is never touched');
  console.log('ok: uninstall.sh removes what is ticked and keeps the rest');
} finally {
  try { spawnSync('sh', [path.join(APP, 'linux/stop.sh')], { cwd: home, env }); } catch {}
  fs.rmSync(home, { recursive: true, force: true });
}
