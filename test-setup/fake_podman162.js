#!/usr/bin/env node
// A small stand-in for Podman (t162_home_ui.js): one container whose programs fail for the first 3 seconds, as on a real PC when it is just made.
const fs = require('node:fs'), F = process.env.FAKE_PODMAN_STATE, a = process.argv.slice(2), has = fs.existsSync(F), st = has ? JSON.parse(fs.readFileSync(F)) : null, out = (t, c = 0) => { if (t) console.log(t); process.exit(c); };
if (a[0] === '--version') out('podman version 6');
if (a[0] === 'container' && a[1] === 'exists') out('', has ? 0 : 1);
if (a[0] === 'container') { if (!has) out('', 125); out(/Labels/.test(a[3]) ? `${st.args}|localhost/oakbloom-workspace:2` : 'true'); }
if (a[0] === 'rm') { fs.rmSync(F, { force: true }); out(); }
if (a[0] === 'run') { fs.writeFileSync(F, JSON.stringify({ at: Date.now(), args: a[a.findIndex(x => x.startsWith('org.oakbloom.args='))].split('=')[1] })); out('id'); }
if (a[0] === 'exec') {
  if (!has) out('', 125); const young = Date.now() - st.at < 3000;
  const text = Buffer.from((/echo (\S+) \| base64 -d/.exec(a.join(' ')) || [])[1] || '', 'base64').toString();
  if (/drives=/.test(text)) out(`user=oakbloom\ndrives=sealed\nprograms=sealed\nadmin=sealed\ncaps=none\npython=3.12.3\nnode=26.15.1\ngit=2.43.0\nuv=yes\nnet=${young ? '000' : 200}\nfiles=3`, young ? 137 : 0);
  if (young) setTimeout(() => out('v26.15.1'), 3000 - (Date.now() - st.at)); else out('v26.15.1');
} else out();
