// Oakbloom Core - unpacks a program Oakbloom downloaded (a .zip on Windows, a .tar.gz on Linux) in place of the folder `to`, which is
// only replaced once everything is out.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { execFile } = require('node:child_process');

// strip: the pack has everything inside one top folder.
async function unpack(pack, to, { what = 'the program', strip = false } = {}) {
  const fresh = to + '.new', zip = /\.zip$/i.test(pack);
  fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
  // Windows' own signed tar.exe reads zip files too.
  const cmd = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await new Promise((ok, no) => execFile(cmd, [zip ? '-xf' : '-xzf', pack, '-C', fresh, ...(strip ? ['--strip-components=1'] : [])], { windowsHide: true, timeout: 120000 }, e => (e ? no(new Error(`Could not unpack ${what}: ${e.message}`)) : ok())));
  fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(fresh, to); fs.rmSync(pack, { force: true });
}
module.exports = { unpack };
