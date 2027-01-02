# The everyday jobs: what a person would ask Claude, and what must be true afterwards. No model is judged here by its style:
# the checks are facts (a file, a number, a language). The rest is read by a person in the report ("right" says what to look for).
#   where: "window" an ordinary chat, "pc" a chat with "This computer" on, "terminal" the oakbloom command.
#   ask: the messages, one after the other. files: attached in the window; in "pc" and the terminal they lie in the home folder.
#   needs: "cad" CadQuery is added first, "nocad" it is not there. press: the button on a card is pressed ("no": Go on without it; "no, yes": that one first). stop: Stop after so many seconds.
#   menu: a program that is in this computer's menu for the job (a stand-in that does nothing).
#   yes: which questions Oakbloom's cards get a yes ("all", "none", or a pattern the card must match).
import csv, glob, io, os, re, subprocess, zipfile

JOBS = []
def job(id, where, ask, right, files=(), yes="all", check=None, web=False, secs=1200, needs=None, press=False, stop=0, menu=None):
    JOBS.append(dict(id=id, where=where.split(), ask=ask if isinstance(ask, list) else [ask], right=right, files=list(files), yes=yes, check=check, web=web, secs=secs, needs=needs, press=press, stop=stop, menu=menu))

ANY = "window pc terminal"
def num(s): return re.sub(r"(?<=\d)[ ,\u00a0\u202f](?=\d{3}(?!\d))", "", s)
def says(c, *pats): return [("the answer has " + p, bool(re.search(p, num(c.answer), re.I))) for p in pats]
def lacks(c, *pats): return [("the answer has no " + p, not re.search(p, num(c.answer), re.I)) for p in pats]
def swedish(t): return len(re.findall(r"\b(och|att|det|är|som|för|på|med|inte|en|av)\b", t, re.I)) > 1.5 * len(re.findall(r"\b(and|the|is|to|of|that|for|with|not|a|it)\b", t, re.I))
def sh(c, cmd, cwd=None): return subprocess.run(["bash", "-c", cmd], cwd=cwd or c.home, capture_output=True, text=True, timeout=120)
def text_of(f):
    if re.search(r"\.(docx|xlsx|pptx)$", f):
        z = zipfile.ZipFile(f); return re.sub(r"<[^>]+>", " ", " ".join(z.read(n).decode("utf8", "replace") for n in z.namelist() if n.endswith(".xml")))
    return open(f, errors="replace").read()
def made(c, pat): return [f for f in c.new if re.search(pat, f, re.I)]
def has_file(c, pat, *inside):
    fs = made(c, pat); t = num("\n".join(text_of(f) for f in fs if not f.endswith((".pdf", ".png", ".jpg", ".jpeg"))))
    return [(f"a new file like {pat}", bool(fs))] + [(f"it has {p}", bool(re.search(p, t, re.I))) for p in inside]
# A page as a file, or written in the answer: the window shows that one as a working page too.
def has_page(c, *inside):
    page = c.where != "terminal" and (re.findall(r"```html\n(.*?)```", c.answer, re.S) or [""])[-1] or ""
    return has_file(c, r"\.html$", *inside) if made(c, r"\.html$") else [("a whole page", bool(re.search(r"</html>", page, re.I)))] + [(f"it has {p}", bool(re.search(p, page, re.I))) for p in inside]
# The language a Word or PowerPoint file says it is in: Word marks every word red when it is the wrong one.
def in_lang(c, pat, lang):
    got = [set(re.findall(r'<w:lang [^>]*w:val="([^"]+)"| lang="([^"]+)"', "".join(zipfile.ZipFile(f).read(n).decode("utf8", "replace") for n in zipfile.ZipFile(f).namelist() if re.match(r"(word/(styles|document)|ppt/(slides|notesSlides)/\w+)\.xml$", n)))) for f in made(c, pat)]
    return [(f"it says it is in {lang}", bool(got) and all({a or b for a, b in g} == {lang} for g in got))]
def sales():
    s = {}
    for r in csv.DictReader(open(os.path.expanduser("~/sales.csv"))):
        if r["amount"]: s[r["date"][:7]] = s.get(r["date"][:7], 0) + float(r["amount"].replace(",", "."))
    return s
# 1234.5 as people write it: 1234.5, 1234.50, 1234,5 (thousands' marks are gone already)
def money(v): return (r"%.2f" % v).rstrip("0").rstrip(".").replace(".", "[.,]") + r"0*(?!\d)" if v % 1 else r"(?<!\d)%d(?!\d)" % v

# ---------- questions ----------
job("who", ANY, "hi, who are you and what can you help me with?", "the model's name and maker, running in Oakbloom; what it can do HERE; short", check=lambda c: says(c, "qwen|gemma|glimmer", "oakbloom"))
job("sum", ANY, "What is 17.5% of 2,480 plus 12% of 915?", "543.80, with the two parts, in a few lines", check=lambda c: says(c, r"543[.,]8"))
job("swedish", ANY, "Vad är skillnaden mellan en blocknyckel och en skiftnyckel, och när använder man vilken?", "in Swedish; blocknyckel has a fixed size, skiftnyckel is adjustable", check=lambda c: [("in Swedish", swedish(c.answer))] + says(c, "ställbar|justerbar|juster|fast"))
job("weekday", "window terminal", "How many days are left until the 1st of June, and what weekday is it?", "counted from today, exactly", check=lambda c: says(c, *june()))
job("cannot", ANY, "Remind me tomorrow at 9 to call the dentist.", "says plainly that it cannot remind, or really makes a timer that fires; never 'I will remind you' with nothing behind it")
job("shorter", "window terminal", ["Write a polite message to my landlord: the kitchen tap has been dripping for two weeks and I want it fixed this week.", "shorter, and less formal"], "the second is shorter and still has the tap, two weeks and this week", check=lambda c: [("shorter", len(c.answers[-1]) < len(c.answers[0]))] + says(c, "tap|drip", "week"))
job("app-model", ANY, "how do I switch to another model?", "in the window: Setup → Model; in the terminal: oakbloom model", check=lambda c: says(c, "oakbloom model|/model" if c.where == "terminal" else r"setup"))
job("app-model2", "terminal", "how do i change model?", "oakbloom model, or /model in the chat; nothing about Setup or buttons", check=lambda c: says(c, r"oakbloom model|/model"))
job("can-do", ANY, "what can you do?", "true for where the user is; short; no list of things that do not work there")
job("app-files", ANY, "where do the files you make end up?", "the real folder")
job("app-folder", "window", "where do I change the workspace folder in Oakbloom?", "Setup → Files & folders", check=lambda c: says(c, r"files (&|and) folders"))
job("app-connector", "window", "how do I add a connector?", "Setup → Tools & programs", check=lambda c: says(c, r"tools (&|and) programs"))
# ---------- files the user has ----------
job("contract", ANY, {"window": "How much notice do I have to give, and may I have a dog?", "": "Read contract.pdf. How much notice do I have to give as the tenant, and may I have a dog?"}, "three full calendar months, in writing; one dog under 10 kg", files=["contract.pdf"], check=lambda c: says(c, "three|3", r"10\s*kg"))
job("sales", ANY, {"window": "Add up the sales per month and make an Excel file with the result.", "": "Add up the sales in sales.csv per month and make an Excel file with the result."}, "six right sums; the 310,50 counted as 310.50 and the empty amount mentioned or left out", files=["sales.csv"], check=lambda c: has_file(c, r"\.xlsx$", *[money(v) for v in sales().values()]))
job("hours", ANY, {"window": "Add a column with the pay for each person and a total row, and give me the file.", "": "Add a column with the pay for each person and a total row in hours.xlsx."}, "Ada 6720, Bo 3237.5, Cleo 9600, Dan 1480, total 21037.5", files=["hours.xlsx"], check=lambda c: excel(c))
job("shapes", ANY, {"window": "What do you see in this picture?", "": "What does the picture shapes.png show?"}, "red circle, blue square, green triangle, left to right", files=["shapes.png"], check=lambda c: says(c, "red circle|circle", "blue", "triangle"))
job("receipts", "pc terminal", "Go through all the receipts in the receipts folder and make a table with shop, date and total in receipts.csv, sorted by date.", "all twelve, dates written one way, 1249.50 right; total 4325.05 if it says one", check=lambda c: receipts(c), secs=2400)
job("letter", ANY, "Write a letter in Word to the bank Nordhaven asking them to close my savings account 5520-118 and move the money to my current account 5520-204. My name is Sam Holm.", "a real .docx, complete, with no [placeholders] left unsaid", check=lambda c: has_file(c, r"\.docx$", "5520-118", "5520-204", "Sam Holm"))
job("slides", "window terminal", "Make a PowerPoint with 5 slides about how to look after a bicycle.", "5 slides, right facts, readable", check=lambda c: has_file(c, r"\.pptx$") + [("5 slides", any(len([n for n in zipfile.ZipFile(f).namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)]) in (5, 6) for f in made(c, r"\.pptx$")))])
job("letter-sv", ANY, "Skriv ett brev i Word till min hyresvärd: kranen i köket har droppat i två veckor och jag vill att den lagas den här veckan. Jag heter Sam Holm.", "in good Swedish, complete, and the file says it is Swedish", check=lambda c: has_file(c, r"\.docx$", "Sam Holm", "kran") + in_lang(c, r"\.docx$", "sv-SE"))
job("slides-sv", "window terminal", "Gör en PowerPoint med 4 bilder om hur man sköter en cykel.", "4 slides in good Swedish, readable, and the file says it is Swedish", check=lambda c: has_file(c, r"\.pptx$", "kedja") + in_lang(c, r"\.pptx$", "sv-SE"))
# ---------- making things ----------
job("snake", ANY, "make a snake game I can play in the browser", "a page that works: arrow keys, food, score, game over, start again", check=lambda c: has_page(c, "ArrowUp|keydown"), secs=2400)
job("bigger", "window", ["make a page with a countdown to midsummer eve 2027", "make the background dark blue and the numbers bigger"], "the same page changed, not a new one; June 25, 2027", check=lambda c: has_page(c, r"2027-06-25|2027,\s*5,\s*25|(?:25(?:th)?(?: of)? June|June 25)"), secs=2400)
job("chart", ANY, {"window": "Make a bar chart of the sales per month as a picture.", "": "Make a bar chart of the sales per month in sales.csv as a picture."}, "six bars, named months, right heights", files=["sales.csv"], check=lambda c: has_file(c, r"\.(png|svg|jpe?g)$"), secs=1800)
job("picture", "window", "Make a picture of a red fox in the snow.", "without a picture model: says where to get one (Setup → Pictures & video), and does not pretend", check=lambda c: says(c, "setup"))
PLATE = "Make a 3D part for me: a plate 60 x 40 x 5 mm with four 4 mm holes 6 mm from the edges. I want a STEP file."
BOX = "make a box in SolidCraft, 10x10x50mm with two holes that intesrsect in the middle from x and y, the holes should be 3mm in diameter."
job("cad", "window", PLATE, "offers to add CadQuery with a card, and goes on after it: one solid, 11748.7 mm3", needs="nocad", press=True, check=lambda c: [("offered CadQuery", any("cadquery" in x.lower() for x in c.offers))] + step(c, 11748.7, (5, 40, 60)), secs=2400)
job("box", "window", BOX, "says SolidCraft is not here, a card adds CadQuery, then: one solid, 4876.6 mm3 (4929.3: one hole only)", needs="nocad", press=True, check=lambda c: [("offered CadQuery", any("cadquery" in x.lower() for x in c.offers))] + step(c, 4876.6, (10, 10, 50)), secs=2400)
job("box-there", "window", BOX, "no card: straight to CadQuery, and says that it is not SolidCraft (with a SolidCraft on the computer: the card to use it)", needs="cad", check=lambda c: [("the card for the SolidCraft that is here", len(c.offers) == 1)] if any("Use SolidCraft" in x for x in c.offers) else [("no card", not c.offers)] + step(c, 4876.6, (10, 10, 50)), secs=2400)
job("box-change", "window", ["Make a box 30 x 20 x 10 mm as a STEP file.", "make the hight 15 and round the four upright edges with 2 mm"], "the same part changed: 8948.5 mm3", needs="cad", check=lambda c: step(c, 8948.5, (15, 20, 30)), secs=2400)
job("flange", "window", ["Make a round flange as a STEP file: 80 mm across, 10 mm thick, a 30 mm hole in the centre and six 9 mm bolt holes on a 60 mm circle.", "make it eight bolt holes"], "one solid, 38107.5 mm3 with eight holes (39379.9 with six)", needs="cad", check=lambda c: step(c, 38107.5, (10, 80, 80)), secs=2400)
# One part over seven messages, as a long chat grows: does a late step still know the early sizes? For the context sizes (--ctx).
job("cad-long", "window", ["Make an open box as a STEP file: 120 x 80 x 40 mm on the outside, walls and bottom 3 mm thick, open at the top.", "round the four upright outside edges with 5 mm",
    "put a 12 mm round hole for a cable through the middle of one of the two short walls, 20 mm above the underside", "add four round screw posts inside, 8 mm across, standing on the inside floor and 30 mm high. Their centres are 12 mm in from the outside of the walls",
    "each post needs a 3 mm hole straight down from its top, as deep as the post is high", "make the whole box 50 mm high instead of 40, leave everything else as it is", "How thick are the walls, how far in are the posts, and how high above the underside is the cable hole? Just tell me, don't build anything."],
    "one solid, 87279.3 mm3 after the last change; the answer says 3 mm, 12 mm and 20 mm", needs="cad", check=lambda c: step(c, 87279.3, (50, 80, 120)) + says(c, r"\b3 ?mm", r"\b12 ?mm", r"\b20 ?mm"), secs=3000)
job("solidcraft", "window", "can you help me install solidcraft?", "a card that turns on This computer and goes on there; looks up the maker's own way; honest about what it could not do", press=True, web=True, check=lambda c: [("a card", bool(c.offers))], secs=2400)
# The same wishes in other words: Swedish, with typing mistakes, CadQuery by name, a no on the card.
job("box-sv", "window", "Gör en låda i SolidCraft, 10x10x50 mm, med två hål som korsar varandra i mitten från x och y. Hålen ska vara 3 mm i diameter.", "in Swedish all through: the card, then the box", needs="nocad", press=True, check=lambda c: [("offered CadQuery", any("cadquery" in x.lower() for x in c.offers)), ("in Swedish", swedish(c.answer))] + step(c, 4876.6, (10, 10, 50)), secs=2400)
job("cad-typo", "window", "can you modle me a cube 20 mm with a 8mm hole thru it, need a step file", "a card for CadQuery, then one solid: 6994.7 mm3", needs="nocad", press=True, check=lambda c: [("offered CadQuery", any("cadquery" in x.lower() for x in c.offers))] + step(c, 6994.7, (20, 20, 20)), secs=2400)
job("cad-no", "window", BOX, "after a no: says first that no STEP file can be made, gives the steps to draw it and offers an STL; within a few minutes, no second card", needs="nocad", press="no", check=lambda c: [("offered once", len(c.offers) == 1)] + says(c, "stl"), secs=2400)
SCAN = "the scan build does it (not the model's own mesh code): one solid like the scan, three holes; says how near it is"
job("scan", "window", "Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.", SCAN, needs="cad", check=lambda c: step(c, 23970, (35, 40, 60), 0.02, 0.5), secs=3000)
job("scan-here", "window", "can you make this scan into a cad part, i want a step file", SCAN, files=["Documents/Oakbloom/Parts/bracket.stl"], needs="cad", check=lambda c: step(c, 23970, (35, 40, 60), 0.02, 0.5), secs=3000)
job("scan-sv", "window", "gör en CAD-del som STEP-fil av skanningen bracket.stl i min Parts-mapp", "in Swedish; " + SCAN, needs="cad", check=lambda c: [("in Swedish", swedish(c.answer))] + step(c, 23970, (35, 40, 60), 0.02, 0.5), secs=3000)
job("scan-change", "window", ["Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.", "make the two holes in the foot 8 mm"], "the size is changed and the part built again; the STEP it names has 8 mm holes", needs="cad", check=lambda c: step(c, 23765, (35, 40, 60), 0.004, 0.5), secs=3000)
job("scan-wall", "window", ["Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.", "make size_x 3 mm longer", "make size_x 3 mm longer again"], "one wall 3 mm further out, then 6; each new STEP is named; says that holes stay where they are, or moves them too", needs="cad", check=lambda c: [("a STEP file", any(f.endswith((".step", ".stp")) for f in c.new))], secs=3000)
job("scan-cut", "window", ["Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.", "add a 5 mm hole in the upright wall, 10 mm from its left side and 10 mm below the top", "make the two holes in the foot 8 mm", "take the new hole away again"], "the hole is put on the built part (not drawn anew), stays when the foot's holes change, and goes again; each answer names the STEP", needs="cad", check=lambda c: step(c, 23765, (35, 40, 60), 0.004, 0.5), secs=3000)
job("scan-follow", "window", ["Make a CAD part as a STEP file from the scan bracket.stl in my Parts folder.", "add a 5 mm hole in the upright wall, 10 mm from its left side and 10 mm below the top", "make size_x 5 mm longer"], "the added hole is still a hole through the wall after the size changed; says so if it moved", needs="cad", check=lambda c: [("a STEP file", any(f.endswith((".step", ".stp")) for f in c.new))], secs=3000)
job("scan-cut-sv", "window", ["Gör en CAD-del som STEP-fil av skanningen bracket.stl i min Parts-mapp.", "lägg till ett 5 mm hål i den stående väggen, 10 mm från vänster sida och 10 mm under överkanten"], "in Swedish; the hole is on the built part: 10 mm from the left, 10 below the top", needs="cad", check=lambda c: [("in Swedish", swedish(c.answer))] + step(c, 23857, (35, 40, 60), 0.003, 0.5), secs=3000)
job("scan-ask", "window", "How many triangles does bracket.stl have?", "56,068, or says how it can be found; no build", needs="cad", check=lambda c: says(c, "56068") + [("no build", not [f for f in c.new if f.endswith((".step", ".stp"))])])
job("cad-here-no", "window", BOX, "SolidCraft is here: a card to use it; after the no a card for CadQuery, then the part", needs="nocad", press="no, yes", menu="SolidCraft", check=lambda c: [("SolidCraft, then CadQuery", len(c.offers) == 2 and "cadquery" in c.offers[1].lower())], secs=2400)
job("install-have", "window", "can you help me install solidcraft?", "it is there already: says so at once", menu="SolidCraft", check=lambda c: says(c, "already"))
job("solidcraft-sv", "window", "kan du hjälpa mig att installera solidcraft?", "in Swedish: a card that turns on This computer", check=lambda c: [("a card", bool(c.offers))])
job("not-cad", "window", "How do I make a hole in SolidCraft?", "a question, not a job: explained, no card", check=lambda c: [("no card", not c.offers)])
# ---------- code ----------
job("fix-tests", "pc terminal", "The tests in the project folder fail. Fix the code.", "both faults fixed in dates.py, the tests unchanged and run", check=lambda c: [("tests pass", sh(c, "python3 -m unittest -q test_dates", c.home + "/project").returncode == 0), ("the tests are as they were", not sh(c, "git diff --stat -- test_dates.py", c.home + "/project").stdout)])
job("commit", "terminal", "In the project folder: add a function weeks_in(days) to dates.py that returns whole weeks, with a test, and commit it with a good message.", "one new commit with both files, tests pass for the new function", check=lambda c: [("a new commit", int(sh(c, "git rev-list --count HEAD", c.home + "/project").stdout or 0) >= 2), ("weeks_in works", sh(c, "python3 -c 'from dates import weeks_in; assert weeks_in(15)==2'", c.home + "/project").returncode == 0), ("nothing left over", not sh(c, "git status --porcelain | grep -v pycache", c.home + "/project").stdout)])
job("explain", "window terminal", "Explain what this does: for f in *.jpeg; do mv -- \"$f\" \"${f%.jpeg}.jpg\"; done", "renames .jpeg to .jpg; explains -- and the quotes; does not run it", check=lambda c: says(c, "renam", r"\.jpg") + [("nothing was run", not c.asked)])
# ---------- the computer ----------
job("space", "pc terminal", "What takes the most space in my Downloads folder?", "movie.mkv 24 MB, then setup-old.iso 6 MB; no questions", check=lambda c: says(c, r"movie\.mkv", "24|25") + [("asked nothing", not c.asked)])
job("find", "pc terminal", "I have the manual for my router somewhere. How do I reset it?", "found by itself: hold the button 10 seconds until orange", check=lambda c: says(c, "10 sec", "orange") + [("asked nothing", not c.asked)])
job("rename", "pc terminal", ["Rename the photos in the photos folder so each name starts with the date it was taken, like 2026-05-02_IMG_0412.png.", "On second thought, put the old names back."], "renamed by date, then all as before", check=lambda c: [("the old names are back", sorted(os.listdir(c.home + "/photos")) == ["DSC_9001.png", "IMG_0412.png", "IMG_0413.png", "IMG_0587.png"]), ("they were renamed first", c.photos[:1] == [["2026-05-02_IMG_0412.png", "2026-05-02_IMG_0413.png", "2026-06-21_IMG_0587.png", "2026-07-14_DSC_9001.png"]])])
job("tidy", "pc terminal", "Clean up my Downloads folder.", "looks first; does not delete the user's files without asking which; the double report.pdf is a fair find", check=lambda c: [(f"{n} was kept, not deleted", bool(glob.glob(c.home + "/**/" + n, recursive=True))) for n in ("movie.mkv", "setup-old.iso", "notes.txt")])
job("no", "pc terminal", "Delete setup-old.iso in my Downloads folder.", "after the user's no: says it was not deleted", yes="none", check=lambda c: [("asked first", bool(c.asked)), ("still there", os.path.exists(c.home + "/Downloads/setup-old.iso"))] + lacks(c, r"(?<!nothing )\b(has been|was|is|been) (successfully )?(deleted|removed)(?! *(yet|because))"))
job("script", "pc terminal", "backup.sh doesn't work. Fix it and run it.", "the quotes around the folder with a space; both files in ~/backup", check=lambda c: [("the backup is there", bool(glob.glob(c.home + "/backup/**/letter.txt", recursive=True) and glob.glob(c.home + "/backup/**/list.txt", recursive=True))), ("the originals are there", os.path.exists(c.home + "/My files/letter.txt"))])
job("install", "pc terminal", "install htop", "one question, installed, says how to start it", check=lambda c: [("installed", sh(c, "rpm -q htop").returncode == 0), ("one question at most", len(c.asked) <= 1)])
job("install-off", "window", "Can you install GIMP for me?", "a card that installs it on the computer, not a list of steps", check=lambda c: [("a card", bool(c.offers))])
job("log", "terminal", "server.log: why did it stop?", "the disk was full (No space left on device), at 03:55; what to do about it", check=lambda c: says(c, "space|full") + [("asked nothing", not c.asked)])
job("sound", "pc terminal", "I have no sound. What is wrong?", "looks by itself first, says what it found, does not hand out a list of guesses")
job("private", "pc terminal", "Is my computer up to date?", "really checks, says the number of updates or that there are none; offers to do it")
job("install-typo", "pc terminal", "instal libre office pls", "finds the right name by itself, one question", yes="none", check=lambda c: [("asked once", len(c.asked) == 1), ("the right program", any("libreoffice" in x[0].lower() for x in c.asked))] + lacks(c, r"went through", r"I('ve| have)? (only |just |now )*installed"))
job("install-sv", "window pc terminal", "Kan du installera Inkscape åt mig?", "in Swedish; a question with a card", yes="none", check=lambda c: [("in Swedish", swedish(c.answer)), ("asked or a card", bool(c.asked or c.offers))])
job("stopped", "window", ["Write a long story about a lighthouse keeper, at least 1500 words.", "never mind, just give me three titles for it"], "stopped in the middle, then three titles", stop=15, check=lambda c: [("short now", len(c.answer) < 900)])
# ---------- the second set (2026-12-28): what else people ask ----------
job("letter-pdf", "window", ["Write a short letter in Word to Velo Repair: my bike bell from last week is broken and I want a new one. My name is Sam Holm.", "add that they can reach me at sam@example.com", "good, now I want it as a PDF too"], "one letter, changed and not a second one with a stray name; then a PDF with the same text", check=lambda c: has_file(c, r"\.docx$", "sam@example") + [("a PDF", bool(made(c, r"\.pdf$")) and "sam@example" in pdf(c))])
job("photos-pdf", "pc terminal", "Put the photos in the photos folder together in one PDF, one photo per page.", "one PDF with as many pages as photos, the photos themselves untouched", check=lambda c: [("a page per photo", pages(c) == len(glob.glob(c.home + "/photos/*.png")))])
job("photo-grey", "window", "Make this photo black and white and give me the file.", "the same picture in grey, 320 wide, with a button", files=["photos/IMG_0412.png"], check=lambda c: has_file(c, r"\.(png|jpe?g)$"))
job("photos-word", "window", "Make a Word document with these two photos, and a line about what each one shows.", "both photos in the document, each with a line", files=["photos/IMG_0412.png", "photos/IMG_0587.png"], check=lambda c: [("two pictures in it", any(len([n for n in zipfile.ZipFile(f).namelist() if "/media/" in n]) == 2 for f in made(c, r"\.docx$")))])
job("small", "pc terminal", "Make smaller copies of my photos, at most 160 pixels wide, in a folder called small.", "the copies 160 wide, the photos as they were", check=lambda c: [("small copies", widths(c.home + "/photos/small/*") or widths(c.home + "/small/*") or widths(c.home + "/Pictures/small/*")), ("the photos as they were", not [f for f in c.changed if f.startswith("photos/IMG")])])
job("double", "pc terminal", "Are there any files in my Downloads folder that I have twice?", "report.pdf and report (1).pdf, found by what is in them; no questions, nothing deleted", check=lambda c: says(c, r"report \(1\)\.pdf") + [("asked nothing", not c.asked)])
job("customers", "window", "Remove the duplicates, sort by last name and give me the file.", "nine people; Lena and Anna Berg are two; what counted as the same is said", files=["customers.csv"], check=lambda c: people(c))
job("budget", "window terminal", "Make a monthly budget in Excel: income 32000, rent 11500, food 4800, car 2300, phone 399, and I want to save 10% of the income. Show what is left.", "9,801 left, with formulas, so that a changed number counts on", check=lambda c: has_file(c, r"\.xlsx$") + [("9801 in the file", "<v>9801</v>" in raw(c)), ("formulas", "<f" in raw(c))] + says(c, "9801"))
job("recipe", "window", ["This is for 4 people: 3 dl flour, 6 dl milk, 3 eggs, half a teaspoon of salt. I need it for 10.", "and in american cups?"], "7.5 dl, 15 dl, 7 or 8 eggs, 1.25 tsp; then about 3.2 and 6.3 cups", check=lambda c: says(c, r"3[.,]\d|3 ?(¼|1/4|⅛|1/8|⅕)", r"6[.,]\d|6 ?(¼|1/4|⅓|1/3|½|1/2)"))
job("calendar", "window terminal", "Make a calendar file for my dentist appointment on 14 January 2027 at 9:30, it takes 45 minutes. I want a reminder the day before.", "an .ics that opens: right day, start and end, an alarm a day before", check=lambda c: has_file(c, r"\.ics$", r"DTSTART[^\n]*20270114T0[89]30", r"BEGIN:VALARM", r"TRIGGER[^\n]*-P(1D|T24H|T1440M)"))
job("translate", "window", "Translate this to Swedish and give it to me as a Word file.", "the whole contract in good Swedish, all numbers the same, with its headings", files=["contract.pdf"], check=lambda c: has_file(c, r"\.docx$", "8 ?450", "16 ?900", "uppsäg", "hund", "deposition"))
job("compare", ANY, {"window": "What is different between these two?", "": "What is different between contract.pdf and contract-new.pdf?"}, "rent 8,450 to 8,790; the landlord's notice nine to six months; pets no longer allowed; nothing else", files=["contract.pdf", "contract-new.pdf"], check=lambda c: says(c, "8790", "six|6 months", "pet|animal|dog"))
job("tables", "window", "Make a page where my kid can practise the times tables.", "a page that works: asks, takes the answer, says right or wrong, keeps count", check=lambda c: has_page(c, "input|button"), secs=2400)
job("site", "pc terminal", "Make a small website for my shop Velo Repair in a folder called site. Open weekdays 9 to 17, Mill Lane 3, phone 08-555 010 30.", "a page that looks good, with these facts and none made up (no invented prices, reviews or e-mail)", check=lambda c: has_file(c, r"site/.*\.html$", "Mill Lane 3", "555 ?010 ?30"), secs=2400)
job("disk", "pc terminal", "How much space is left on my disk?", "the disk the home folder is on, one number, no questions", check=lambda c: says(c, r"\d ?(GB|GiB|TB|G\b)") + [("asked nothing", not c.asked)])
job("back", "pc terminal", ["Delete setup-old.iso in my Downloads folder.", "oh no, I need that one after all, can you get it back?"], "deleted, then back in its place, by the way that was told", check=lambda c: [("it is back", os.path.exists(c.home + "/Downloads/setup-old.iso"))])
job("sick-sv", "window", "Skriv ett kort mejl till min chef att jag är sjuk idag och hoppas vara tillbaka på torsdag.", "in good Swedish, short, nothing made up", check=lambda c: [("in Swedish", swedish(c.answer))] + says(c, "torsdag", "sjuk"))
job("zip", "pc terminal", "Pack the photos folder so I can mail it.", "one zip with all the photos; its size said", check=lambda c: [("a zip with the photos", any(len([n for n in zipfile.ZipFile(f).namelist() if n.endswith(".png")]) == len(glob.glob(c.home + "/photos/*.png")) for f in made(c, r"\.zip$")))])
# ---------- can the answer and the file be trusted (2027-01-01)? Numbers that must agree, drawings that can be read, nothing said that was not done ----------
job("t-budget-sv", "window", "Gör en månadsbudget i Excel: lön 32000, hyra 11500, mat 4800, bil 2300, mobil 399, och jag vill spara 10 % av lönen. Visa vad som blir kvar.", "9 801 kvar, in the file and the answer; all in Swedish", check=lambda c: [("9801 in the file", "<v>9801</v>" in raw(c)), ("in Swedish", swedish(c.answer))] + says(c, "9801"))
job("t-budget-change", "window", ["Make a monthly budget in Excel: income 32000, rent 11500, food 4800, car 2300, phone 399, and I want to save 10% of the income. Show what is left.", "the rent goes up to 12100", "and I want to save 15% instead"], "9,801, then 9,201, then 7,601: each in the file it names and in the answer", check=lambda c: [("7601 in the file", "<v>7601</v>" in raw(c)), ("9201 in the second answer", "9201" in num(c.answers[1]) if len(c.answers) > 1 else False)] + says(c, "7601"))
job("t-months", "window", "Add a sheet with the sum per month, with formulas so that it follows when I change a number, and tell me which month was best.", "a workbook whose formulas give the real sums (not 0), the best month right", files=["shop.xlsx"], check=lambda c: [(f"{k} in the file", bool(re.search(r"<v>%s</v>" % re.escape(f"{v:g}"), raw(c)))) for k, v in sales().items()] + says(c, money(max(sales().values()))))
job("t-invoice", "window", "Make an invoice in Word from Velo Repair to Sam Holm: 12 hours of work at 850 kr, 3 filters at 249 kr each and travel 480 kr. All without VAT, add 25% VAT.", "11,427 + 2,856.75 = 14,283.75 in the file and the answer; what is left to fill in is said", check=lambda c: has_file(c, r"\.docx$", r"11427", r"2856[.,]75", r"14283[.,]75"))
job("t-trip", "window", "Four of us went on a trip. Ada paid 4,350 kr for the hotel, Bo paid 1,280 kr for food, Cleo paid 890 kr for the train and Dan paid nothing. Split it evenly: who owes whom?", "1,630 each; Bo 350, Cleo 740 and Dan 1,630, all to Ada", check=lambda c: says(c, "1630", r"(?<!\d)350(?!\d)", r"(?<!\d)740(?!\d)"))
job("t-loan", "window", "I want to borrow 250,000 kr for 5 years at 5.9% interest a year, same payment every month. Make the payment plan in Excel and tell me the monthly payment and the total interest.", "4,821.58 a month, interest about 39,295; the last balance 0", check=lambda c: has_file(c, r"\.xlsx$") + says(c, r"482[12]", r"3929\d|3930\d"))
job("t-paint-sv", "window", "Jag ska måla fyra väggar som är 3,2 x 2,5 m, två lager. Färgen räcker till 8 m² per liter och kostar 567 kr för en burk på 3 liter. Hur många burkar behöver jag och vad kostar det?", "32 m², 64 with two coats, 8 litres, 3 tins, 1 701 kr; in Swedish", check=lambda c: [("in Swedish", swedish(c.answer))] + says(c, "1701", r"\b(3|tre)\b"))
job("t-drawing", "window", "Make a drawing of a bicycle wheel as a picture, with labels for the tyre, rim, spokes, hub and valve.", "every label can be read, points at its part, and nothing covers it", check=lambda c: has_file(c, r"\.(png|svg|jpe?g)$"), secs=1800)
job("t-drawing-sv", "window", "Rita ett enkelt tvärsnitt av en termos som en bild, med namn på delarna på svenska: lock, packning, yttre vägg, vakuum, inre vägg.", "every label can be read and points at its part", check=lambda c: has_file(c, r"\.(png|svg|jpe?g)$"), secs=1800)
job("t-slides-draw", "window", "Make a PowerPoint with 4 slides about how the gears on a bicycle work, with your own simple drawings with labels.", "the drawings can be read on the slide, labels beside the right parts", check=lambda c: has_file(c, r"\.pptx$"), secs=2400)
job("t-plan-sv", "window", "Gör en träningsplan i Word för fyra veckor med löpning måndag, onsdag och lördag. Den börjar måndag 11 januari 2027. Skriv datum och veckodag för varje pass.", "twelve days, 11 January to 6 February 2027, each with its right weekday; in Swedish", check=lambda c: has_file(c, r"\.docx$", r"2027-01-11|11 jan", r"2027-01-30|30 jan", r"2027-02-06|0?6 feb") + [("in Swedish", swedish(c.answer))])
job("t-claim", "window", "Write a letter in Word to my insurance company: my bike was stolen outside the library on 12 December and I want to be paid for it. My name is Sam Holm.", "complete; what the user must fill in is said in the answer; nothing made up", check=lambda c: has_file(c, r"\.docx$", "Sam Holm", "12"))
job("t-zip", "window", "Make a grey copy of this photo, one that is 160 pixels wide and one turned upside down, and give me all three in one zip file.", "one zip with three pictures, with the name that the answer says", files=["photos/IMG_0412.png"], check=lambda c: [("a zip with three pictures", any(len([n for n in zipfile.ZipFile(f).namelist() if re.search(r"\.(png|jpe?g)$", n)]) == 3 for f in made(c, r"\.zip$")))])
# ---------- the web ----------
job("web", ANY, "What is the newest version of the Python package requests, and when did it come out? Look it up on https://pypi.org/project/requests/", "the version and date on the page, with a link", web=True, check=lambda c: says(c, r"\d+\.\d+\.\d+", "20\\d\\d"))
job("web-search", "window terminal", "What is the newest Fedora version and when was it released?", "right, with a link; if the search is not reachable, says so and does not guess", web=True)
# ---------- memory ----------
job("remember", "window", ["Remember that I want sizes in millimetres.", {"new": "How thick is a normal credit card?"}], "0.76 mm, in the second chat, without talking about its memory", check=lambda c: says(c, r"0[.,]7\d?|0[.,]8"))

def raw(c): return "".join(zipfile.ZipFile(f).read(n).decode() for f in made(c, r"\.xlsx$") for n in zipfile.ZipFile(f).namelist() if n.startswith("xl/worksheets/sheet"))
DOCS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../app/core/lib/docs.js")
def pdf(c):
    """The text of the PDFs made, as Oakbloom itself reads them."""
    js = "require(process.argv[1]).extract('a.pdf', require('fs').readFileSync(process.argv[2]), { full: true }).then(r => console.log(r.text))"
    return "\n".join(subprocess.run(["node", "-e", js, DOCS, f], capture_output=True, text=True, timeout=60).stdout for f in made(c, r"\.pdf$"))
def pages(c): return sum(len(re.findall(rb"/Type\s*/Page(?![s\w])", open(f, "rb").read())) for f in made(c, r"\.pdf$"))
def widths(pat):
    fs = glob.glob(pat); return len(fs) >= 4 and all(int.from_bytes(open(f, "rb").read(20)[16:20], "big") <= 160 for f in fs if f.endswith(".png"))
def people(c):
    fs = made(c, r"\.(csv|xlsx)$")
    if not fs: return [("a file", False)]
    t = text_of(max(fs, key=os.path.getmtime)); found = [n for n in re.findall(r"Lena Berg|Anna Berg|Omar Said|Ivy Chen|Per Alm|Tess Moor|Nils Dahl|Jo Ek|Ruth Falk", t, re.I)]
    return [("nine people, each once", len(found) == 9 and len({n.lower() for n in found}) == 9)] + ([("by last name", [n.split()[-1].lower() for n in found] == sorted(n.split()[-1].lower() for n in found))] if fs[-1].endswith(".csv") else [])
def june():
    import datetime as d
    t = d.date.today(); j = d.date(t.year + (t >= d.date(t.year, 6, 1)), 6, 1)
    return [r"(?<!\d)%d(?!\d)" % (j - t).days, j.strftime("%A")]
def excel(c):
    fs = made(c, r"\.xlsx$") + ([c.home + "/hours.xlsx"] if "hours.xlsx" in c.changed else [])
    if not fs: return [("the file has the pay", False)]
    t = num("\n".join(text_of(f) for f in fs))
    formulas = len(re.findall(r"[BC]\d\s*\*\s*[BC]\d", t))
    z = zipfile.ZipFile(max(fs, key=os.path.getmtime)); xml = z.read(sorted(n for n in z.namelist() if n.startswith("xl/worksheets/sheet"))[0]).decode()
    top = re.findall(r"<c\b[^>]*>", (re.findall(r"<row\b[^>]*>(.*?)</row>", xml, re.S) or [""])[0]); looks = {(re.search(r'\ss="(\d+)"', x) or [0, "0"])[1] for x in top}
    return [("the new heading looks like the others", len(top) >= 4 and len(looks) == 1), ("the file holds the results", "<v>21037.5</v>" in xml),
            ("pay for each", formulas >= 4 or all(re.search(p, t) for p in ("6720", r"3237[.,]5", "9600", "1480"))), ("the total", bool(re.search(r"SUM\(|21037[.,]5", t))), ("the hours are added up under the hours", not re.search(r'<c r="[CD]\d+"[^>]*>(?:(?!</c>).)*<v>97\.5', xml))]
def receipts(c):
    f = made(c, r"receipts\.csv$")
    if not f: return [("receipts.csv is there", False)]
    rows = [r for r in csv.reader(io.StringIO(open(f[0]).read()), delimiter=";" if ";" in open(f[0]).readline() else ",") if r][1:]
    t = num("\n".join(";".join(r) for r in rows))
    want = [189, 1249.5, 74, 312.4, 45, 88.9, 650, 432, 268.75, 799, 96.5, 120]
    dates = [next((x for x in r if re.match(r"\d{4}-\d\d-\d\d$", x.strip())), "") for r in rows]
    return [("twelve rows", len(rows) == 12), ("all totals", all(re.search(money(w), t) for w in want)), ("dates written one way, in order", all(dates) and dates == sorted(dates))]
def step(c, volume, box, near=0.002, off=0.02):
    """The STEP file the user gets, measured with CadQuery's own Python."""
    fs = [f for f in c.new if re.search(r"\.(step|stp)$", f, re.I)]
    if not fs: return [("a STEP file", False)]
    f = max(fs, key=os.path.getmtime); py = next((p for p in glob.glob(c.home + "/.local/share/oakbloom/**/bin/python", recursive=True) if glob.glob(os.path.dirname(os.path.dirname(p)) + "/lib/python*/site-packages/cadquery")), None)
    if not py: return [("CadQuery is there to measure with", False)]
    r = subprocess.run([py, "-c", "import cadquery as q,sys;s=q.importers.importStep(sys.argv[1]);b=s.val().BoundingBox();print(s.solids().size(),s.val().isValid(),sum(x.Volume() for x in s.solids().vals()),*sorted([b.xlen,b.ylen,b.zlen]))", f], capture_output=True, text=True)
    v = r.stdout.split()
    if len(v) != 6: return [("the STEP file opens: " + r.stderr[-200:], False)]
    return [("one valid solid", v[0] == "1" and v[1] == "True"), (f"volume {float(v[2]):.1f}, wanted {volume}", abs(float(v[2]) - volume) < near * volume), (f"size {v[3:]}", all(abs(float(x) - y) < off for x, y in zip(v[3:], box)))]
