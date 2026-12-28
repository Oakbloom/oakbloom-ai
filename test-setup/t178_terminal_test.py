#!/usr/bin/env python3
# 2.178 the "oakbloom" command: a document in the current folder after a yes, "a" for all files there, an added program (MCP),
# -p for scripts, -r and /chats, /think. In a real terminal (a pty); uses t174_terminal_test's stand-ins. Linux, no packages.
import importlib.util, json, os, re, subprocess, sys, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
s = importlib.util.spec_from_file_location("t174", HERE + "/t174_terminal_test.py"); T = importlib.util.module_from_spec(s); s.loader.exec_module(T)
Term, steps, run, HOME, WORK = T.Term, T.steps, T.run, T.HOME, T.WORK
def there(p): return os.path.exists(WORK + "/" + p)
def last(): return [json.loads(l) for l in open(T.T + "/reqs.jsonl") if "pc_tools" in l][-1]
def get(p): return json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:%s%s" % (T.PORT, p), headers={"X-Oak-Key": T.K})))
def chats(): return [get("/api/chats/" + c["id"]) for c in get("/api/chats")]
def plain(s): return re.sub(r"\x1b(\[[?\d;]*[A-Za-z]|\][^\x07]*\x07)", "", s).replace("\r", "")
def main():
    T.up()
    open(WORK + "/AGENTS.md", "w").write("House rule: be brief.\n"); open(WORK + "/notes.txt", "w").write("alpha\nneedle here\n")
    doc = lambda p: ["create_document", {"path": p, "markdown": "# Report\n\nHello from the terminal"}]
    # 1. A document: shown, asked about, saved where the user is, and the path is said. "a" covers the next ones, not commands.
    t = Term(steps(doc("one.docx"), doc("two.pdf"), ["write_file", {"path": "sub/three.txt", "content": "x"}], ["search_files", {"query": "needle"}], ["read_file", {"path": "two.pdf"}], run("touch four")))
    s = t.wait(r"\[y/n/a\] "); assert "Make this file?" in s and WORK + "/one.docx" in s and "Hello from the terminal" in s and "a = yes to every file change in " + WORK in s, s
    assert not there("one.docx"); t.send("a"); s = t.wait(r"\[y/n\] "); assert "touch four" in s and "Make this file" not in s, s
    assert re_saved(s, "one.docx") and re_saved(s, "two.pdf"), s
    assert open(WORK + "/one.docx", "rb").read(2) == b"PK" and open(WORK + "/two.pdf", "rb").read(5) == b"%PDF-" and there("sub/three.txt")
    t.send("n"); t.wait("PC-OK"); l = last(); r = l["results"]
    assert "notes.txt:2: needle here" in r[3] and "Hello from the terminal" in r[4], r; assert "House rule: be brief." in l["system"] and "working in " + WORK in l["system"]
    assert "create_document" in l["pc_tools"], l["pc_tools"]
    # 2. How much it thinks, belongs to the chat.
    # 2.192: the look. An answer's Markdown in small pieces: no signs of it are left. The cursor is there again afterwards.
    t.ask("pc test\n" + json.dumps({"answer": "# My heading\nSome **bold** and `code`:\n\n- first\n  * second\n-5 is a number, #tag a word\n"}))
    s = re.sub(r"\x1b\[[?\d;]*[A-Za-z]", "", t.wait("PC-OK")); a = s[s.rindex("My heading") - 3:].replace("\r", "")
    assert "\nMy heading\nSome bold and code:\n\n\u2022 first\n  \u2022 second\n-5 is a number, #tag a word\n" in a, repr(a)
    t.wait(r" tokens/s|\d+ s"); assert t.all.rfind("\x1b[?25h") > t.all.rfind("\x1b[?25l"), "the cursor stayed hidden"
    t.ask("/think hm"); t.wait("/think less"); t.ask("/think more"); t.wait("Thinking: more"); assert any(c["thinking"] == "more" for c in chats())
    t.ask("/new"); t.wait("A new chat"); t.ask(steps(doc("five.docx"))); s = t.wait(r"\[y/n/a\] "); t.send("n"); t.wait("PC-OK"); assert not there("five.docx"), "yes to all is for one chat"
    # 2.199: the help of a chat is about the chat, the tab has a name, and what the model is told about Oakbloom is about the terminal.
    assert "\x1b]0;Oakbloom - ~/work\x07" in t.all, repr(t.all[:300])
    t.ask("/help"); s = plain(t.wait("oakbloom --help")); assert "/chats " in s and "/model " in s and "Ctrl+C" in s and "oakbloom -c" not in s and max(map(len, s.splitlines())) < 100, s
    t.ask("/model"); s = plain(t.wait("Which one")); assert "best for this computer" in s, s; t.send("\r")
    t.ask(steps(["oakbloom_help", {}])); t.wait("PC-OK"); l = last(); s = l["results"][-1]
    assert "/model" in s and "oakbloom -c" in s and "Tools \u2192" not in s and "bottom left" not in s and "Open button" not in s, s
    assert "```svg" not in l["system"] and "in a terminal" in l["system"] and "Setup" not in l["system"], l["system"]
    # 3. Back to the earlier chat, from the chat and from the command line.
    t.ask("/chats"); s = t.wait("Which one"); assert " 1" in s, s; t.send("1\r"); t.wait("Going on with"); t.ask("/exit"); assert t.end() == 0
    t = Term("-r"); t.wait("Which one"); t.send("9\r"); t.wait("Type a number"); t.wait("Which one"); t.send("2\r"); t.wait("Going on with"); t.ask("/exit"); assert t.end() == 0
    t = Term("-r"); t.wait("Which one"); t.send("\r"); assert t.end() == 0
    # A narrow terminal: nothing is wider than it.
    Term.wide = 60; t = Term("--help"); assert t.end() == 0; Term.wide = 0; s = plain(t.all); assert "oakbloom -c" in s and "oakbloom programs" in s and "/think" not in s and max(map(len, s.splitlines())) < 60, s
    # 4. Only the answer, for scripts: what looks runs, a change is not made, and nothing else is printed.
    p = subprocess.run([T.NODE, T.REPO + "/app/core/terminal.js", "-p", steps(run("uname -s"), run("touch six"), doc("six.docx"))], capture_output=True, text=True, env=T.env, cwd=WORK, timeout=60, stdin=subprocess.DEVNULL)
    assert p.returncode == 0 and p.stdout.startswith("All steps are **done**. PC-OK") and "uname" not in p.stdout and not p.stderr and not there("six") and not there("six.docx"), (p.stdout, p.stderr)
    # 2.201: `oakbloom --help | head -1`: a reader that has enough is no crash.
    p = subprocess.Popen([T.NODE, T.REPO + "/app/core/terminal.js", "--help"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=T.env, cwd=WORK); p.stdout.close()
    e = p.stderr.read(); assert p.wait(30) == 0 and not e, e
    # 5. An added program: listed, asked about in the terminal, removed.
    fake = [T.NODE, HERE + "/fake_mcp.js"]
    t = Term("programs"); t.wait("No programs yet"); assert t.end() == 0
    t = Term("programs", "add", "Nope", "/no/such/program"); t.wait("was not added"); assert t.end() == 1
    t = Term("programs", "add", "Fakecad", *fake); t.wait("Fakecad is added, with 4 tools"); assert t.end() == 0
    t = Term(steps(["fakecad__execute", {"command": "solid.box", "params": {"size": 7}}]) + "\nuse Fakecad"); s = t.wait(r"\[y/n\] "); assert "Allow Fakecad to do this?" in s and "solid.box" in s and '"size": 7' in s, s
    t.send("y"); t.wait("PC-OK"); assert "Created solid.box" in last()["results"][0], last()["results"]; t.ask("/exit"); t.end()
    t = Term("programs"); t.wait("Fakecad"); assert t.end() == 0
    t = Term("programs", "remove", "fakecad"); t.wait("is removed"); assert t.end() == 0
    print("T178 TERMINAL TEST PASSED")
def re_saved(s, name): return "Saved:" in s and WORK + "/" + name in s
T.go(main)
