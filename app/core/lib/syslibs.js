// Oakbloom Core - system libraries a downloaded program needs (2.185, Linux). The official builds are made on Ubuntu, and a
// new system may no longer have an older library: Fedora 45 has OpenSSL 4, and llama.cpp's speech program needs 3 ("code
// 127", with no word of why). Oakbloom looks before the download, and lets the system's own package tool add what is
// missing, after the system's own password question. On other systems than Fedora it says which file is missing.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const platform = require('./platform');

const PACKAGE = { 'libssl.so.3': 'openssl3-libs', 'libcrypto.so.3': 'openssl3-libs', 'libgomp.so.1': 'libgomp', 'libvulkan.so.1': 'vulkan-loader' };   // Fedora's names, to show
const SAFE = /^lib[\w.+-]{1,80}\.so(\.\d+)*$/;
const here = new Set();                                    // found once: not looked for again

// Which of these files the system does not have (64-bit). When it can't be told, none.
function missing(names) {
  if (!platform.LINUX) return [];
  const left = names.filter(n => !here.has(n)); if (!left.length) return [];
  let list = null;
  for (const p of [process.env.OAK_LDCONFIG, '/usr/sbin/ldconfig', '/sbin/ldconfig'].filter(Boolean)) { try { list = execFileSync(p, ['-p'], { encoding: 'utf8', timeout: 10000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); break; } catch { /* the next */ } }
  if (!list) return [];
  const has = new Set(list.split('\n').filter(l => /x86-64/.test(l)).map(l => l.trim().split(' ')[0]));
  for (const n of left) if (has.has(n)) here.add(n);
  return left.filter(n => !has.has(n));
}
// What the system said when it could not start a program for want of a library.
const fromOutput = out => [...new Set([...String(out).matchAll(/error while loading shared libraries: ([^\s:]+): cannot open shared object file/g)].map(m => m[1]))].filter(n => SAFE.test(n));
const packages = names => [...new Set(names.map(n => PACKAGE[n] || n))];

const onPath = n => String(process.env.PATH || '').split(':').some(d => d && fs.existsSync(path.join(d, n)));
const isFedora = () => { try { return /^ID(_LIKE)?=.*\bfedora\b/m.test(fs.readFileSync(process.env.OAK_OS_RELEASE || '/etc/os-release', 'utf8')); } catch { return false; } };
// Fedora's own way to add them from here: not on its unchangeable editions (Silverblue), nor without a password window.
const canAdd = () => isFedora() && !fs.existsSync('/run/ostree-booted') && !!(process.env.OAK_PKEXEC || onPath('pkexec'));

// Adds what is missing of `names`. what: the program that needs it, as the start of a sentence ("The speech program").
async function ensure(names, { what, send = () => {}, signal, log = () => {} } = {}) {
  const gone = missing(names).filter(n => SAFE.test(n)); if (!gone.length) return false;
  const pk = packages(gone), named = pk.join(' and '), need = `${what} needs ${named}, which this computer does not have.`;
  if (!canAdd()) {
    if (!isFedora()) throw new Error(`${what} needs ${gone.join(' and ')}, which this computer does not have. Add the package that holds ${gone.length > 1 ? 'them' : 'it'} with your system's own package tool, then try again.`);
    throw new Error(`${need} Add it with: sudo ${fs.existsSync('/run/ostree-booted') ? 'rpm-ostree' : 'dnf'} install ${named.replace(' and ', ' ')}${fs.existsSync('/run/ostree-booted') ? ', restart the computer' : ''}, then try again.`);
  }
  send({ type: 'status', text: `Adding ${named} from Fedora. Type your password in the window that opens…` });
  log(`[system] ${need} Asking to install it`);
  // By the file it must hold, so the right package comes whatever it is called in this version of Fedora.
  const r = await new Promise(resolve => {
    let tail = ''; const take = d => { tail = (tail + d).slice(-4000); };
    const c = spawn(process.env.OAK_PKEXEC || 'pkexec', ['/usr/bin/dnf', 'install', '-y', ...gone.map(n => `${n}()(64bit)`)], platform.bgOptions({ stdio: ['ignore', 'pipe', 'pipe'] }));
    const end = () => platform.killTree(c.pid);
    if (signal) { if (signal.aborted) end(); signal.addEventListener('abort', end, { once: true }); }
    c.stdout.on('data', take); c.stderr.on('data', take);
    c.on('error', e => resolve({ code: -1, tail: e.message }));
    c.on('close', code => { if (signal) signal.removeEventListener('abort', end); resolve({ code, tail }); });
  });
  if (signal && signal.aborted) throw new Error('Cancelled.');
  if (r.code !== 0) log(`[system] installing ${named} ended with code ${r.code}:\n${r.tail.trim()}`);
  if (r.code === 126 || r.code === 127) throw new Error(`${need} It was not installed, because ${r.code === 126 ? 'the password window was closed' : 'the password was not accepted'}. Nothing was changed.`);
  if (missing(gone).length) throw new Error(`${need} Installing it did not work${r.code ? `: ${(r.tail.trim().split('\n').pop() || `code ${r.code}`).trim().slice(0, 200)}` : ''}. You can add it yourself with: sudo dnf install ${named.replace(' and ', ' ')}`);
  log(`[system] ${named} is installed`);
  return true;
}
// Tries a program with exec(); when it lacks a library, adds that and tries once more. Its result, as exec gave it.
async function tried(exec, o) {
  const r = await exec(), lacks = r.code === 127 ? fromOutput(r.out) : [];
  if (!lacks.length) return r;
  for (const n of lacks) here.delete(n);
  return (await ensure(lacks, o)) ? exec() : r;
}

module.exports = { missing, fromOutput, packages, canAdd, ensure, tried };
