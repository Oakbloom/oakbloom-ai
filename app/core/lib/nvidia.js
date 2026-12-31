// Oakbloom Core - why a computer's Nvidia card cannot be used yet, and what to do about it (2.218). Fedora starts an Nvidia card with a basic
// driver that says nothing about its memory, and a new Windows computer may still be fetching the driver: Oakbloom then took the card for one
// with 0 GB, chose the smallest model and did not say why. The answer is plain steps, used by the window and by the terminal:
//   { state, name, title, text, steps: [{ text, copy? }] }      copy: a line to paste in a terminal
// Only looks; it installs nothing: a driver takes the user's password, a restart and, with Secure Boot, a yes on the blue screen.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { execFile } = require('node:child_process');

const run = (cmd, args, timeout = 10000) => new Promise(ok => execFile(cmd, args, { timeout, env: { ...process.env, LC_ALL: 'C' } }, (err, out, errOut) => ok({ ok: !err, gone: !!err && err.code === 'ENOENT', out: String(out || '').trim(), all: `${out || ''}\n${errOut || ''}` })));
const release = () => { try { return fs.readFileSync(process.env.OAK_OS_RELEASE || '/etc/os-release', 'utf8'); } catch { return ''; } };

const KEY = '/etc/pki/akmods/certs/public_key.der';
const FUSION = 'https://download1.rpmfusion.org';
const repo = kind => `${FUSION}/${kind}/fedora/rpmfusion-${kind}-release-$(rpm -E %fedora).noarch.rpm`;
// Fedora builds the driver without a signature as long as there is no key, and makes none by itself before the next start: then Secure Boot refuses
// it for good, and there is no file for mokutil. Seen with the real packages in Fedora 45, 31 December 2026. So: the key first, then the driver.
const MAKE_KEY = 'sudo kmodgenca -a', SIGN = `${MAKE_KEY} && sudo akmods --force --rebuild && sudo mokutil --import ${KEY}`;
const AGAIN = 'Open Oakbloom again. It goes on by itself from here.';
const ENROLL = { text: 'Let Secure Boot accept the driver. This asks for your Fedora password, then for a new password that you make up and use once.', copy: `sudo mokutil --import ${KEY}` };
const BLUE = 'Restart the computer and stay by it. On the blue screen press a key within 10 seconds, choose “Enroll MOK”, “Continue” and “Yes”, and type the password you made up.';

// What the steps are, from what was seen. Apart from looking, so that every case can be tested.
//   loaded: Nvidia's own driver runs the card. tool: nvidia-smi is there. built: the driver is ready for this kernel. akmod: it is installed.
//   secure: Secure Boot is on. signed: the driver is signed. enrolled: it accepts the key the driver is signed with (null: not known).
function advice({ name = '', fedora = false, fixed = false, loaded = false, tool = false, built = false, akmod = false, secure = false, signed = true, enrolled = null, fusion = true }) {
  const card = /\[?((?:GeForce|Quadro|RTX|GTX|TITAN)[^\]]*)\]?/i.exec(name), it = card ? `the ${card[1].trim()}` : 'your Nvidia card';
  const title = `Oakbloom can’t use ${it} yet`, say = (state, text, steps) => ({ state, name, title, text, steps: steps.map(s => (typeof s === 'string' ? { text: s } : s)) });
  const loss = 'Without it, Oakbloom only runs a small model, and slowly.';
  if (loaded && tool) return say('restart', 'Nvidia’s driver is installed but does not answer. That is normal right after an update of the driver.', ['Restart the computer.', AGAIN]);
  if (loaded) return say('tool', 'Nvidia’s driver runs, but the part that AI programs use is missing.', !fedora ? ['Install Nvidia’s CUDA libraries and nvidia-smi with your system’s package tool.', AGAIN]
    : [{ text: 'Open Terminal, paste this line and press Enter. It asks for your Fedora password.', copy: fixed ? `rpm-ostree install ${fusion ? 'xorg-x11-drv-nvidia-cuda' : 'nvidia-driver-cuda'}` : `sudo dnf install ${fusion ? 'xorg-x11-drv-nvidia-cuda' : 'nvidia-driver-cuda'}` }, fixed ? 'Restart the computer, then open Oakbloom again.' : 'Come back here and press “Check again”.']);
  if (!fedora) return say('none', `The card needs Nvidia’s own driver. ${loss}`, ['Install Nvidia’s driver the way your Linux recommends, with the CUDA libraries and nvidia-smi.', 'Restart the computer.', AGAIN]);
  if (built && secure && enrolled !== true) return say('key', 'Nvidia’s driver is installed, but Secure Boot does not accept it yet.', [{ copy: signed ? ENROLL.copy : SIGN, text: `Open Terminal, paste this line and press Enter. It asks for your Fedora password,${signed ? '' : ' works for about 2 minutes,'} then${signed ? ' for' : ' asks for'} a new password that you make up and use once.` }, BLUE, AGAIN]);
  if (built) return say('restart', 'Nvidia’s driver is installed. It starts when the computer does.', ['Restart the computer.', AGAIN]);
  if (akmod) return say('building', 'Nvidia’s driver is installed, but Fedora is still getting it ready. That takes about 5 minutes.', ['Wait 5 minutes, then restart the computer.', ...(secure ? ['If a blue screen appears, choose “Enroll MOK” and follow it.'] : []), AGAIN]);
  if (fixed) return say('none', `The card needs Nvidia’s own driver. ${loss}`, ['Follow Nvidia’s driver steps for your edition of Fedora (Silverblue, Kinoite and the like).', 'Restart the computer.', AGAIN]);
  return say('none', `Fedora runs the card with a basic driver that can’t do AI. It needs Nvidia’s own driver. ${loss}`, [
    { text: 'Update Fedora first: open Terminal, paste this line and press Enter. Restart the computer when it is done, and come back here.', copy: 'sudo dnf upgrade --refresh' },
    { text: 'Install the driver, in Terminal too. It takes about 10 minutes, and the last 5 show little.', copy: `sudo dnf install -y ${repo('free')} ${repo('nonfree')} && ${secure ? `sudo dnf install -y akmods && ${MAKE_KEY} && ` : ''}sudo dnf install -y akmod-nvidia xorg-x11-drv-nvidia-cuda && sudo akmods --force` },
    ...(secure ? [ENROLL, BLUE] : ['Restart the computer.']), AGAIN]);
}

// Looks at a Linux computer whose Nvidia card did not tell its memory. gpu: from setup.js (its driver is the kernel's name for it).
async function lookLinux(gpu) {
  const os = release(), fedora = /^ID=["']?fedora\b/m.test(os), fixed = fs.existsSync('/run/ostree-booted');
  const loaded = gpu.driver === 'nvidia', smi = await run('nvidia-smi', ['-L']);
  const [version, signer, boot, akmod, other] = await Promise.all([run('modinfo', ['-F', 'version', 'nvidia']), run('modinfo', ['-F', 'signer', 'nvidia']), run('mokutil', ['--sb-state']),
    run('rpm', ['-q', 'akmod-nvidia']), run('rpm', ['-q', 'nvidia-driver'])]);
  const built = version.ok && !!version.out, secure = /SecureBoot enabled/i.test(boot.all);
  let enrolled = null;
  if (built && secure && signer.out) { const keys = await run('mokutil', ['--list-enrolled']); if (keys.ok) enrolled = keys.out.includes(signer.out); }
  return advice({ name: gpu.name, fedora, fixed, loaded, tool: !smi.gone, built, akmod: akmod.ok, secure, signed: !built || !!signer.out, enrolled, fusion: !other.ok });
}

// Windows: an Nvidia card is there, but its driver is not (setup.js, `bare`). Windows Update usually brings it within some minutes.
const windows = () => ({ state: 'none', name: '', title: 'Oakbloom can’t use your Nvidia card yet', text: 'Windows has not installed its driver yet. On a new computer that often happens by itself in the first half hour.', steps: [
  { text: 'Open Windows Settings → Windows Update, let it finish, and restart if it asks.' }, { text: 'Still no driver? Get it from nvidia.com/drivers, or from the maker of the computer.' }, { text: 'Come back here and press “Check again”.' }] });

// Which engine this is (Linux): the CUDA build names Nvidia's library near the start of the file; the others do not.
function isCudaBuild(exe) {
  let fd; try { fd = fs.openSync(exe, 'r'); const b = Buffer.alloc(1 << 20); return b.subarray(0, fs.readSync(fd, b, 0, b.length, 0)).includes('libcuda.so.1'); }
  catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
module.exports = { advice, lookLinux, windows, isCudaBuild };
