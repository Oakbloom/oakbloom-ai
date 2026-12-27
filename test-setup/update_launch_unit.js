// 2.32.1: the updater is started through WMI. Checks the quoting and the PowerShell that asks WMI, with a fake
// execFile (no Windows here). Writes the decoded script to /tmp/wmi_launch.ps1 for a syntax check with pwsh.
const assert = require('node:assert');
const u = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/update.js');
const q = u.winQuote;
assert.strictEqual(q('C:\\Windows\\powershell.exe'), 'C:\\Windows\\powershell.exe');
assert.strictEqual(q('C:\\Users\\Anna Smith\\AppData\\Local\\Oakbloom2'), '"C:\\Users\\Anna Smith\\AppData\\Local\\Oakbloom2"');
assert.strictEqual(q('C:\\a b\\'), '"C:\\a b\\\\"');
assert.strictEqual(q('say "hi"'), '"say \\"hi\\""');
const cmd = ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-File', "C:\\Users\\O'Brien Test\\AppData\\Local\\Oakbloom2\\update\\update.ps1", '-Version', '2.32.1'].map(q).join(' ');
(async () => {
  let seen;
  const fake = answer => (file, args, opts, cb) => { seen = { file, args, opts }; setImmediate(() => cb(null, answer, '')); };
  let r = await u.launchViaWmi(cmd, "C:\\Users\\O'Brien Test\\AppData\\Local\\Oakbloom2\\update", fake('0 4242\r\n'));
  assert.deepStrictEqual(r, { ok: true, pid: 4242 });
  assert.strictEqual(seen.file, 'powershell.exe'); assert.ok(seen.opts.windowsHide);
  const script = Buffer.from(seen.args[seen.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  assert.ok(script.includes("O''Brien Test"), 'single quotes doubled');
  require('fs').writeFileSync('/tmp/wmi_launch.ps1', script);
  r = await u.launchViaWmi(cmd, 'C:\\x', fake('9 0\r\n')); assert.strictEqual(r.ok, false); assert.match(r.error, /returned 9/);
  r = await u.launchViaWmi(cmd, 'C:\\x', (f, a, o, cb) => cb(new Error('spawn powershell.exe ENOENT'), '', '')); assert.strictEqual(r.ok, false); assert.match(r.error, /ENOENT/);
  console.log('update launch unit: all passed'); console.log(script);
})();
