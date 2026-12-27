// 2.186: the microphone in Oakbloom's window on Linux. The window's answer to WebKit's question, run with requests as WebKit's
// binding gives them (is_for_audio_device is a value, not a function), and no MediaRecorder there.  node test-setup/t186_mic_unit.js
// (The real thing needs GNOME, WebKitGTK and a microphone: done by hand on Fedora 45 with a virtual one.)
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), read = f => fs.readFileSync(path.join(__dirname, '../app', f), 'utf8');
const m = /view\.connect\('permission-request', (\(_v, req\) => \{[\s\S]*?\n  \})\);/.exec(read('linux/window.js')); a.ok(m, 'the answer is in window.js');
class UserMediaPermissionRequest { constructor(audio, video) { this.is_for_audio_device = audio; this.is_for_video_device = video; } allow() { this.said = 'yes'; } deny() { this.said = 'no'; } }
const ask = (req, uri = 'http://127.0.0.1:3090/') => { new Function('WebKit', 'ours', 'view', `return ${m[1]}`)({ UserMediaPermissionRequest }, u => u.startsWith('http://127.0.0.1:3090/'), { get_uri: () => uri })(null, req); return req.said; };
a.equal(ask(new UserMediaPermissionRequest(true, false)), 'yes', 'the microphone');
a.equal(ask(new UserMediaPermissionRequest(false, true)), 'no', 'the camera'); a.equal(ask(new UserMediaPermissionRequest(true, true)), 'no', 'both');
a.equal(ask(new UserMediaPermissionRequest(true, false), 'https://example.org/'), 'no', 'another page');
const other = { deny() { this.said = 'no'; }, allow() { this.said = 'yes'; } }; a.equal(ask(other), 'no', 'anything else, such as the location');
const can = /const canRecord = (.*);\n/.exec(read('core/ui/app.js')), rec = { isTypeSupported: () => true };
for (const [gnome, want] of [[true, false], [false, true]]) a.equal(new Function('GNOMEWIN', 'MediaRecorder', `return (${can[1]})()`)(gnome, rec), want);
console.log('t186 microphone: all passed');
