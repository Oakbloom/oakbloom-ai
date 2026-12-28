#!/usr/bin/env python3
# 2.174 the "oakbloom" command in a real terminal (a pty): yes and no by one key, the folder is kept, Ctrl+C, a long
# command that is stopped, -c, log, piped text, pasted text, escape codes. Starts everything itself. Linux, no packages.
#   python3 -B test-setup/t174_terminal_test.py          (SUDO_PASS=... also tries the real sudo as this user)
import codecs, json, os, pty, re, select, shutil, signal, subprocess, sys, tempfile, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
NODE = os.environ.get("NODE") or shutil.which("node")
T = tempfile.mkdtemp(prefix="t174term-"); HOME = T + "/home"; WORK = HOME + "/work"
os.makedirs(WORK); os.makedirs(T + "/data"); K = "a" * 64; PORT, EP = ("3175", "9975") if __name__ == "__main__" else ("3178", "9978")   # t178_terminal_test.py uses these stand-ins too
open(T + "/core.key", "w").write(K); json.dump({"welcomed": True}, open(T + "/data/settings.json", "w"))
MODEL = subprocess.check_output([NODE, "-p", "require('%s/app/core/lib/setup').MODEL.id" % REPO], text=True).strip()
env = {**os.environ, "HOME": HOME, "OAK_DATA": T + "/data", "OAK_ROOT": T, "OAK_PORT": PORT, "OAK_TOKEN": K, "OAK_IDLE_MS": "99999999",
       "OAK_ENGINE_URL": "http://127.0.0.1:" + EP, "OAK_FAKE_MODELS": MODEL, "FRESH": "1", "OAK_REQS": T + "/reqs.jsonl", "TERM": "xterm-256color"}
env.pop("NO_COLOR", None)
q = subprocess.DEVNULL
kids = [subprocess.Popen(["python3", "-B", HERE + "/fake_llama.py", EP], env=env, stdout=q, stderr=q),
        subprocess.Popen([NODE, "-r", HERE + "/mock.js", REPO + "/app/core/core.js"], env=env, stdout=open(T + "/core.log", "w"), stderr=open(T + "/core.err", "w"))]
def steps(*l): return "pc test\n" + "\n".join(json.dumps(x, separators=(",", ":")) for x in l)
def run(c, **k): return ["run_command", {"command": c, **k}]
# 2.199: started as the "oakbloom" command does it, by the end of the starter that start.sh writes.
START = open(REPO + "/app/linux/start.sh").read(); START = START[START.index('export OAK_ROOT="$ROOT"\n'):]; START = START[:START.index("EOF\n")]
open(T + "/oakbloom", "w").write("#!/bin/sh\nROOT='%s'\n" % T + START); os.chmod(T + "/oakbloom", 0o755)
os.makedirs(T + "/node/bin"); os.symlink(NODE, T + "/node/bin/node"); os.symlink(REPO + "/app/core", T + "/app")
class Term:
    wide = 0
    def __init__(self, *args):
        self.seen = ""; self.all = ""; self.dec = codecs.getincrementaldecoder("utf8")("replace")
        self.pid, self.fd = pty.fork()
        if not self.pid:
            if self.wide: import termios; termios.tcsetwinsize(1, (40, self.wide))
            os.chdir(WORK); e = {k: v for k, v in env.items() if k != "OAK_TOKEN"}
            os.execvpe(T + "/oakbloom", ["oakbloom", *args], e)
    def read(self, t):
        if select.select([self.fd], [], [], t)[0]:
            try: d = os.read(self.fd, 65536)
            except OSError: return False
            if not d: return False
            d = self.dec.decode(d); self.seen += d; self.all += d; return True
        return None
    def wait(self, pat, secs=20):
        end = time.time() + secs
        while time.time() < end:
            m = re.search(pat, self.seen, re.S)
            if m: before = self.seen[:m.end()]; self.seen = self.seen[m.end():]; return before
            if self.read(0.2) is False: break
        raise AssertionError("did not see %r, but:\n%s" % (pat, self.seen[-1500:]))
    def send(self, s): os.write(self.fd, s.encode())
    def ask(self, s): self.wait(r"\x1b\[1m\x1b\[[\d;]+m>\x1b\[0m\x1b\[0m .*"); time.sleep(.2); self.send(s + "\r")
    def end(self, secs=10):
        end = time.time() + secs
        while time.time() < end:
            if self.read(0.1) is False: break
        for _ in range(50):
            p, st = os.waitpid(self.pid, os.WNOHANG)
            if p: return os.waitstatus_to_exitcode(st)
            time.sleep(.1)
        os.kill(self.pid, signal.SIGKILL); raise AssertionError("did not leave")
YN = r"\[y/n\] "
def results(): return [json.loads(l) for l in open(T + "/reqs.jsonl") if "pc_tools" in l][-1]["results"]
def there(p): return os.path.exists(HOME + "/" + p)
def up():
    for _ in range(60):
        try: urllib.request.urlopen("http://127.0.0.1:%s/" % PORT); break
        except OSError: time.sleep(.25)
def main():
    up()
    # 1. A question on the command line: looks at once, asks for a change, keeps the folder, shows a file change.
    open(HOME + "/a.conf", "w").write("color=1\nsize=2\n")
    t = Term(steps(run("pwd"), run("mkdir -p sub && cd sub && printf '\\033]0;evil\\007made\\n'"), run("pwd"), run("touch ../never"),
                   ["edit_file", {"path": HOME + "/a.conf", "old_text": "size=2", "new_text": "size=5"}]))
    s = t.wait(YN); assert "mkdir -p sub" in s, s; assert not there("work/sub"), "ran before the yes"
    t.send("y"); s = t.wait(YN); assert there("work/sub") and "made" in s and "evil" not in s, s; assert "touch ../never" in s
    t.send("n"); s = t.wait(YN); assert "size=5" in s and "size=2" in s and not there("work/never")
    t.send("y"); t.wait("PC-OK"); assert "size=5" in open(HOME + "/a.conf").read()
    r = results(); assert r[0].strip().endswith("/home/work") or "/home/work\n" in r[0], r[0]; assert "/home/work/sub" in r[2], r[2]
    # What Fedora's terminal takes for the tab: a shell in front, so no long path of Node.js is shown after the name.
    front = open("/proc/%d/cmdline" % os.tcgetpgrp(t.fd)).read().split("\0"); assert front[0].endswith("/sh") and front[1] == T + "/oakbloom", front
    # 2. Same chat: Ctrl+C stops a command, the model hears it; typed-ahead keys are no answer to a question.
    t.ask(steps(run("echo start; sleep 60; echo end > ~/late"))); t.send("yyy"); s = t.wait(YN); time.sleep(.3); assert not there("late")
    t.send("y"); t.wait("start"); time.sleep(.3); a = time.time(); t.send("\x03"); t.wait("PC-OK"); assert time.time() - a < 8
    assert "Ctrl+C" in results()[0], results()[0]; assert not there("late")
    # 3. Ctrl+C at the question: no, and the answer stops.
    t.ask(steps(run("touch ~/never3"))); t.wait(YN); t.send("\x03"); t.wait("Stopped"); assert not there("never3")
    # A no: not asked again for the same, and Oakbloom says under the answer what was not done, whatever the model claims.
    ed = ["edit_file", {"path": HOME + "/a.conf", "old_text": "color=1", "new_text": "color=7"}]
    t.ask(steps(ed, ed, run("touch ~/no5"), run("touch ~/no5"))); t.wait(YN); t.send("n"); s = t.wait(YN); assert "touch ~/no5" in s and "Change this file" not in s, s
    assert "\u2717" in s, s; t.send("n"); s = t.wait(r"PC-OK.*not done.*a\.conf.*touch ~/no5[^\n]*\n"); assert "[y/n]" not in s and "`" not in s, s
    assert "color=1" in open(HOME + "/a.conf").read() and not there("no5"); r = results(); assert "already said no" in r[1] and "already said no" in r[3], r
    # 4. A command that fails: the model gets its code. Each typed letter shows once, also at the later questions.
    t.ask(steps(run("touch ~/four; false"))); s = t.wait(YN); assert "ppcc" not in s.replace(" ", ""), s; t.send("y"); t.wait("PC-OK"); assert re.search(r"\b1\b", results()[0]), results()[0]
    t.ask("/log"); s = t.wait("Copies of files"); assert "mkdir -p sub" in s and "a.conf" in s, s
    t.ask("/nothing"); t.wait("There is no /nothing"); t.ask("/new"); t.wait("A new chat"); t.ask("/exit"); assert t.end() == 0
    # 5. Go on with the last chat (the new one has no message yet, so either is fine), log, a wrong option.
    t = Term("-c"); t.wait("Going on with"); t.wait(">"); t.send("\x04"); assert t.end() == 0
    t = Term("log"); t.wait("mkdir -p sub"); assert t.end() == 0
    t = Term("--nope"); t.wait("There is no option"); assert t.end() == 2
    # 6. Piped text without any keyboard: it looks, but a change is not made.
    p = subprocess.run(["setsid", NODE, REPO + "/app/core/terminal.js", steps(run("uname -s"), run("touch ~/never6"))], input="some error text\n", capture_output=True, text=True, env=env, cwd=WORK, timeout=60)
    assert "PC-OK" in p.stdout and "no keyboard" in p.stdout and not there("never6") and "\x1b" not in p.stdout, p.stdout + p.stderr
    # 7. The real sudo asks on this terminal; the password reaches neither the screen, the model nor the log.
    pw = os.environ.get("SUDO_PASS")
    if pw:
        subprocess.run(["sudo", "-k"])
        t = Term(steps(run("sudo sh -c 'id -u > /etc/oak174 && id -u'"), run("sudo rm /etc/oak174"))); t.wait(YN); t.send("y"); t.wait(r"(?i)password[^\n]*: ?"); time.sleep(.3); t.send(pw + "\n")
        t.wait(YN); assert os.path.exists("/etc/oak174"); t.send("y"); t.wait("PC-OK"); assert not os.path.exists("/etc/oak174")
        r = results(); assert re.search(r"(?m)^0$", r[0]), r; t.ask("/exit"); t.end()
        everything = t.all + open(T + "/reqs.jsonl").read() + open(T + "/data/computer/changes.log").read() + open(T + "/core.log").read(); assert pw not in everything, "the password shows somewhere"
        print("real sudo: OK")
    print("T174 TERMINAL TEST PASSED")
def go(main):
    code = 1
    try: main(); code = 0
    finally:
        for k in kids: k.kill()
        if code: print(open(T + "/core.err").read()[-1500:], file=sys.stderr)
        else: shutil.rmtree(T, ignore_errors=True)
if __name__ == "__main__": go(main)
