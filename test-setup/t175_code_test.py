#!/usr/bin/env python3
# 2.175 "Oakbloom Code": install.sh --terminal through GitHub's own program (a stand-in for gh with two releases made from
# this checkout), in a home folder of its own: no window and no app-grid entry, the setup's questions, another model, the
# update, the window added later, stop and uninstall. Linux, no packages.   python3 -B test-setup/t175_code_test.py
import hashlib, json, os, pty, re, select, shutil, signal, subprocess, sys, tempfile, time, zipfile
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(HERE)
NODE = os.environ.get("NODE") or shutil.which("node")
T = tempfile.mkdtemp(prefix="t175 code "); HOME = T + "/home"; BIN = T + "/bin"; GH = T + "/gh"
ROOT = HOME + "/.local/share/oakbloom"; CMD = HOME + "/.local/bin/oakbloom"; GRID = HOME + "/.local/share/applications/ai.oakbloom.Oakbloom.desktop"
for d in (BIN, GH, ROOT + "/node/bin"): os.makedirs(d)
shutil.copy(os.path.realpath(NODE), ROOT + "/node/bin/node")                      # so that nothing is downloaded from nodejs.org
PORT, EP = str(3600 + os.getpid() % 300), str(9600 + os.getpid() % 300)
GIB = 1024 ** 3
json.dump({"ram": 32 * GIB, "cpu": "Test", "gpu": None, "gpus": [], "freeDisk": 400e9}, open(T + "/hw.json", "w"))
env = {"HOME": HOME, "PATH": BIN + ":/usr/bin:/bin", "LANG": "C.UTF-8", "TMPDIR": T, "TERM": "xterm-256color", "OAK_PORT": PORT, "OAK_IDLE_MS": "99999999",
       "OAK_ENGINE_URL": "http://127.0.0.1:" + EP, "OAK_TEST_HARDWARE": T + "/hw.json", "FRESH": "1", "OAK_REQS": T + "/reqs.jsonl", "GH_FAKE": GH}
# The Core cannot reach GitHub either, as when a repository is private: the update must go through gh (the real repository is public).
open(T + "/no-github.js", "w").write("const f = globalThis.fetch; globalThis.fetch = (u, ...a) => (String(u.url || u).startsWith('https://api.github.com') ? Promise.reject(new TypeError('fetch failed')) : f(u, ...a));\n")
env["NODE_OPTIONS"] = '--require "%s/no-github.js"' % T
# gh: signed in only while the file "in" is there; it lists the releases and hands out the files.
open(BIN + "/gh", "w").write("""#!/bin/sh
[ -f "$GH_FAKE/in" ] || { echo 'To get started with GitHub CLI, please run:  gh auth login' >&2; exit 4; }
case "$*" in
  'auth token') echo not-a-token ;;
  *releases/assets/*) for a; do :; done; cat "$GH_FAKE/${a##*/}" ;;
  *releases\\?*) cat "$GH_FAKE/list.json" ;;
  *) exit 1 ;;
esac
""")
open(BIN + "/curl", "w").write('#!/bin/sh\ncase "$*" in *127.0.0.1*) exec %s "$@" ;; esac\nexit 22\n' % shutil.which("curl"))                            # GitHub shows a private repository to nobody else
for f in ("gh", "curl"): os.chmod(BIN + "/" + f, 0o755)
NOW = re.search(r"^const VERSION = '([^']+)';$", open(REPO + "/app/core/core.js").read(), re.M).group(1)
rel = []
def release(n, ver, breaks=False):
    with zipfile.ZipFile("%s/%d" % (GH, n), "w", zipfile.ZIP_DEFLATED) as z:
        for d, _, fs in os.walk(REPO + "/app"):
            for f in fs:
                p = os.path.join(d, f); b = open(p, "rb").read()
                if p.endswith("/core/core.js"): b = b.replace(("const VERSION = '%s';" % NOW).encode(), (("throw new Error('broken on purpose');\n" if breaks else "") + "const VERSION = '%s';" % ver).encode())
                z.writestr("oakbloom-%s/%s" % (ver, os.path.relpath(p, REPO + "/app")), b)
    rel.insert(0, {"draft": False, "prerelease": False, "body": "", "assets": [{"id": n, "name": "oakbloom-%s.zip" % ver, "browser_download_url": "http://127.0.0.1:1/x",
        "digest": "sha256:" + hashlib.sha256(open("%s/%d" % (GH, n), "rb").read()).hexdigest()}]})
    json.dump(rel, open(GH + "/list.json", "w"))
class Term:
    def __init__(self, *cmd, **more):
        self.seen = ""; self.all = ""; self.pid, self.fd = pty.fork()
        if not self.pid: os.chdir(HOME); os.execvpe(cmd[0], cmd, {**env, **more})
    def read(self, t):
        if select.select([self.fd], [], [], t)[0]:
            try: d = os.read(self.fd, 65536).decode("utf8", "replace")
            except OSError: return False
            self.seen += d; self.all += d; return bool(d)
        return None
    def wait(self, pat, secs=40):
        end = time.time() + secs
        while time.time() < end:
            m = re.search(pat, self.seen, re.S)
            if m: self.seen = self.seen[m.end():]; return m
            if self.read(0.2) is False: break
        raise AssertionError("did not see %r, but:\n%s" % (pat, self.all[-2500:]))
    def send(self, s): time.sleep(.2); os.write(self.fd, s.encode())
    def end(self, secs=90):
        end = time.time() + secs
        while time.time() < end and self.read(0.1) is not False: pass
        for _ in range(50):
            p, st = os.waitpid(self.pid, os.WNOHANG)
            if p: self.text = re.sub(r"\x1b\[[\d;?]*[a-zA-Z]", "", self.all); return os.waitstatus_to_exitcode(st)
            time.sleep(.1)
        os.kill(self.pid, signal.SIGKILL); raise AssertionError("did not leave:\n" + self.all[-2500:])
def settings(): return json.load(open(ROOT + "/data/settings.json"))
def model(): r = settings(); return r.get("alt") or "the standard one"
def core(): return int(open(ROOT + "/core.pid").read())
def alive(p):
    try: os.kill(p, 0); return True
    except OSError: return False
INSTALL = ["sh", "-c", 'cat "$1" | sh -s -- --terminal', "x", REPO + "/install/install.sh"]
def main():
    release(1, NOW)
    # 1. Not signed in: it says how, and nothing is installed.
    t = Term(*INSTALL); assert t.end() == 1, t.text
    assert "gh auth login" in t.text and not os.path.exists(CMD), t.text
    print("ok: without the sign-in it says how to sign in and installs nothing")
    # 2. Signed in: installed without a window, then the questions on the keyboard though the script comes through a pipe.
    open(GH + "/in", "w").close()
    t = Term(*INSTALL); t.wait(r"Which one\?[^\n]*Enter: 1"); print(t.all[-900:] if os.environ.get("SHOW") else "", end="")
    assert "Gemma 4 E4B" in t.all and "best for this computer" in t.all and "no separate graphics card" in t.all
    t.send("9\r"); t.wait("Type a number from 1 to"); t.wait(r"Which one\?"); t.send("\r")
    t.wait(r"\d+ % of 3\.0 GB"); t.wait("is ready"); assert t.end() == 0, t.text
    assert "gemma-4-E4B" in model() and settings()["welcomed"] is True
    assert os.path.exists(ROOT + "/terminal-only") and not os.path.exists(GRID) and "app grid" not in t.text, t.text
    log = open(ROOT + "/logs/core.log").read(); assert "workspace" not in log.lower(), log
    print("ok: installed through gh without a window or an app-grid entry; the engine and the model from the questions")
    # 3. It answers, says its version, and knows no newer one.
    t = Term(CMD, "hello"); t.wait(r"\x1b\[1m\x1b\[[\d;]+m>\x1b\[0m\x1b\[0m "); t.send("/exit\r"); assert t.end() == 0 and "Which one" not in t.text, t.text
    t = Term(CMD, "--version"); assert t.end() == 0 and t.text.strip() == "Oakbloom " + NOW, t.text
    t = Term(CMD, "update"); assert t.end() == 0 and "is the newest version" in t.text, t.text
    # 4. Another model, or none.
    t = Term(CMD, "model"); t.wait("in use"); t.wait("change nothing"); t.send("\r"); assert t.end() == 0; assert "gemma-4-E4B" in model()
    print("ok: a chat, the version, the list of models")
    # 5. A newer release; then one that does not start, and one that is not the file GitHub lists.
    old = core(); release(2, "9.0.0"); t = Term(CMD, "update"); assert t.end() == 0 and "Updated to Oakbloom 9.0.0" in t.text, t.text
    assert core() != old and os.path.exists(ROOT + "/terminal-only") and not os.path.exists(GRID) and "gemma-4-E4B" in model()
    release(3, "9.0.1", breaks=True); t = Term(CMD, "update"); assert t.end(200) == 1 and "9.0.0 was put back" in t.text, t.text
    release(4, "9.0.2"); open(GH + "/4", "ab").write(b"x"); t = Term(CMD, "update"); assert t.end() == 1 and "does not match its checksum" in t.text, t.text
    t = Term(CMD, "version"); t.end(); assert "9.0.0" in t.text
    print("ok: updates through gh, goes back when the new one does not start, refuses a changed file")
    # 6. The window: not without a desktop; with one it is added and the command stays.
    t = Term(CMD, "window"); assert t.end() == 1 and "needs a desktop" in t.text and os.path.exists(ROOT + "/terminal-only")
    open(BIN + "/gjs", "w").write('#!/bin/sh\necho "$@" >> "$HOME/gjs"\n'); os.chmod(BIN + "/gjs", 0o755)
    t = Term("sh", "-c", '"$1" window; sleep 1', "x", CMD, DISPLAY=":99", OAK_NO_AUTO_FULL="1"); assert t.end() == 0, t.text
    assert os.path.exists(GRID) and not os.path.exists(ROOT + "/terminal-only") and "window.js" in open(HOME + "/gjs").read(), t.text
    print("ok: the window can be added later")
    # 7. Installing the terminal part again leaves an Oakbloom with a window as it is; stop and uninstall say how it went.
    os.rename(GH + "/list.json", GH + "/all"); rel[:] = []; release(1, NOW)
    t = Term(*INSTALL); t.wait(r"Which one\?"); t.send("\r"); assert t.end() == 0 and os.path.exists(GRID) and not os.path.exists(ROOT + "/terminal-only"), t.text
    was = core(); t = Term(CMD, "stop"); assert t.end() == 0 and "Oakbloom stopped" in t.text and not alive(was), t.text
    t = Term(CMD, "uninstall"); t.wait(r"Continue\? \[y/N\] "); t.send("y\r"); t.wait("Also remove Your chats"); t.send("y\r")
    while True:
        if t.wait(r"Also remove[^\n]*\[y/N\] |Your Oakbloom folder").group().startswith("Your"): break
        t.send("n\r")
    assert t.end() == 0 and not os.path.exists(CMD) and not os.path.exists(GRID) and not os.path.exists(ROOT + "/app"), t.text
    print("ok: stop and uninstall from the command")
    print("PASSED")
fake = subprocess.Popen([sys.executable, "-B", HERE + "/fake_llama.py", EP], env={**os.environ, **env}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try: main()
finally:
    if os.path.exists(ROOT + "/app/stop.sh"): subprocess.run(["sh", ROOT + "/app/stop.sh"], env=env, stdout=subprocess.DEVNULL)
    fake.terminate(); shutil.rmtree(T, ignore_errors=True)
