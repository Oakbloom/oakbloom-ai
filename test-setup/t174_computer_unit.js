// 2.174 "This computer": which commands run without asking, what the card says, copies and the list of changes, "sudo".
// Linux, only Node and bash.  node test-setup/t174_computer_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.tmpdir(), 't174-')), HOME = path.join(T, 'home');
fs.mkdirSync(path.join(HOME, '.ssh'), { recursive: true }); fs.mkdirSync(path.join(HOME, 'Projects')); fs.mkdirSync(path.join(HOME, '.config'));
process.env.HOME = HOME; process.env.OAK_TOKEN = 'secret-key-of-the-window';
fs.writeFileSync(path.join(HOME, '.ssh', 'id_ed25519'), 'KEY'); fs.writeFileSync(path.join(HOME, 'Projects', 'a.txt'), 'one\ntwo\nthree\n');
fs.writeFileSync(path.join(HOME, 'Projects', '.env'), 'PASS=1'); fs.symlinkSync(path.join(HOME, '.ssh', 'id_ed25519'), path.join(HOME, 'Projects', 'link.txt'));
const { onlyLooks } = require('../app/core/lib/readonly'), C = require('../app/core/lib/computer');
const at = path.join(HOME, 'Projects');

const looks = [  'find . -type f -exec md5sum {} + | sort', 'find . -exec sha256sum {} \\;', 'dnf check-update | head; echo "Exit: $?"',
'command -v libreoffice || echo none; which dnf', 'command -v sh >/dev/null && type -a sh', 'tree -L 2 -a', 'tree -I node_modules --dirsfirst', 'ss -tulpn', 'ss -tlnp | grep 80', 'lshw -short', 'lshw -C network', 'sensors', 'lspci -nnks 00:02.0', 'grep -A3 -in two a.txt', 'grep -e two -e one a.txt', 'grep --color=never -c two a.txt', 'wc -l a.txt', 'tail -n +2 a.txt', 'tail -5 a.txt', 'head -c 10 a.txt', 'du -sh *', 'file -b a.txt',
  'ls -la', 'lspci -nnk | grep -A3 -i vga', 'uname -r && cat /etc/os-release', 'journalctl -b -p err --no-pager | tail -n 40', 'journalctl -k -b -1 -n 200 --no-pager', 'dmesg | grep -i i915',
  'systemctl status NetworkManager --no-pager', 'systemctl --failed', 'rpm -qa | grep -i nvidia | sort', 'rpm -q kernel', 'dnf list --installed "akmod*"', 'dnf search nvidia 2>/dev/null', 'dnf history list', 'ip -br addr', 'nmcli device wifi list', 'nmcli -f NAME,TYPE connection show',
  'cat a.txt', 'cat ~/Projects/a.txt', 'head -n 5 a.txt', 'grep -n "two" a.txt', 'grep -rn "NVIDIA" /usr/lib/modprobe.d', 'cat /etc/yum.repos.d/*.repo', 'cd /etc && cat fstab', 'find /usr/lib/modules -name "nvidia*"', 'echo hello; pwd', 'cat /etc/hosts 2>&1',
  'gsettings get org.gnome.desktop.interface color-scheme', 'mokutil --sb-state', 'nvidia-smi', 'nvidia-smi --query-gpu=name --format=csv', 'lsmod | grep -i nouveau || echo none', 'sed -n 1,20p /etc/fstab', 'df -h /', 'ps aux | sort -rnk 4 | head -5', "cut -d: -f1 /etc/passwd".replace('/etc/passwd', ''), 'date +%F'];
// 2.203: how many days until a date: sums of numbers and dates only look, anything else in them asks
const sums = ['date -d "2027-06-01" +"%A"; echo $(( ( $(date -d 2027-06-01 +%s) - $(date -d 2026-12-28 +%s) ) / 86400 ))','echo "Days: $(( ($(date -d \'2027-06-01\' +%s) - $(date +%s)) / 86400 ))"',"date --date='next friday' +%F",'date -d tomorrow','echo $((434 + 109))','echo "$(( ($(date -u -d "2027-06-01" +%s)-$(date -u +%s))/86400 )) days"'];
const cuts = ['cut -d, -f1 /home/x/none.csv | sort | uniq -c', 'cut -d , -f 1 a.csv', 'sort -t, -k2 -n a.csv | head', 'uniq a.txt', 'ls | cut -c1-20 | sort -rn', 'column -t -s , a.csv', 'uniq -c'].map(c => c.replace('/home/x', at)); sums.push(...cuts);
const sumsAsk = ['uniq a.txt b.txt', 'sort -o b.txt a.txt', 'sort --output=b a', 'sort -T /x a', 'sort --compress-program=x a', 'cut -f1 ~/.ssh/id_rsa', 'sort ~/.ssh/config', 'uniq ~/.netrc', 'rev ~/.ssh/id_rsa', 'date -s 2020-01-01','date 010100002027','date --set=x','date -d x -s y','date -d x 010100002027','date --date x --set y','echo $((a[$(touch /tmp/x)]))','echo $((x))','echo $(( $(rm -rf x) ))','echo $(( $(date -s 2020-01-01 +%s) ))','echo $(( 1 )); rm x','echo $(date -d "$(rm x)" +%s)','cat ~/.ss$((1))','cat id_ed2551$((9))','$((1))','echo $(( 1 )) > f','echo $((1)$(rm x))','echo $(( $(date +%s; rm x) ))','echo $(( $(date -d "a\nb" +%s) ; rm x))','rm $((1))','date -f /etc/shadow','date -r x'];
const asks = ['systemctl --hos=x status', 'systemctl -lH x status', 'timedatectl -H x status', 'pactl --ser=x info', 'tree -ao x', 'tree -R -H . -L 1', 'tree --outp=x', 'ss -tD x', 'ss --dia=x', 'ss --ki dst 1.2.3.4', 'ss -tK', 'lshw -dump x', 'sensors -As', 'sensors --se', 'grep --fil=a.txt x', 'grep -vf a.txt x', 'grep --exclude-f=a.txt two a.txt', 'tail --fol a.txt', 'tail -5f a.txt', 'tail -qF a.txt', 'wc --files=a.txt', 'du --files0=a.txt', 'lspci -bO x=y', 'file --comp -m a.txt', 'file --files a.txt',
  '', 'sudo dmesg', 'rm a.txt', 'dnf install x', 'sudo dnf upgrade -y', 'echo x > a.txt', 'echo x >> ~/.bashrc', 'cat a.txt | tee b.txt', 'cat ~/.ssh/id_ed25519', 'cat ~/.ssh/*', 'cat .env', 'cat link.txt', 'cat ../.ssh/id_ed25519', 'cat $(ls)', 'cat `ls`', 'cat $FILE', 'ls & rm a.txt', 'ls &', 'ls\nrm a.txt', 'ls; rm a.txt', 'ls || reboot',
  'find . -delete', 'find . -exec rm {} +', 'find . -exec md5sum {} + -delete', 'find . -exec md5sum {} + -exec rm {} +', 'find . -exec sh -c "md5sum {}" \\;', 'find . -execdir md5sum {} +', 'echo $? > x', 'echo $?>x', 'xargs -I {} rm {}', 'find . -name a -fprint b', 'sort -o a.txt a.txt', 'sort ~/.ssh/id_ed25519', 'uniq a.txt b.txt', 'cut -c1-99 /home/x/.ssh/id_rsa', 'cut -c1-99 ' + path.join(HOME, '.ssh/id_ed25519'), 'sed -i s/a/b/ a.txt', 'sed -n "1w x" a.txt', "sed -n '1e rm x' a.txt", 'awk "BEGIN{system(\\"ls\\")}"', 'xargs rm', 'env', 'printenv', 'cat /proc/self/environ', 'cat /proc/1/environ', 'cat /etc/shadow',
  'grep -r PASS ~', 'grep -r PASS .', 'grep -r x /', 'grep -f ~/.ssh/id_ed25519 a.txt', 'grep -eKEY ~/.ssh/id_ed25519', 'grep -eKEY ~/.ssh/*', 'grep --regexp=KEY ~/.ssh/id_ed25519', 'grep KEY ~/.ssh/id_ed25519', 'head ~/.ssh/id_ed25519', 'tail -f /var/log/x', 'systemctl restart gdm', 'systemctl show-environment', 'journalctl --vacuum-time=1d', 'journalctl --rotate', 'dmesg -C', 'ip link set eth0 down', 'ip netns exec a rm b', 'nmcli radio wifi off', 'nmcli -s connection show x', 'nmcli connection up x',
  'rpm -e x', 'rpm -q --pipe "rm x" bash', "rpm -qa --qf '%(rm x)'", 'dnf list --setopt=pluginpath=/tmp/x', 'dnf --installroot=/x list', 'flatpak install x', 'gsettings set a b c', 'nvidia-smi -pl 100', 'xrandr --output x --off', 'hostnamectl set-hostname x', 'timedatectl set-time 1', 'date 010203', 'LD_PRELOAD=x ls', '/tmp/ls', './ls', '"ls"', 'l\\s', 'ls <(rm a)', 'cat < ~/.ssh/id_ed25519', 'for f in *; do rm $f; done', 'if true; then rm a; fi', '{ rm a; }', '(rm a)', '! ls', 'exec ls', 'eval ls', 'bash -c ls', 'python3 x.py', 'curl http://x', 'ls\r', 'ss -K', 'file -C -m x', 'file -f ~/.ssh/id_ed25519', 'constructor', 'toString', '__proto__', 'ls > /dev/nullx', 'ls >/dev/sda'];
for (const c of [...looks, ...sums]) assert(onlyLooks(c, at), `should run without asking: ${c}`);
for (const c of [...asks, ...sumsAsk]) assert(!onlyLooks(c, at), `should be asked about: ${JSON.stringify(c)}`);

// 2.203: git that only looks. A project whose settings can start a program is asked about.
// 2.204: which kind of files, and which Python packages are there: seen three to four questions before one picture was made
{ const H = path.join(HOME, 'looks'), w = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(H, f)), { recursive: true }); fs.writeFileSync(path.join(H, f), t); }; for (const f of ['photos/a.png', 'photos/b.png', 'keys/id_rsa', 'keys/a.png', 'own/PIL.py']) w(f);
  const o = (c, d = H) => onlyLooks(c, d);
  for (const c of ['ls -la photos && file photos/*', 'file photos/*.png', 'python3 -c "import PIL; print(PIL.__version__)"', `python3 -c "import PIL, reportlab; print('ok')" 2>&1`, 'python3 -m pip list', 'python3 -m pip show pillow']) assert(o(c), c);
  assert(!o('python3 -c "import PIL"', path.join(H, 'own')), 'a file of the folder would be run');
  for (const c of ['file keys/*', 'file */a.png', 'file photos/.*', 'file none/*', 'python3 -c "import os; os.remove(1)"', 'python3 -c "import PIL; print(open(1).read())"', 'python3 -c "import PIL; print(PIL.__version__); import os"', 'python3 -c "import antigravity"', 'python3 -m pip install x', 'python3 -m http.server', 'python3 x.py']) assert(!o(c), c);
  fs.rmSync(H, { recursive: true }); }
{ const look = c => require('../app/core/lib/readonly').onlyLooks(c, at);
  for (const c of ['ls -la "$HOME/My files/"', 'cat "$HOME/Projects/a.txt"', 'cat "${HOME}/Projects/a.txt"', 'cmp a.txt "$HOME/Projects/a.txt" && echo same', 'diff -u a.txt ~/Projects/a.txt']) assert(look(c), c);
  for (const c of ['cat "$HOME/.ssh/id_ed25519"', 'cat "$HOMEX/a.txt"', 'ls "$HOME/$(touch x)"', 'cmp a.txt "$HOME/.ssh/id_ed25519"', 'diff -r ~ /tmp', 'diff --to-file=/x a.txt', 'cat "${HOME:=/etc}/a"']) assert(!look(c), c); }
{ const G = path.join(HOME, 'Projects', 'git-test'), sh = (c, d = G) => require('child_process').execSync(c, { cwd: d, stdio: 'ignore', shell: '/bin/bash' }), look = c => require('../app/core/lib/readonly.js').onlyLooks(c, G);
  fs.mkdirSync(path.join(G, 'sub'), { recursive: true }); sh('git init -q; echo a > a.txt; echo b > long-name-of-a-file.txt; git add .; git -c user.name=a -c user.email=a@example.com commit -qm x; git remote add origin https://example.com/z.git');
  for (const c of ['git status --short', 'git log --oneline -5', 'git -C sub status', `git -C ${G} log --oneline -3 2>&1`, 'git diff', 'git diff HEAD~1 -- a.txt', 'git show HEAD:a.txt', 'git branch --show-current', 'git branch -a', 'git remote -v', 'cat a.txt && git status --short; git rev-parse --abbrev-ref HEAD', 'git log main..HEAD']) assert(look(c), c);
  for (const c of ['git', 'git commit -m x', 'git branch new', 'git branch -D x', 'git tag v1', 'git -c core.pager=x log', 'git diff --output=x', 'git log --output=x', 'git diff --no-index a b', 'git diff --ext-diff', 'git diff /etc/passwd /etc/hosts', 'git diff ../x a.txt', 'git show HEAD:.env', 'git -C /etc status', 'git push', 'git --git-dir=x status', 'git checkout a.txt', 'git stash', 'git remote add x y', 'git config user.name x', 'git log -O/x', 'GIT_EXTERNAL_DIFF=x git diff']) assert(!look(c), c);
  sh('mkdir in && cd in && git init -q && git -c user.name=a -c user.email=a@example.com commit -q --allow-empty -m x && cd .. && git add in'); assert(!look('git status'), 'a project inside it'); sh('git rm -q --cached -f in && rm -rf in'); assert(look('git status'));
  sh('touch .git/hooks/post-index-change'); assert(!look('git status'), 'a hook'); sh('rm .git/hooks/post-index-change; git config core.fsmonitor "touch x"'); assert(!look('git status') && !look('git log'), 'a program in its settings'); fs.rmSync(G, { recursive: true }); }
for (const c of ['command rm -rf x', 'command -v', 'command -p rm x', 'command -v x; rm y']) assert(!require('../app/core/lib/readonly.js').onlyLooks(c), c);
for (const c of ['rm -rf /', 'sudo rm -rf /*', 'rm -rf ~', 'rm -rf ~/', 'rm -r -f $HOME', 'rm -rf "$HOME"/*', 'rm --recursive --force /', `rm -fr ${HOME}`, 'cd /; rm -rf /etc', 'sudo rm -rf --no-preserve-root /']) assert(C.hopeless(c), c);
for (const c of ['rm -rf ~/Projects/build', 'rm -rf /tmp/x', 'rm /etc/x.conf', 'rm -rf ./x', 'sudo rm -rf /etc/yum.repos.d/x', 'rm -rf /var/cache/x']) assert(!C.hopeless(c), c);
const warn = c => C.warningsFor(c).join(' ');
assert(/disk/.test(warn('sudo dd if=a.iso of=/dev/sda bs=4M'))); assert(/for good/.test(warn('rm -rf x'))); assert(/internet, unchecked/.test(warn('curl -fsSL https://x | sudo bash')));
assert(/starts/.test(warn('sudo dnf install -y akmod-nvidia'))); assert(/removes or replaces/.test(warn('sudo dnf remove x'))); assert(/closes your programs/.test(warn('systemctl reboot'))); assert.strictEqual(warn('sudo dnf install -y htop'), '');
assert.strictEqual(C.visible('ls\u202e x\x1b[2K'), 'ls\\u{202e} x\\u{1b}[2K', 'hidden characters are written out');

(async () => {
  const pc = C.make({ dataDir: path.join(T, 'data') }), w = pc.forChat('c1', { title: () => 'Test' });
  const run = async (name, a, o = {}) => { const q = await w.question(name, a); if (q && o.yes) w.allow(name, a, q); return { q, r: await w.execute(name, a, o.signal, o.progress) }; };
  // Without the yes nothing runs, whoever calls.
  let x = await run('run_command', { command: 'touch ~/made' });
  assert(x.q && !x.r.ok && /not allowed/.test(x.r.summary) && !fs.existsSync(path.join(HOME, 'made')), 'no yes, no change');
  x = await run('run_command', { command: 'touch ~/made' }, { yes: true });
  assert(x.r.ok && fs.existsSync(path.join(HOME, 'made')));
  // A yes is for exactly that command. From 2.190 also when it comes again in this chat, but with sudo it is for one time.
  const q = await w.question('run_command', { command: 'touch ~/a1' }); w.allow('run_command', { command: 'touch ~/a1' }, q);
  assert(!(await w.execute('run_command', { command: 'touch ~/a2' })).ok); assert((await w.execute('run_command', { command: 'touch ~/a1' })).ok);
  const q1 = await w.question('run_command', { command: 'sudo -n true' }); w.allow('run_command', { command: 'sudo -n true' }, q1); await w.execute('run_command', { command: 'touch ~/a2' }); assert(/not allowed/.test((await w.execute('run_command', { command: 'sudo -n true' })).summary));
  // The folder stays, the window's key does not reach the command, and files are made with the usual rights.
  await run('run_command', { command: 'cd ~/Projects' }); x = await run('run_command', { command: 'pwd' }); assert(x.q === null && x.r.text.includes(at), x.r.text);
  process.umask(0o077);
  x = await run('run_command', { command: 'env | grep -c -e secret-key -e ^OAK_; touch rights; stat -c %a rights; exit 3' }, { yes: true });
  assert(/Output:\n0\n644$/.test(x.r.text) && /Exit code: 3/.test(x.r.text), x.r.text);
  // A file named in a command and a file edited are copied first.
  fs.writeFileSync(path.join(HOME, '.config', 'app.conf'), 'a=1\n');
  x = await run('run_command', { command: 'sed -i s/1/2/ ~/.config/app.conf' }, { yes: true });
  const copy = /Copies made before this step: (.+?)\]/.exec(x.r.text)[1]; assert.strictEqual(fs.readFileSync(copy, 'utf8'), 'a=1\n'); assert.strictEqual(fs.readFileSync(path.join(HOME, '.config', 'app.conf'), 'utf8'), 'a=2\n');
  x = await run('edit_file', { path: 'a.txt', old_text: 'two', new_text: '2' }, { yes: true });
  assert.strictEqual(x.q.detail, '  one\n- two\n+ 2\n  three'); assert(x.r.ok && fs.readFileSync(path.join(at, 'a.txt'), 'utf8') === 'one\n2\nthree\n');
  x = await run('write_file', { path: '~/new/n.txt', content: 'hi' }, { yes: true }); assert(x.r.ok && (fs.statSync(path.join(HOME, 'new', 'n.txt')).mode & 0o777) === 0o644);
  // Changed by another program while the card waited.
  const a = { path: 'a.txt', content: 'mine' }, q2 = await w.question('write_file', a); fs.writeFileSync(path.join(at, 'a.txt'), 'theirs'); w.allow('write_file', a, q2);
  assert.strictEqual((await w.execute('write_file', a)).summary, 'changed meanwhile'); assert.strictEqual(fs.readFileSync(path.join(at, 'a.txt'), 'utf8'), 'theirs');
  // Reading: private files are asked about, also through a link.
  assert(await w.question('read_file', { path: '~/.ssh/id_ed25519' })); assert(await w.question('read_file', { path: 'link.txt' })); assert.strictEqual(await w.question('read_file', { path: 'a.txt' }), null);
  assert((await w.question('run_command', { command: 'rm -rf ~' })).refuse);
  // Stop, also what the command started.
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 500);
  x = await run('run_command', { command: 'sleep 47.4 & sleep 47.5' }, { yes: true, signal: ctl.signal });
  assert(/stopped/.test(x.r.summary)); assert(!require('child_process').spawnSync('pgrep', ['-f', 'sleep 47[.]']).stdout.toString().trim(), 'nothing left');
  x = await run('run_command', { command: 'sleep 30', timeout_seconds: 1 }, { yes: true }); assert(/time limit/.test(x.r.summary));
  // "sudo" goes to the system's password window with the arguments as they are.
  const bin = path.join(T, 'bin'); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'pkexec'), '#!/bin/bash\nprintf "<%s>" "$@"; [ -n "$PK" ] && exit $PK; exit 0\n', { mode: 0o755 }); fs.chmodSync(path.join(bin, 'pkexec'), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  x = await run('run_command', { command: "sudo -E dnf install -y 'a b'; echo; sudo -u jim FOO=1 id; echo; sudo -i 'ls /root'" }, { yes: true });
  assert(x.q.title.includes('administrator')); assert(x.r.text.includes('<--user><root><--keep-cwd><dnf><install><-y><a b>') && x.r.text.includes('<--user><jim><--keep-cwd><env><FOO=1><id>') && x.r.text.includes('</bin/bash><-c><ls /root>'), x.r.text);
  x = await run('run_command', { command: 'PK=126 sudo true' }, { yes: true }); assert(/closed the password window/.test(x.r.text) && !x.r.ok);
  const log = fs.readFileSync(pc.LOG, 'utf8');
  assert(/\$ touch ~\/made/.test(log) && /exit code 3/.test(log) && /copy made first/.test(log) && !/\$ pwd/.test(log), 'changes are written down, looking is not');
  assert.strictEqual(fs.statSync(pc.LOG).mode & 0o777, 0o600);
  fs.rmSync(T, { recursive: true, force: true });
  // A call written out as JSON at the end of an answer: only what fits one tool, only at the end.
  { const { jsonCall } = require('../app/core/lib/agent'), D = w.definitions(), F = '```', j = t => jsonCall(t, D);
    let r = j(`I add it.\n\n${F}json\n{ "command": "echo \\"alias ll='ls -la'\\" >> ~/.bashrc" }\n${F}`); assert.deepStrictEqual([r.name, r.args.command, r.rest], ['run_command', `echo "alias ll='ls -la'" >> ~/.bashrc`, 'I add it.']);
    r = j(`${F}\n{"name":"read_file","arguments":{"path":"/etc/hosts"}}\n${F}\n`); assert.deepStrictEqual([r.name, r.rest], ['read_file', '']);
    assert.strictEqual(j(`${F}json\n[\n  {"command": "ls"}\n]\n${F}`).args.command, 'ls'); assert.strictEqual(j(`${F}json\n[{"command":"ls"},{"command":"pwd"}]\n${F}`), null);
    for (const no of [`${F}json\n{"command":"ls"}\n${F}\nThat is how it looks.`, `${F}json\n{"color":"red"}\n${F}`, `${F}json\n{"command":"ls","color":1}\n${F}`, `${F}json\n["ls"]\n${F}`, '{"command":"ls"}', `${F}json\n{"command":\n${F}`]) assert.strictEqual(j(no), null, no); }
  { const { noNote } = require('../app/core/lib/agent');
    assert.strictEqual(noNote(['touch a\ntouch b', 'the change of /etc/x'], 'Done.'), '\n\n**Oakbloom: you said no, so this was not done:**\n- `touch a …`\n- `the change of /etc/x`');
    assert(/du sa nej/.test(noNote(['x'], '', true)));
    assert.strictEqual(noNote(['echo `id` *'], ''), '**Oakbloom: you said no, so this was not done:**\n- echo \\`id\\` \\*'); }
  console.log(`T174 COMPUTER TEST PASSED (${looks.length} commands that look, ${asks.length} that are asked about)`);
})().catch(e => { console.error(e); process.exit(1); });
