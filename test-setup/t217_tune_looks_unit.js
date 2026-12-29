// 2.209 "Optimize my PC": the commands that show how the computer is doing run without a question; the same programs asked to change something do not.
// Linux, only Node.  node test-setup/t217_tune_looks_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'linux') { console.log('Linux only: skipped'); process.exit(0); }
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 't217-')); process.env.HOME = HOME; fs.mkdirSync(path.join(HOME, '.ssh'));
fs.writeFileSync(path.join(HOME, '.ssh', 'id_rsa'), 'KEY'); fs.writeFileSync(path.join(HOME, 'a.csv'), 'a,1\nb,2\n');
const { onlyLooks } = require('../app/core/lib/readonly'), look = c => onlyLooks(c, HOME);

const looks = ['fwupdmgr security', 'strings -n 6 /usr/bin/true | head -5', 'grep -rn "x" /etc/yum.repos.d/ /etc/yum.repos.d/*.repo 2>/dev/null', 'swapon --show; cat /proc/sys/vm/swappiness; sysctl vm.swappiness', 'swapon -s', 'swapon --show=NAME,SIZE --noheadings', 'zramctl', 'zramctl --output-all', 'sysctl -n vm.swappiness vm.vfs_cache_pressure', 'sysctl -a 2>/dev/null | grep swap',
  'tuned-adm active', 'tuned-adm list profiles', 'powerprofilesctl', 'powerprofilesctl get', 'cpupower frequency-info', 'top -bn1 | head -20', 'top -b -n 1 -o %MEM | head', 'vmstat 1 3', 'vmstat -s', 'iostat -x',
  'systemd-analyze --no-pager blame | head -20', 'systemd-analyze blame --no-pager', 'systemd-analyze critical-chain graphical.target --no-pager', 'systemd-analyze', 'dnf repoquery --unneeded', 'dnf autoremove --assumeno', 'dnf upgrade --assumeno',
  'dnf list --extras', 'dnf repoquery --installonly --latest-limit=-1', 'fwupdmgr get-updates', 'btrfs filesystem usage /', 'gnome-extensions list --enabled',
  "ps aux --sort=-rss | awk 'NR<=11 {print $2,$4,$11}'", "ps aux | awk 'NR>1 {s+=$3} END {printf \"%.1f\\n\", s}'", "awk -F: '{print $1}' /etc/passwd", "awk -F, '{ if ($2 > 1) print $1 }' a.csv", "awk '/MemTotal/ {print $2/1024/1024 \" GB\"}' /proc/meminfo",
  "free | awk '/Mem/ || /Swap/ {print $3/$2*100}'"];
const asks = ['strings ~/.ssh/id_rsa', 'fwupdmgr security-fix', 'grep -r x /etc/*', 'grep -r x ~/*.csv', 'grep -r x /etc/*/*.pem', 'swapon -a', 'swapon /dev/sda2', 'swapon --show /dev/sda2', 'swapoff -a', 'zramctl -r /dev/zram0', 'zramctl --reset /dev/zram0', 'zramctl /dev/zram0 -s 4G', 'zramctl --find', 'zramctl --size=4G /dev/zram0',
  'sysctl vm.swappiness=10', 'sysctl -w vm.swappiness=10', 'sysctl -p', 'sysctl --system', 'sysctl *', 'sysctl -nw vm.swappiness=1', 'sysctl --load=/x', 'tuned-adm profile powersave', 'tuned-adm off', 'tuned-adm auto_profile', 'powerprofilesctl set performance', 'powerprofilesctl launch x',
  'cpupower frequency-set -g performance', 'cpupower set -b 0', 'top', 'top -b', 'vmstat 1', 'iostat 2', 'systemd-analyze set-log-level debug', 'systemd-analyze plot --no-pager -H x', 'systemd-analyze -H x blame', 'systemd-analyze blame x', 'systemd-analyze log-level debug',
  'dnf autoremove', 'dnf autoremove -y --assumeno', 'dnf clean all --assumeno', 'dnf install --assumeno /tmp/x.rpm', 'dnf install --assumeno https://x/y.rpm', 'dnf install --assumeno x.rpm', 'dnf upgrade --assumeno --setopt=pluginpath=/tmp', 'btrfs device stats -z /', 'btrfs subvolume delete /x', 'btrfs filesystem defragment /', 'gnome-extensions disable x', 'fwupdmgr update',
  // awk's program is code
  "awk 'BEGIN{system(\"touch x\")}'", "awk 'BEGIN{print \"x\" > \"f\"}'", "awk '{print >> \"f\"}' a.csv", "awk 'BEGIN{\"id\" | getline x}'", "awk 'BEGIN{print \"x\" | \"sh\"}'", "awk 'BEGIN{print \"x\" |& \"sh\"}'", "awk 'BEGIN{f=\"system\"; @f(\"id\")}'",
  "awk 'BEGIN{print ENVIRON[\"X\"]}'", "awk 'BEGIN{ARGV[1]=\".ssh/id_rsa\"; ARGC=2} {print}'", "awk '{print}' ~/.ssh/id_rsa", "awk '{print}' .ssh/id_rsa", 'awk -f x.awk', "awk -i inplace '{print}' a.csv", "awk --source 'BEGIN{}'", 'awk {print} a.csv',
  // a file written, hidden behind what looks like a pattern, a string or a loop
  "awk '/\"/ {print > \"f\"}' a.csv", "awk '/[/\"]/ {print > \"f\"} /\"/' a.csv", "awk '/\\/\"/; {print > \"f\"}' a.csv", "awk 'BEGIN{for(i=0;i<1;print \"x\" > \"f\") i++}'", "awk 'BEGIN{x=1/1; print x > \"a/b\"}'", "awk '{print (1)(2) > \"f\"}' a.csv", "awk '# \"\n{print > \"f\"}' a.csv", "awk 'BEGIN{SYMTAB[\"ARGC\"]=2}'",
  'awk "BEGIN{print 1}" > x'];
// a loop over plain words is judged as its steps written out; "$(...)" only in what echo and printf show
looks.push(...['for s in qemu-guest-agent vboxservice; do printf "%-22s %s\\n" "$s" "$(systemctl is-active $s.service 2>/dev/null)"; done','uptime; for s in a b\ndo echo "$s: $(systemctl is-enabled ${s})"\ndone | sort','dnf --help >/dev/null 2>&1','for d in /etc /usr; do du -sh $d; done; free -h','echo "up: $(uptime)"']);
asks.push(...['for s in a b; do rm $s; done','for s in a b; do echo "$(rm $s)"; done','for s in a; do cat "$(echo /etc/shadow)"; done','for PATH in /tmp/x; do ls; done','for s in /etc/shadow; do cat $s; done','for s in $(ls); do echo $s; done','for s in a b; do $s; done','for s in reboot; do $s; done','for s in a b; do echo "a; done" ; rm x; echo "b"; done','for s in a b; do echo $s > /tmp/$s; done','for s in a b; do systemctl stop $s; done','for s in a; do echo hi; done; rm x','for s in a; do echo hi; done | sh','for s in a; do echo hi; done > f','echo "$(id" ; rm x ; echo ")"','echo "$(cat /etc/shadow)"','ls "$(id)"','for s in a; do echo "$(systemctl stop $s)"; done','rm x; for s in a; do echo hi; done','for s in a; do echo hi; done && rm x','for s in a; do echo `rm x`; done','"echo" "$(id)"; sh','for s in -exec; do find /etc $s rm {} +; done','"$(id)" x','for s in a; do echo hi; done; done; rm x','for s in a; do echo "x$(reboot)"; done','echo $(id)','for s in a & rm x; do echo; done'], 'for s in a b; do echo "a\\"; done; rm x; echo "b"; done');
for (const c of looks) assert(look(c), `should run without asking: ${c}`);
for (const c of asks) assert(!look(c), `should be asked about: ${c}`);
fs.rmSync(HOME, { recursive: true, force: true });
console.log(`t217 ok: ${looks.length} that only look, ${asks.length} that are asked about`);
