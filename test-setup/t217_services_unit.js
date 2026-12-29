// 2.210: turning off a service says on the card what stops working.  node test-setup/t217_services_unit.js
'use strict';
const assert = require('assert'); if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const { warningsFor } = require('../app/core/lib/computer'), warn = c => warningsFor(c).join(' ');
assert(/Printers/.test(warn('sudo systemctl disable --now avahi-daemon 2>&1; sudo systemctl disable --now abrtd')));
assert(/Printing/.test(warn('sudo systemctl mask cups.service')) && /Bluetooth/.test(warn('sudo systemctl stop bluetooth')) && /less protected/.test(warn('sudo systemctl disable --now firewalld')));
assert.strictEqual(warningsFor('sudo systemctl disable --now cups cups.socket avahi-daemon').length, 2, 'each once');
for (const c of ['sudo systemctl disable NetworkManager-wait-online', 'sudo systemctl enable --now cups', 'sudo systemctl restart bluetooth', 'systemctl is-enabled cups', 'sudo systemctl disable abrtd; systemctl status cups', 'echo cups']) assert.strictEqual(warn(c), '', c);
assert(/internet/.test(warn('sudo systemctl disable --now NetworkManager'))); assert(/attacks/.test(warn('sudo grubby --update-kernel=ALL --args="mitigations=off"')));
console.log('t217 services: ok');
