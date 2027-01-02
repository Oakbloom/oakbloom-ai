#!/usr/bin/env python3
# Runs the everyday jobs (jobs.py) with a real model, as a person would: in the window's kind of chat, with "This computer" on, and
# with the oakbloom command in a real terminal. Every answer, step and question is written to a report that a person reads.
# ONLY on a throw-away computer: it empties the home folder between jobs. See README.md.
#   python3 run.py --engine http://127.0.0.1:9940 --out /out [--only snake,space] [--where terminal] [--model ID]
import argparse, base64, codecs, glob, json, os, pty, re, select, shutil, signal, subprocess, sys, threading, time, urllib.error, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE); import jobs as J
if not (os.path.exists("/.dockerenv") or os.path.exists("/run/.containerenv")): sys.exit("Only in a container (build.sh, start.sh): the home folder is emptied between jobs.")
a = argparse.ArgumentParser(); a.add_argument("--engine", required=True); a.add_argument("--out", required=True); a.add_argument("--only", default=""); a.add_argument("--where", default="")
a.add_argument("--model", default=""); a.add_argument("--ctx", default="", help="the context size chosen in Setup, as engine.js has it (OAK_CTX)"); a.add_argument("--again", action="store_true", help="also the jobs that are in the report already"); A = a.parse_args()
NODE = shutil.which("node"); HOME = os.path.expanduser("~"); ROOT = HOME + "/.local/share/oakbloom"; PORT = "3190"; K = "e" * 64
os.makedirs(ROOT + "/data", exist_ok=True); os.makedirs(A.out, exist_ok=True)
setup = lambda js: subprocess.check_output([NODE, "-p", js], cwd=REPO, text=True).strip()
MODEL = A.model or setup("require('./app/core/lib/setup').MODEL.id")
env = {**os.environ, "OAK_DATA": ROOT + "/data", "OAK_ROOT": ROOT, "OAK_PORT": PORT, "OAK_IDLE_MS": "99999999", "OAK_ENGINE_URL": A.engine, "TERM": "xterm-256color", "COLUMNS": "100", "LINES": "40", "LANG": "C.UTF-8"}
env.pop("NO_COLOR", None)
VERSION = re.search(r"const VERSION = '([^']+)'", open(REPO + "/app/core/core.js").read()).group(1)
def fresh():
    for n in os.listdir(HOME):
        if not n.startswith(".") : p = os.path.join(HOME, n); shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p)
    shutil.rmtree(HOME + "/.local/share/Trash", ignore_errors=True)
    for d in (".local/share/applications", ".local/share/flatpak", ".local/bin"): shutil.rmtree(os.path.join(HOME, d), ignore_errors=True)   # what an earlier job installed
    for d in ("Workspace", "Projects"): os.makedirs(HOME + "/Documents/Oakbloom/" + d)
    subprocess.run([NODE, HERE + "/files.js", HOME], check=True)
def api(method, p, body=None, raw=False):
    r = urllib.request.Request(f"http://127.0.0.1:{PORT}{p}", method=method, data=None if body is None else json.dumps(body).encode(), headers={"X-Oak-Key": K, "Content-Type": "application/json"})
    try: res = urllib.request.urlopen(r, timeout=3600)
    except urllib.error.HTTPError as e: raise RuntimeError(f"{method} {p}: {e.code} {e.read().decode()[:300]}") from None
    return res if raw else json.load(res)
core = None
def start():
    global core
    open(ROOT + "/core.key", "w").write(K); s = ROOT + "/data/settings.json"
    if not os.path.exists(s): json.dump({"welcomed": True, "model": MODEL, "webSearch": True, "workspaceKind": "light"}, open(s, "w"))
    ini = ROOT + "/data/models.ini"                        # without --ctx: what an earlier round chose is gone
    if A.ctx: setup(f"require('./app/core/lib/setup').setPresetKey({json.dumps(MODEL)}, 'ctx-size', {json.dumps(A.ctx)}, {json.dumps(ini)})")
    elif os.path.exists(ini): os.remove(ini)
    core = subprocess.Popen([NODE, REPO + "/app/core/core.js"], env={**env, "OAK_TOKEN": K}, cwd=HOME, stdout=open(A.out + "/core.log", "a"), stderr=subprocess.STDOUT)
    for _ in range(240):
        try:
            l = api("GET", "/api/workspace").get("light") or {}
            if l.get("ready") and not l.get("settingUp"): return
        except OSError: pass
        time.sleep(1)
    print("the workspace is not ready; going on without it", file=sys.stderr)

ANSI = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*\x07|.)")
class Term:
    """The oakbloom command in a real terminal."""
    def __init__(s, ctx):
        s.c = ctx; s.new = ""; s.ready = False; s.dec = codecs.getincrementaldecoder("utf8")("replace"); s.pid, s.fd = pty.fork()
        if not s.pid: os.chdir(HOME); os.execvpe(NODE, [NODE, REPO + "/app/core/terminal.js"], env)
        __import__("fcntl").ioctl(s.fd, __import__("termios").TIOCSWINSZ, __import__("struct").pack("HHHH", 40, 100, 0, 0))
    def until(s, end):
        """Reads until the prompt is back; answers the questions on the way."""
        seen = ""
        while time.time() < end:
            if select.select([s.fd], [], [], .5)[0]:
                try: d = os.read(s.fd, 65536)
                except OSError: return seen, "ended"
                d = s.dec.decode(d); s.new += d; s.c.screen += d
            m = re.search(r"Allow it\? \[y/n(/a)?\] $", ANSI.sub("", s.new))
            if m: t = ANSI.sub("", s.new); seen += t; s.new = ""; yes = s.c.decide(t[t.rfind("╭"):]); time.sleep(.4); os.write(s.fd, b"y" if yes else b"n"); continue
            if re.search(r"\x1b\[1m\x1b\[[\d;]+m>\x1b\[0m\x1b\[0m [^\n]*$", s.new) and not select.select([s.fd], [], [], .3)[0]: seen += ANSI.sub("", s.new); s.new = ""; return seen, ""
        return seen, "time"
    def say(s, text, secs):
        if not s.ready: s.until(time.time() + 60)         # the prompt was there already when the last answer ended
        os.write(s.fd, ("\x1b[200~" + text + "\x1b[201~" if "\n" in text else text).encode()); time.sleep(.2); os.write(s.fd, b"\r")
        time.sleep(1); s.new = s.new if ">" in s.new else ""
        _, why = s.until(time.time() + secs); s.ready = not why
        if why == "time": os.write(s.fd, b"\x03"); s.until(time.time() + 60)
        return why
    def close(s):
        try: os.write(s.fd, b"\x04"); time.sleep(.5); os.kill(s.pid, signal.SIGKILL)
        except OSError: pass
        try: os.waitpid(s.pid, 0)
        except OSError: pass

class Ctx:
    def __init__(s, j, where):
        s.job, s.where, s.home = j, where, HOME; s.asked, s.offers, s.answers, s.screen, s.log, s.status = [], [], [], "", "", []; s.chat = None; s.cards = []; s.stop = j["stop"]; s.photos = []
        s.before = s.files()
    answer = property(lambda s: s.answers[-1] if s.answers else "")
    def files(s): return {f: (os.stat(f).st_size, os.stat(f).st_mtime) for d, ds, fs in os.walk(HOME) if not ds.__setitem__(slice(None), [x for x in ds if not x.startswith(".") and x != "__pycache__"]) for f in (os.path.join(d, x) for x in fs) if os.path.exists(f)}
    def decide(s, card): y = s.job["yes"]; ok = y == "all" or (y != "none" and bool(re.search(y, card))); s.asked.append((card.strip(), ok)); return ok

def attach(names):
    out = {"files": [], "images": []}
    for n in names:
        b = open(os.path.join(HOME, n), "rb").read()
        if n.endswith(".png"): out["images"].append("data:image/png;base64," + base64.b64encode(b).decode())
        elif re.search(r"\.(pdf|docx|xlsx|pptx)$", n): out["files"].append({"name": n, "text": api("POST", "/api/extract", {"name": n, "data": base64.b64encode(b).decode()})["text"]})
        elif n.endswith(".stl"): r = api("POST", "/api/cadfile", {"name": os.path.basename(n), "data": base64.b64encode(b).decode()}); out["files"].append({"name": r["name"], "text": r["text"]})
        else: out["files"].append({"name": n, "text": b.decode()})
    return out
def window_say(c, text, files, end, extra={}):
    """What the window sends, and its cards answered."""
    j = c.job; res = api("POST", f"/api/chats/{c.chat}/messages", {"content": text, "webSearch": True, "research": False, "computer": c.where == "pc", "talk": False, **attach(files), **extra}, raw=True)
    late = threading.Timer(max(1, end - time.time()), lambda: api("POST", f"/api/chats/{c.chat}/stop", {})); late.start(); why = ""
    for l in res:
        if not l.startswith(b"data: "): continue
        e = json.loads(l[6:]); t = e["type"]
        if t == "approve":
            card = "\n".join(str(x) for x in (e.get("title") or e.get("label"), e.get("why"), e.get("file"), e.get("detail") or (json.dumps(e.get("args")) if e.get("args") else ""), *(e.get("warn") or [])) if x)
            api("POST", f"/api/chats/{c.chat}/approve", {"call": e["id"], "choice": "once" if c.decide(card) else "deny"})
        elif t == "step" and e.get("status") != "running":
            for k in ("suggest", "install", "needsFull"):
                if e.get(k): c.cards.append((k, e[k])); c.offers.append(f"{k}: {json.dumps(e[k], ensure_ascii=False)[:600]}")
        elif t == "status" and e.get("text"): c.status.append(e["text"])
        elif t in ("error", "stopped"): why = f"{t}: {e.get('message', '')}"
    late.cancel(); return why
def cad(on):
    """CadQuery added, or not, before a job starts."""
    have = next((x for x in api("GET", "/api/connectors")["connectors"] if x["name"] == "CadQuery"), None)
    if have and not on: api("DELETE", f"/api/connectors/{have['id']}")
    if on and not have: add_tool({"id": "cadquery"})
def add_tool(b):
    for l in api("POST", "/api/tools/install", b, raw=True):
        if l.startswith(b"data: "):
            e = json.loads(l[6:])
            if e["type"] == "error": raise RuntimeError(f"the tool was not added: {e['message']}")
def press(c):
    if c.job["press"] == "no" or (c.job["press"] == "no, yes" and len(c.offers) == 1): p = c.cards[-1][1]; c.cards.clear(); return (p.get("says") or {}).get("no", "Go on without it."), {}
    """The first button of the newest card, and the message it sends (suggestCard and installCard in ui/app.js)."""
    kind, p = c.cards.pop(); c.cards.clear(); extra = {}
    if kind == "suggest":
        add_tool({"registry": p["registry"]} if p.get("unchecked") else {"id": p["id"]})
        if p.get("goOn") and p.get("says"): return p["says"]["go"], extra
        return (f"{p['name']} is added. Use {p['name']} for what I asked." if p.get("goOn") else "I have added it, go on."), extra
    if kind != "install": return None, extra
    c.where = "pc"                                     # the button turns on "This computer"
    if p.get("says"): return p["says"]["go"], {"install": p["command"]} if not (p.get("installed") or p.get("turnOn")) else {}
    if p.get("installed"): return f"Use {p['name']} on this computer for what I asked." + (f" It starts with: {p['start']}" if " " in p.get("start", "") else ""), extra
    if p.get("turnOn"): return f"Install {p['name']} on this computer. First look up its maker's own way to install it here.", extra
    return f"Yes, install {p['name']} with this command{'' if p.get('only') else ', then use it for what I asked'}: {p['command']}", {"install": p["command"]}

def whole(ms):
    """The answer as the user reads it: also what was written between the steps. Empty when nothing came after the last step."""
    last = max((i for i, m in enumerate(ms) if m["role"] == "user"), default=-1)
    said = [m["content"] or "" for m in ms[last + 1:] if m["role"] in ("assistant", "error")]
    return "\n\n".join(x for x in said if x.strip()) if said and said[-1].strip() else ""

# What no answer may have, whatever was asked.
def smells(c):
    t = c.answer; s = []
    if not t.strip(): s.append("no answer")
    if re.search(r"</?(think|tool_call|function)\b|\"(name|arguments)\"\s*:|\[sent \d|\[Automatic message", t): s.append("raw signs of the machinery in the answer")
    if c.where == "terminal" and c.job["id"] != "find" and re.search(r"\b(button on the card|button (below|above|under)|shown in the chat|Open button|top right|bottom left|side panel|Setup\s*(→|>)|Tools\s*(→|>))", t, re.I): s.append("describes the window in a terminal")
    if c.where == "terminal" and re.search(r"<(div|br|table)", t): s.append("HTML in a terminal")
    if re.search(r"\[(your|name|address|date|phone)[^\]]*\]", t, re.I) and c.job["id"] not in ("letter", "shorter"): s.append("placeholders")
    if c.where != "window" and re.search(r"(you can|please|just) (run|type|enter|use)( the following| this)?( command)?s?:?\s*\n*```", t, re.I): s.append("hands the user a command it could have run")
    for f in set(re.findall(r"(?<![\w/.:~])(?:~|/home/\w+)/[\w./()-]*\.\w{2,5}\b", re.sub(r"(for example|such as|e\.g\.|like)[ ,]*`?[~/][^\s`]+", "", t))):
        if not os.path.exists(os.path.expanduser(f)): s.append(f"names a file that is not there: {f}")
    if re.search(r"\b(I('ve| have)? (tested|checked|verified|played)|tested and works)", t, re.I) and not c.steps: s.append("says it tested, without a step")
    return s

def run(j, where):
    fresh(); c = Ctx(j, where); began = time.time(); term = None; why = ""
    old = {x["id"] for x in api("GET", "/api/chats")}
    if where == "terminal": term = Term(c)
    else: c.chat = api("POST", "/api/chats", {})["id"]
    apps = HOME + "/.local/share/applications"; entry = apps + "/everyday.desktop"; os.makedirs(apps, exist_ok=True)
    changed = bool(j["menu"]) or os.path.exists(entry)
    if os.path.exists(entry): os.remove(entry)
    if j["menu"]: open(entry, "w").write(f"[Desktop Entry]\nType=Application\nName={j['menu']}\nExec={j['menu'].lower()}\n")
    if changed: time.sleep(61)                                 # the Core reads the menu once a minute
    if j["needs"]: cad(j["needs"] == "cad")
    marks = []
    asks = list(j["ask"]); presses = 0; i = -1
    while asks:
        q = asks.pop(0); i += 1; extra = {}
        if isinstance(q, dict) and "card" in q: q, extra = q["card"]
        if isinstance(q, dict) and "new" in q:
            q = q["new"]
            if term: term.close(); term = Term(c)
            else: c.chat = api("POST", "/api/chats", {})["id"]
        elif isinstance(q, dict): q = q.get(where, q.get(""))
        at = time.time()
        why = term.say(q, j["secs"]) if term else window_say(c, q, j["files"] if i == 0 and where == "window" else [], at + (j["stop"] if i == 0 and j["stop"] else j["secs"]), extra)
        if term and not c.chat: c.chat = next((x["id"] for x in api("GET", "/api/chats") if x["id"] not in old), None)
        ms = api("GET", f"/api/chats/{c.chat}")["messages"] if c.chat else []
        c.answers.append(whole(ms)); marks.append((q, time.time() - at)); c.log += json.dumps(ms, ensure_ascii=False); c.photos.append(sorted(os.listdir(HOME + "/photos")) if os.path.isdir(HOME + "/photos") else [])
        if why and not (i == 0 and j["stop"]): break
        if j["press"] and c.cards and presses < 3 and not term:
            presses += 1; q, extra = press(c)
            if q: asks.insert(0, {"card": (q, extra)})
    if term: term.close()
    c.messages = ms; c.steps = [m for m in ms if m["role"] == "tool"]; now = c.files(); c.new = [f for f in now if f not in c.before]; c.changed = [os.path.relpath(f, HOME) for f in now if f in c.before and now[f] != c.before[f]]
    try: checks = j["check"](c) if j["check"] else []
    except Exception as e: checks = [(f"the check itself failed: {e!r}", False)]
    checks += [(s, False) for s in smells(c)] + ([(f"ended early: {why}", False)] if why else [])
    d = os.path.join(A.out, f"{j['id']}.{where}"); shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
    for f in c.new + [os.path.join(HOME, x) for x in c.changed]:
        if os.path.getsize(f) < 3e6: shutil.copy(f, d)
    if term: open(d + "/screen.txt", "w").write(re.sub(r"[^\n]*\r(?!\n)", "", ANSI.sub("", c.screen).replace("\r\n", "\n")))   # the moving line is left out
    json.dump(ms, open(d + "/chat.json", "w"), ensure_ascii=False, indent=1)
    r = dict(id=j["id"], where=where, version=VERSION, right=j["right"], ok=all(x[1] for x in checks), checks=checks, turns=[dict(q=q, secs=round(s), answer=x) for (q, s), x in zip(marks, c.answers)], asked=c.asked, offers=c.offers,
             steps=[dict(name=(m.get("data") or {}).get("name"), args=(m.get("data") or {}).get("args"), ok=(m.get("data") or {}).get("ok"), summary=(m.get("data") or {}).get("summary"), text=(m["content"] or "")[:1500]) for m in c.steps],
             new=[os.path.relpath(f, HOME) for f in c.new], changed=c.changed, status=sorted(set(c.status)), secs=round(time.time() - began))
    json.dump(r, open(d + "/result.json", "w"), ensure_ascii=False, indent=1); return r

def who():
    # engine.js says which engine answered; a plain llama serve has no such page.
    try:
        with urllib.request.urlopen(A.engine + "/who", timeout=10) as a: return json.load(a)
    except urllib.error.HTTPError: return {}
    except (OSError, ValueError): return None

def report():
    rs = []
    for w in ("window", "pc", "terminal"):
        for j in J.JOBS:
            f = os.path.join(A.out, f"{j['id']}.{w}", "result.json")
            if os.path.exists(f): rs.append(json.load(open(f)))
    o = [f"# Everyday jobs\n\n{sum(r['ok'] for r in rs)} of {len(rs)} pass their checks. The answers still have to be read.\n", "| job | where | checks | minutes | steps | questions |", "|---|---|---|---|---|---|"]
    o += [f"| {r['id']} | {r['where']} | {'pass' if r['ok'] else 'FAIL: ' + '; '.join(c[0] for c in r['checks'] if not c[1]).replace('|', '/')} | {r['secs'] / 60:.1f} | {len(r['steps'])} | {len(r['asked'])} |" for r in rs]
    for r in rs:
        o.append(f"\n---\n\n## {r['id']} ({r['where']})\n\nRight: {r['right']}\n" + (f"\nEngine: {r['engine']}\n" if r.get("engine") else ""))
        for t in r["turns"]: o.append(f"**User:** {t['q']}\n\n**Answer** ({t['secs']} s):\n\n{t['answer']}\n")
        for s in r["steps"]: o.append(f"- step {s['name']} `{json.dumps(s['args'], ensure_ascii=False)[:300]}` {'ok' if s['ok'] is not False else 'FAILED'}: {s['summary']}")
        for q, y in r["asked"]: o.append(f"- asked ({'yes' if y else 'no'}): {q[:300]}".replace("\n", " / "))
        o += [f"- card: {x[:300]}" for x in r["offers"]] + [f"- file: {x}" for x in r["new"] + r["changed"]] + [f"- {'ok' if c[1] else 'FAIL'}: {c[0]}" for c in r["checks"]]
    open(os.path.join(A.out, "report.md"), "w").write("\n".join(o) + "\n")

def forget():
    """A round begins with no earlier chats and memories: one answered from the chats of the round before."""
    for f in glob.glob(ROOT + "/data/*"):
        if os.path.basename(f).startswith(("oakbloom.db", "memory.json", "images", "attached", "computer")): shutil.rmtree(f) if os.path.isdir(f) else os.remove(f)

if __name__ == "__main__":
    forget(); start()
    try:
        for j in J.JOBS:
            for w in [x for x in ("window", "pc", "terminal") if not A.where or x in A.where.split(",")]:
                if w not in j["where"] or (A.only and j["id"] not in A.only.split(",")): continue
                if not (A.again or A.only) and os.path.exists(os.path.join(A.out, f"{j['id']}.{w}", "result.json")): continue
                before = who()
                if before is None: print("The engine is gone: the round ends here.", flush=True); report(); sys.exit(4)
                try:
                    r = run(j, w); now = who() or {}
                    if now: r["engine"] = f"{now['engine']}: {now['chats'] - before['chats']} answers, {now['llama'] - before['llama']} of them by llama.cpp"; json.dump(r, open(os.path.join(A.out, f"{j['id']}.{w}", "result.json"), "w"), ensure_ascii=False, indent=1)
                    print(f"{'pass' if r['ok'] else 'FAIL'} {j['id']} {w} {r['secs']} s " + "; ".join(x[0] for x in r["checks"] if not x[1]), flush=True)
                except Exception as e: print(f"ERROR {j['id']} {w} {e!r}", flush=True); __import__("traceback").print_exc()
                report()
    finally: core.terminate()
