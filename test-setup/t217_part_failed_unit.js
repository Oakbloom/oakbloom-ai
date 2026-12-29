// 2.210 "This computer": a command of several parts where one in the middle fails is not said to be "done".
// Linux, Node and bash.  node test-setup/t217_part_failed_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), "t217 it's-")), HOME = path.join(T, 'home'); fs.mkdirSync(HOME); process.env.HOME = HOME;
const C = require('../app/core/lib/computer').make({ dataDir: path.join(T, 'data') }), w = C.forChat('c1', { title: () => 'Test' });
const run = async command => { const a = { command, why: 'x' }, q = await w.question('run_command', a); if (q) w.allow('run_command', a, q); return w.execute('run_command', a); };
(async () => {
  let r = await run('touch a; mkdir /proc/x 2>/dev/null; touch b');
  assert(r.ok && /^part of it failed: mkdir \/proc\/x/.test(r.summary), r.summary); assert(/\[Oakbloom: this part failed: mkdir \/proc\/x/.test(r.text), r.text);
  assert(/this part failed: mkdir/.test(fs.readFileSync(path.join(T, 'data', 'computer', 'changes.log'), 'utf8')), 'in the list of changes');
  // Not a failure: a look that finds nothing, something tried with "||" or "if", and what went well.
  for (const c of ['touch a; grep zzz /etc/hostname; ls /none 2>/dev/null; touch b', 'mkdir /proc/x 2>/dev/null || touch b', 'if mkdir /proc/x 2>/dev/null; then touch a; fi; touch b', 'touch a && touch b']) {
    r = await run(c); assert(r.ok && /^done in/.test(r.summary) && !/part failed/.test(r.text), `${c}: ${r.summary}`);
  }
  r = await run('mkdir /proc/x; false'); assert(!r.ok && /^exit code 1/.test(r.summary) && !/part failed/.test(r.text), r.summary);        // the whole step failed: said as before
  assert(!fs.readdirSync(path.join(T, 'data', 'computer')).some(f => f.startsWith('.slips')), 'nothing left behind');
  // The times of "blame" are not what the start waited for.
  const bin = path.join(T, 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'systemd-analyze'), '#!/bin/sh\necho "8.393s dnf-makecache.service"\n', { mode: 0o755 }); process.env.PATH = `${bin}:${process.env.PATH}`;
  r = await run('systemd-analyze blame | head -12'); assert(/critical-chain\]/.test(r.text), r.text);
  r = await run('systemd-analyze blame; systemd-analyze critical-chain'); assert(!/Oakbloom:/.test(r.text), r.text);
  fs.rmSync(T, { recursive: true, force: true }); console.log('t217 part failed: ok');
})().catch(e => { console.error(e); process.exit(1); });
