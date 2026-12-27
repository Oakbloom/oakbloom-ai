// Smart App Control (2.110): Windows 11's own switch that stops programs without a known signature. Some of what Oakbloom
// can add is not signed (the picture engine, CadQuery, listening, some connectors). When such a program does not start
// while the switch is on, the user and the model are told so in plain words. Oakbloom never changes the switch itself.
'use strict';
const { execFile } = require('node:child_process');

const WHERE = 'Windows Security → App & browser control → Smart App Control settings';
const HOW = `To use it, Smart App Control has to be turned off (${WHERE}). That lowers the protection of the whole computer. Windows has no exception for a single program.`;

// 'on', 'off', 'evaluation', 'unknown' or 'not Windows', from the registry (0 = off, 1 = on, 2 = evaluation).
// reg.exe is a signed Windows tool. OAK_TEST_SAC: the answer to give (tests).
function state() {
  return new Promise(resolve => {
    if (process.env.OAK_TEST_SAC) return resolve(process.env.OAK_TEST_SAC);
    if (process.platform !== 'win32') return resolve('not Windows');
    execFile('reg.exe', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', '/v', 'VerifiedAndReputablePolicyState'],
      { windowsHide: true, timeout: 5000 }, (err, out) => {
        if (err) return resolve('unknown');
        const m = /0x([0-9a-f]+)/i.exec(out || '');
        resolve(({ 0: 'off', 1: 'on', 2: 'evaluation' })[m ? parseInt(m[1], 16) : -1] || 'unknown');
      });
  });
}
// Windows' error 448 ("untrusted mount point", 2.161.1) has nothing to do with that switch: Oakbloom was
// started by a setup program that had Windows' RedirectionGuard on, which every program it starts inherits. uv may then
// not open its own Python folder. Started from its shortcut, Oakbloom does not have it. The number is the same in every language.
const GUARDED = ' Windows did not let Oakbloom open a folder it needs, because of how Oakbloom was started. Run "Stop Oakbloom AI" from the Start menu, start Oakbloom AI again from its shortcut, and try again. If that does not help, restart the computer.';
// What to add to the error when a program did not start: '' unless the switch is on. "Probably", because Windows' own
// message is in the user's language and does not always reach us. out: what the program wrote.
async function hint(name, out = '') {
  if (/\bos error 448\b/.test(out)) return GUARDED;
  return (await state()) === 'on' ? ` Smart App Control is on in Windows and probably stopped ${name}, because it is not signed. ${HOW}` : '';
}
module.exports = { state, hint, HOW, WHERE };
