// test only: run "wsl.exe" calls with a local bash, in /tmp/ws instead of /home/oakbloom
const cp = require('node:child_process');
const real = cp.spawn;
const map = a => String(a).replaceAll('/home/oakbloom', '/tmp/ws');
cp.spawn = (cmd, args, opts) => {
  if (!/wsl\.exe$/i.test(cmd)) return real(cmd, args, opts);
  args = args.map(map);
  if (args[0] === '-l') return real('printf', ['Ubuntu\\nOakbloom\\n'], {});
  const i = args.indexOf('--exec'); const cd = args.indexOf('--cd');
  return real(args[i + 1], args.slice(i + 2), { cwd: cd >= 0 ? args[cd + 1] : '/tmp/ws', env: { ...process.env, HOME: '/tmp/ws' } });
};
const ws = require((process.env.OAK_APP || __dirname + '/../app') + '/core/lib/workspace.js');
ws.status = async () => ({ wsl: true, distro: true, ok: true, sealed: true, user: 'oakbloom', drives: 'sealed', programs: 'sealed', admin: 'sealed', python: '3.12.3', uv: true, internet: true, files: 2 });
ws.openFolder = async () => { console.log('[mock] open folder'); return true; };
