// Oakbloom light workspace: runs one Python program in Pyodide (Python built for WebAssembly).
// Started by lib/lightws.js as: node --permission <only the workspace and Pyodide folders> light-runner.mjs
//   <pyodideDir> <workspaceDir> <cacheDir> <file.py | ->      ("-" = the program comes on stdin)
// Python only sees /workspace (the workspace folder). Node's permission model limits what the JavaScript
// side can touch, and the module hook below blocks the built-in modules that could get around it.
import fs from 'node:fs';
import { registerHooks } from 'node:module';

// Under --permission process.binding() is blocked; Emscripten's NODEFS only needs the fs constants.
process.binding = name => { if (name === 'constants') return { fs: fs.constants }; throw new Error('process.binding is not available'); };

const BLOCKED = /^(node:)?(sqlite|child_process|worker_threads|cluster|inspector|inspector\/promises|repl|vm|wasi|module|ffi|v8|trace_events)$/;
const [pyDir, ws, cache, file, parts] = process.argv.slice(2);   // 2.43: parts = the Parts folder (read-only), optional

const readStdin = () => new Promise(resolve => { let s = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => resolve(s)); });
const code = file === '-' ? await readStdin() : null;

const { loadPyodide } = await import(new URL(`file:///${pyDir.replace(/\\/g, '/').replace(/^\/+/, '')}/pyodide.mjs`).href);
const py = await loadPyodide({
  indexURL: pyDir.endsWith('/') || pyDir.endsWith('\\') ? pyDir : pyDir + '/',
  packageCacheDir: cache,
  stdout: s => process.stdout.write(s + '\n'),
  stderr: s => process.stderr.write(s + '\n'),
  stdin: () => null,                                   // input() gets end-of-file: nobody is there to type
});
const { textLang } = (await import(new URL('./textlang.cjs', import.meta.url))).default;
// From here on, no more built-in modules that could leave the sandbox.
registerHooks({ resolve(spec, ctx, next) { if (BLOCKED.test(spec)) throw new Error(`The workspace does not allow ${spec}`); return next(spec, ctx); } });

py.mountNodeFS('/workspace', ws);
if (parts) { try { py.FS.mkdirTree('/parts'); py.mountNodeFS('/parts', parts); } catch (e) { process.stderr.write(`[the Parts folder could not be opened: ${e.message}]\n`); } }
py.runPython(`
import os, sys
os.chdir('/workspace'); sys.path.insert(0, '/workspace')
os.environ['HOME'] = '/workspace'; os.environ['MPLBACKEND'] = 'Agg'
`);
let program = code != null ? code : fs.readFileSync(`${ws}/${file}`, 'utf8');
// 2.209: OpenCV is built in under one of its four names; micropip has nothing for the others, and the user was offered the Full workspace.
if (/\bmicropip\b/.test(program)) program = program.replace(/(['"])opencv-(?:contrib-)?python(?:-headless)?(?:[=<>~!][^'"\n]*)?\1/gi, '$1opencv-python$1');
// Models often write the Parts folder's Windows path; inside Python it is /parts.
if (parts) {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const base = parts.replace(/[\\/]+$/, '');
  // The rest of the path up to the closing quote gets forward slashes too ('…\\outline.json' -> '/parts/outline.json').
  const fix = (m, tail) => '/parts' + (tail ? tail.replace(/\\\\|\\/g, '/') : '');
  for (const v of [base.replace(/\\/g, '\\\\'), base, base.replace(/\\/g, '/')])
    program = program.replace(new RegExp(esc(v) + String.raw`((?:\\\\|\\|/)[^'"\n]*)?`, 'gi'), fix);
}
// 2.209: each run is a Python of its own, so a package from micropip was gone in the next one ("No module named 'qrcode'", again and again:
// a QR code took 12 rounds). Which import came from which package is kept here, and a program that imports it gets it again.
const OWN = `${cache}/own-packages.json`; let own = {}; try { own = JSON.parse(fs.readFileSync(OWN, 'utf8')); } catch { /* none yet */ }
const again = [...new Set(Object.keys(own).filter(m => new RegExp(String.raw`^\s*(?:from|import)\s[^#\n]*\b${m}\b`, 'm').test(program)).map(m => own[m]))].filter(p => /^[\w.-]+(==[\w.+!-]+)?$/.test(p));
let exitCode = 0;
try {
  // 2.127: without the internet every part of a package failed with its own two lines; one line says it.
  let missed = false, heading = '';   // Pyodide says "error occurred while loading X:" and the reason as two messages
  // 2.129: BeautifulSoup(page, "lxml") names its parser only as text, so the import alone did not bring it.
  const also = /\bbs4\b/.test(program) && /['"]lxml(-xml)?['"]/.test(program) ? '\nimport lxml' : '';
  const draws = (again.length || /\bmicropip\b/.test(program)) && /\.(png|jpe?g)\b/i.test(program) ? '\nimport PIL' : '';   // 2.209: many of them (qrcode) save a picture with Pillow, and do not name it
  // 2.203: the packages for Office and PDF files lie in the cache folder as their own files (OFFICE in lightws.js); each with what it needs.
  const WHEELS = { openpyxl: ['et_xmlfile', 'openpyxl'], docx: ['python_docx'], pptx: ['python_pptx', 'xlsxwriter'], xlsxwriter: ['xlsxwriter'], pypdf: ['pypdf'] };
  const uses = n => new RegExp(String.raw`^\s*(?:from|import)\s[^#\n]*\b${n}\b`, 'm').test(program), asked = Object.keys(WHEELS).filter(uses);
  if (uses('pandas') && /excel/i.test(program)) asked.push('openpyxl');
  const have = fs.readdirSync(cache);
  for (const n of new Set(asked.flatMap(a => WHEELS[a]))) { const w = have.find(f => f.startsWith(n + '-') && f.endsWith('.whl')); if (w) py.unpackArchive(new Uint8Array(fs.readFileSync(`${cache}/${w}`)), 'whl', { extractDir: py.runPython('import site; site.getsitepackages()[0]') }); }   // (without a place it unpacks into the user's folder)
  const needs = asked.some(a => a === 'docx' || a === 'pptx') ? '\nimport lxml, typing_extensions' + (asked.includes('pptx') ? ', PIL' : '') : '';
  await py.loadPackagesFromImports(program + also + draws + needs, { messageCallback: m => { if (/^Loading|^Loaded/.test(m)) process.stderr.write(`[${m}]\n`); },
    errorCallback: m => {
      if (/error occurred while loading [\w.\-]+:\s*$/.test(m)) { heading = m; return; }
      if (/fetch failed/.test(m)) missed = true; else process.stderr.write(`${heading ? heading + ' ' : ''}${m}\n`);
      heading = '';
    } });
  if (missed) process.stderr.write('Could not download the packages this program imports: they come from the internet the first time they are used, and that did not work now.\n');
} catch (e) { process.stderr.write(`Could not load a package: ${String(e && e.message || e).split('\n').pop()}\n`); }
if (again.length) try { await py.loadPackage('micropip', { messageCallback: () => {}, errorCallback: () => {} }); await py.pyimport('micropip').install(again); } catch { /* the program says what is missing */ }
// 2.222: a Word file that python-docx makes says English (its own template's mark), whatever the text: Word then checks it with the wrong dictionary.
if (/^\s*(?:from|import)\s[^#\n]*\bdocx\b/m.test(program)) try {
  py.globals.set('__oak_lang', textLang);
  py.runPython(`
def __oak_docx():
    from docx.document import Document
    from docx.oxml.ns import qn
    was = Document.save
    def save(self, to):
        try:
            mark = self.styles.element.find('.//' + qn('w:docDefaults') + '//' + qn('w:lang'))
            if mark is not None and mark.get(qn('w:val')) == 'en-US':
                text = '\\n'.join(''.join(t.text or '' for t in p.iter(qn('w:t'))) for p in self.element.body.iter(qn('w:p')))
                lang = __oak_lang(text)
                if lang and not lang.startswith('en'): mark.set(qn('w:val'), lang)
        except Exception: pass
        return was(self, to)
    Document.save = save
__oak_docx()
`);
} catch { /* without python-docx the program says so itself */ }
// 2.224: the texts of a picture that a program draws: readable over what lies behind them, and those over each other are named (drawn.py).
const plots = /^\s*(?:from|import)\s[^#\n]*\b(?:matplotlib|seaborn|pandas)\b/m.test(program), paints = /\bImageDraw\b/.test(program);
if (plots || paints) try {
  py.runPython(`${fs.readFileSync(new URL('./drawn.py', import.meta.url), 'utf8')}
def __oak_start(a, b):
    import importlib.util as u
    both = __oak_drawn()
    if a and u.find_spec('matplotlib'): both[0]()
    if b and u.find_spec('PIL'): both[1]()
__oak_start(${plots ? 'True' : 'False'}, ${paints ? 'True' : 'False'})
`);
} catch { /* the program runs without it */ }
// Run it from Python, so sys.exit() and errors are handled there; the traceback hides Pyodide's own frames.
py.globals.set('__oak_src', program);
py.globals.set('__oak_name', file === '-' ? '<program>' : file);
exitCode = await py.runPythonAsync(`
import sys, traceback
from pyodide.code import eval_code_async
def __oak_run():
    async def go():
        g = {'__name__': '__main__', '__file__': __oak_name}
        try:
            await eval_code_async(__oak_src, g, filename=__oak_name)
            return 0
        except SystemExit as e:
            c = e.code
            if c is None: return 0
            if isinstance(c, int): return c
            print(c, file=sys.stderr); return 1
        except BaseException as e:
            te = traceback.TracebackException.from_exception(e)
            def clean(t):
                t.stack = traceback.StackSummary.from_list([f for f in t.stack if '/_pyodide/' not in f.filename and f.filename != '<exec>' and not f.filename.startswith('/lib/python3')])
                for c in (t.__cause__, t.__context__):
                    if c is not None: clean(c)
            clean(te)
            print(''.join(te.format()), end='', file=sys.stderr)
            return 1
    return go()
await __oak_run()
`);
try {
  const now = JSON.parse(py.runPython(`
import sys, json
def __oak_own():
    if 'micropip' not in sys.modules: return {}
    from importlib.metadata import packages_distributions
    mine = {n.lower().replace('_', '-'): p for n, p in sys.modules['micropip'].list().items() if p.source == 'pypi'}
    return {m: mine[d.lower().replace('_', '-')].name + '==' + mine[d.lower().replace('_', '-')].version for m, ds in packages_distributions().items() for d in ds if m.isidentifier() and d.lower().replace('_', '-') in mine}
json.dumps(__oak_own())
`));
  if (Object.keys(now).some(m => own[m] !== now[m])) fs.writeFileSync(OWN, JSON.stringify(Object.fromEntries(Object.entries({ ...own, ...now }).slice(-200))));
} catch { /* only for the next run's sake */ }
// Flush and leave; files written through /workspace are already on disk.
process.stdout.write('', () => process.exit(exitCode));
