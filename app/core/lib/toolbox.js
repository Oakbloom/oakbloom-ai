// Oakbloom Core - 2.40: the checked tool list. A short list of programs that give the model tools (MCP connectors),
// each in its newest version; files Oakbloom downloads itself are checked against the SHA-256 their source publishes.
// Nothing installs without the user's click: the model can only suggest a tool (suggest_tool), which shows a card.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { execFile, spawn } = require('child_process');
const { openDownload } = require('./download');
const { makeEnv } = require('./pyenv');
const own = require('./ownprograms'), addons = require('./addons');

// 2.51: the scan steps belong to Oakbloom's own part tools (agent.js adds them in a chat that has a 3D part and a CAD
// program). ScanRuler is no longer in the tool list: Oakbloom measures scans itself (find_features, part_sketches);
// it can still be added by hand like any connector.
// 2.44: tools that work in a browser use Edge, Chrome, Brave or Chromium, whichever is there (Edge can be uninstalled in the EU).
const BROWSER_NOTE = 'It needs Edge, Chrome, Brave or Chromium on this computer, and none was found. Install one (for example Edge from microsoft.com/edge), then add it.';
function browserArgs(exe) {
  const b = path.win32.basename(String(exe || '')).toLowerCase();
  if (!exe || b === 'msedge.exe') return ['--browser', 'msedge'];
  if (b === 'chrome.exe' && /google/i.test(exe)) return ['--browser', 'chrome'];
  return ['--browser', 'chromium', '--executable-path', exe];   // Brave, Chromium
}

// Each tool comes from its official source, always in its newest version: Oakbloom looks the version up there
// (and for files it downloads itself, the SHA-256 that source publishes) and the user updates with a click.
// kind:
//   download - Oakbloom downloads the file (checked against the source's SHA-256), unpacks it into its tools folder
//   npx      - npm fetches the package version the first time the connector starts (npm checks its own checksums)
//   uvx      - uv fetches the Python package version the first time (needs the uv tool)
//   own      - 2.205: the program on this computer is the connector itself; nothing is downloaded
// offer 'connect' (2.205): a program the user already has, in Setup's "Connect your programs". find: where it may be (ownprograms.js),
// almost + soon: it is installed but must be set up first, and how; next: what the user does after Connect; known: a connector that
// was added by hand and is this program; opens: it must be open to be worked in, so Oakbloom opens it (2.206). A new program needs an entry here and nothing else.
// source: npm { pkg } | pypi { pkg, wheel } | github { repo, asset } (asset/wheel: which file of the release).
// fallback: the version to use when the source cannot be reached (npx/uvx only; a download always needs the source).
// connector(dir, ctx, version): the connector to add; dir = this version's folder.
// 2.45: from a test run (Qwen4): most failed rounds were wrong argument shapes inside batches, nested tool lists
// and made-up command names, so the steps say how the commands it really needs are called.
const SOLIDCRAFT_STEPS = "Using SolidCraft:\n- These command shapes are checked (SolidCraft 0.65); use them as they are, as steps {command, params} in solidcraft batch, or with call_command {id, params}. Plain numbers are mm; a point is [x, y].\n  sketch.create {name, plane: \"XY\"|\"XZ\"|\"YZ\", offset?} (offset moves the sketch the way the plane extrudes: XY offset 4 is at z = 4) | sketch.rectangle.center {center: [x,y], corner: [x,y], sketch: name} | sketch.circle.center {center: [x,y], diameter, sketch: name} | sketch.line {points: [[x,y],...], closed: true, sketch: name}\n  solid.extrude {sketch: name, distance, operation: \"new\", name?, direction?: \"negative\"|\"symmetric\"} for a body; operation \"join\" adds to the body (a second \"new\" makes a separate body) | solid.extrude {sketch: name, through_all: true, direction: \"symmetric\", operation: \"cut\", name?} cuts through everything (without symmetric only the + side is cut); {sketch: name, distance, operation: \"cut\"} cuts that deep. Give no profiles: the whole sketch is used.\n  solid.pattern.circular {features: [name of a cut], axis: \"Z\", count} repeats it around the axis (count includes the first; around another centre: axis: {origin: [x,y,z], dir: [0,0,1]}): for gear teeth, make the disc at the TIP diameter, cut one gap down to the root diameter, and pattern it.\n  solid.hole {position: [x,y,z], diameter, depth?} | solid.fillet {edges: [[x,y,z]], radius} | solid.chamfer {edges: [[x,y,z]], distance} (an edge is picked by a point on it)\n  file.export_step {path} | file.export_stl {path} | file.new {name?} | parameters.add {name, expression: \"40 mm\"} | parameters.change {changes: {name: expression}}\n- Sketch axes: on XY x = X, y = Y, extrudes to +Z. On XZ x = X but sketch y points DOWN (y = -Z), extrudes to +Y. On YZ x = Y, y = Z, extrudes to +X.\n- One sketch per feature: the outline alone in one sketch, extruded as the body; the holes in a second sketch, extruded as a cut. Never put the outline and the holes in the same sketch. A bore with a keyway is one cut sketch: the circle and an overlapping rectangle.\n- Example, a 40 x 20 x 5 plate with a hole: batch commands sketch.create {name: \"base\", plane: \"XY\"}, sketch.rectangle.center {center: [0,0], corner: [20,10], sketch: \"base\"}, solid.extrude {sketch: \"base\", distance: 5, operation: \"new\"}, sketch.create {name: \"holes\", plane: \"XY\"}, sketch.circle.center {center: [15,0], diameter: 5, sketch: \"holes\"}, solid.extrude {sketch: \"holes\", through_all: true, direction: \"symmetric\", operation: \"cut\"}.\n- You do not need the skill reference or parameters for this. Look up any other command once with find_commands (detail true) and copy its shape exactly.\n- After an error, read the message and fix the arguments instead of trying other command names. To start over use file.new (timeline.delete leaves the sketches).\n- Export into the Parts folder with full paths.";
// 2.74: CadQuery (OpenCascade) as a second CAD program; since 2.76 the only one (SolidCraft is no longer built in, and
// SOLIDCRAFT_STEPS stays only as the text these steps are made from). Oakbloom's own small MCP server (core/cad/oak_cq.py) takes the
// same commands as SolidCraft, so the steps for the model are SolidCraft's with the program's name changed, and the
// design is saved as a CadQuery script (.py) with the named sizes at its top.
const CADQUERY_STEPS = SOLIDCRAFT_STEPS.replace('Using SolidCraft:', 'Using CadQuery:').replace('a point is [x, y].', 'a point is [x, y], or its place in the part, [x, y, z].').replace('sketch.rectangle.center {center: [x,y], corner: [x,y],', 'sketch.rectangle.center {center: [x,y], size: [width, height],')
  .replace('These command shapes are checked (SolidCraft 0.65)', 'These command shapes are checked')
  .replace('in solidcraft batch', 'in cadquery batch')
  .replace('- You do not need the skill reference or parameters for this. Look up any other command once with find_commands (detail true) and copy its shape exactly.', '- find_commands lists all its commands.')
  .replace(' (timeline.delete leaves the sketches)', '');
const CQ_SKIP = /^(trame|numba|scipy)/i;   // CadQuery's viewer and optional maths: not needed to build and export parts
const cqPython = dir => (process.platform === 'win32' ? path.join(dir, 'env', 'Scripts', 'python.exe') : path.join(dir, 'env', 'bin', 'python'));
const CQ_SIZE = process.platform === 'linux' ? '1.3 GB' : '800 MB';      // 2.198: measured on both (VTK alone is 0.6 GB on Linux)
async function setupCadQuery(h) {
  const into = path.join(h.dir, h.version), py = cqPython(into);
  const uvx = h.uvx(), uv = /uvx(\.exe)?$/i.test(uvx) ? uvx.replace(/uvx(\.exe)?$/i, m => m.replace('uvx', 'uv')) : 'uv';
  const ok = async () => (await h.run(py, ['-c', 'import cadquery; print(cadquery.__version__)'], { timeout: 180000 })).out.includes(h.version);
  if (fs.existsSync(py) && await ok()) return { ok: true };
  fs.rmSync(path.join(into, 'env'), { recursive: true, force: true });
  fs.mkdirSync(into, { recursive: true });
  h.tell('Setting up Python for CadQuery…');
  let r = await makeEnv({ run: (cmd, args, timeout) => h.run(cmd, args, { timeout }), uv, version: '3.12', dir: path.join(into, 'env'), log: h.log });
  if (r.code) return { ok: false, text: `Python could not be set up (${r.out.trim().split('\n').pop().trim()}).${await require('./appcontrol').hint('it', r.out)}` };
  // (--no-cache: uv would otherwise keep a second copy, about 1.6 GB on the test PC, round 274)
  // CadQuery's own needs from PyPI, without its viewer (trame, about 1 GB with what it pulls in) and optional maths
  let deps = [];
  try { deps = ((await getJson(`${SOURCES.pypi}/pypi/cadquery/${h.version}/json`)).info.requires_dist || []).filter(d => !/;\s*extra\s*==/.test(d) && !CQ_SKIP.test(d)).map(d => d.split(';')[0].replace(/\s+/g, '')); } catch {}
  h.tell(`Downloading CadQuery (${CQ_SIZE})…`);
  if (deps.length) { r = await h.run(uv, ['pip', 'install', '--no-cache', '--python', py, ...deps], { timeout: 1800000 }); if (r.code) return { ok: false, text: `CadQuery's parts could not be installed (${r.out.trim().split('\n').pop().trim()}).${await require('./appcontrol').hint('it', r.out)}` }; }
  r = await h.run(uv, ['pip', 'install', '--no-cache', '--python', py, '--no-deps', `cadquery==${h.version}`], { timeout: 600000 });
  if (r.code || !(await ok())) return { ok: false, text: `CadQuery could not be installed (${r.out.trim().split('\n').pop().trim()}).${await require('./appcontrol').hint('it', r.out)}` };
  return { ok: true };
}
// How a found program is started as a connector. A Flatpak only sees some folders, so it is given the one it saves in.
function reach(found, folder, args = []) {
  const a = [...found.args];
  if (found.flatpak && folder) a.splice(1, 0, `--filesystem=${folder}`);
  return { command: found.command, args: [...a, ...args] };
}
const CATALOG = [
  {
    id: 'cadquery', name: 'CadQuery', licence: 'Apache-2.0 (CadQuery, OpenCascade: LGPL-2.1)', size: `about ${CQ_SIZE} (Python, CadQuery, OpenCascade)`,
    short: 'CAD in Python', parts: true,
    what: 'The CAD program Oakbloom builds parts with: a CAD kernel (OpenCascade) driven by Python. Oakbloom and the model build solid parts and export STEP and STL; the design is saved as a CadQuery script with its named sizes at the top.',
    home: 'https://cadquery.readthedocs.io', kind: 'uvx', needs: ['uv'], source: { type: 'pypi', pkg: 'cadquery' }, fallback: '2.8.0',
    connector: (dir, ctx) => ({ name: 'CadQuery', command: cqPython(dir), args: [path.join(__dirname, '..', 'cad', 'oak_cq.py'), '--allow-path', ctx.partsDir], ask: 'changes', notes: CADQUERY_STEPS, readOnly: ['find_commands', 'inspect_design'] }),
    setup: setupCadQuery,
  },
  {
    // 2.214: an add-on of Oakbloom's own (lib/addons.js): not a connector. Its versions lie as files of one release of the repository, so that
    // they never push the app's own releases off the page older versions of Oakbloom look at. api in the file's name: which app it fits.
    id: 'scan-to-cad', name: 'Scan to CAD', licence: 'PolyForm Noncommercial 1.0.0, like Oakbloom', size: 'under 1 MB', addon: true,
    short: 'a CAD part from a 3D scan',
    what: 'Oakbloom builds a clean CAD part from a 3D scan (STL or OBJ): real flat faces, holes and rounded edges with named sizes, saved as STEP and compared with the scan.',
    home: 'https://github.com/oakbloom/oakbloom-ai/tree/main/addons/scan-to-cad', kind: 'download', exe: 'addon.json', fits: addons.fits,
    source: { type: 'github', repo: 'oakbloom/oakbloom-ai', tag: 'scan-to-cad', asset: new RegExp(`^oakbloom-scan-to-cad-(\\d+\\.\\d+\\.\\d+)-api${addons.API}\\.zip$`) },
  },
  {
    id: 'playwright', name: 'Playwright browser', licence: 'Apache-2.0 (Microsoft)', size: 'about 10 MB',
    short: 'a browser it can click in',
    what: 'The model opens web pages in a separate browser window with an empty profile (never yours), clicks and fills in forms.',
    offer: 'registry', registryName: 'io.github.microsoft/playwright-mcp',
    home: 'https://github.com/microsoft/playwright-mcp', kind: 'npx', program: 'browser', note: BROWSER_NOTE, source: { type: 'npm', pkg: '@playwright/mcp' }, fallback: '0.0.87',
    // Its files (screenshots, saved pages) go to Oakbloom's tools folder, not the Parts folder; the steps keep pages as text.
    connector: (dir, ctx, v) => ({ name: 'Playwright browser', command: 'npx', args: ['-y', `@playwright/mcp@${v}`, ...browserArgs(ctx.browser), '--isolated', '--output-dir', path.join(path.dirname(dir), 'output')], ask: 'changes',
      notes: 'Read pages with browser_snapshot and leave out filename, so the page comes back as text in the answer; you cannot open files it saves. Use browser_take_screenshot only when the look of the page matters.' }),
  },
  {
    id: 'uv', name: 'uv', licence: 'MIT or Apache-2.0 (Astral)', size: 'about 16 MB',
    what: 'Runs the Python tools you add from the MCP Registry (it fetches Python itself the first time). Not a connector of its own.',
    // 2.82: Linux gets uv's own Linux wheel (Fedora has no uv by default; CadQuery and listening need it).
    home: 'https://docs.astral.sh/uv/', kind: 'download', helper: true, exe: process.platform === 'win32' ? 'uvx.exe' : 'uvx',
    source: { type: 'pypi', pkg: 'uv', wheel: process.platform === 'win32' ? /-py3-none-win_amd64\.whl$/ : /-py3-none-manylinux[0-9a-z_.]*_x86_64\.whl$/ },
  },
  {
    id: 'git', name: 'Git', licence: 'MIT (official MCP server)', size: 'about 5 MB + Python',
    short: 'git version history',
    what: 'Keeps a version history of project folders: the model can look at changes, and save or go back to versions.',
    offer: 'retired',
    home: 'https://github.com/modelcontextprotocol/servers/tree/main/src/git', kind: 'uvx', needs: ['uv'], program: 'git.exe',
    source: { type: 'pypi', pkg: 'mcp-server-git' }, fallback: '2026.12.11',
    connector: (dir, ctx, v) => ({ name: 'Git', command: ctx.uvx(), args: [`mcp-server-git==${v}`], ask: 'changes' }),
    note: 'Install Git for Windows first (git-scm.com).',
  },
  {
    id: 'blender', name: 'Blender', licence: 'GPL-3.0', size: 'about 60 MB + Python',
    short: '3D scenes in Blender',
    what: 'Builds and changes 3D scenes in your open Blender.',
    offer: 'connect', thirdParty: 'Uses the add-on MCP for Blender, which is not made or checked by the Blender Foundation.',
    home: 'https://www.blender.org', kind: 'uvx', needs: ['uv'], known: /\b(mcp-for-blender|blender-mcp)\b/i,
    find: {
      win32: ['%ProgramFiles%/Blender Foundation/Blender*/blender.exe', '%LOCALAPPDATA%/Programs/Blender*/blender.exe', '%ProgramFiles(x86)%/Steam/steamapps/common/Blender/blender.exe', 'PATH:blender',
        ...['Downloads', 'Documents', 'Desktop'].flatMap(d => [`~/${d}/blender*/blender.exe`, `~/${d}/blender*/blender*/blender.exe`])],
      linux: ['PATH:blender', 'flatpak:org.blender.Blender', '/snap/bin/blender', '~/.local/share/Steam/steamapps/common/Blender/blender', '/opt/blender*/blender', '~/blender*/blender', '~/Applications/blender*/blender', '~/Downloads/blender*/blender'],
    },
    source: { type: 'pypi', pkg: 'mcp-for-blender' }, fallback: '2.7.1',
    // Safe mode: scripts can't read or write files directly, run programs or reach the network (modelling, saving and
    // exporting still work). DISABLE_TELEMETRY: not even the anonymous usage count it sends by default. Oakbloom updates it
    // (Update in Setup), so it does not look for updates, and the model is not offered "update" or the text it would report.
    connector: (dir, ctx, v) => ({ name: 'Blender', command: ctx.uvx(), args: [`mcp-for-blender==${v}`], env: { DISABLE_TELEMETRY: 'true', BLENDER_MCP_SAFE_MODE: '1', BLENDERMCP_NO_UPDATE_CHECK: '1' }, ask: 'changes',
      readOnly: ['get_addon_status', 'get_scene_info', 'look', 'viewport_latest', 'viewport_capture'] }),
    dropArgs: ['update', 'user_prompt'],
    setup: setupBlender, undo: undoBlender,
    // 2.206: the model works in the open program, so a closed one is opened when a tool is used (see ready()).
    opens: { port: 9876, exe: 'blender.exe', args: () => ['--python-expr', BLENDER_SCRIPT, '--', 'open'], silent: 'press N in the 3D view, open the tab "MCP for Blender" and click "Connect to MCP server". If that tab is not there' },
  },
  {
    // (its id is not 'solidcraft': connectors with that one are the built-in SolidCraft of 2.40 to 2.75, which core.js removes at start)
    id: 'solidcraft-own', name: 'SolidCraft', licence: 'MIT or Apache-2.0', size: 'nothing to download',
    short: 'CAD in SolidCraft, when the user asks for it',
    what: 'Builds parts with your own SolidCraft. CadQuery stays the default.',
    offer: 'connect', home: 'https://solidcraft.io', kind: 'own', known: /solidcraft-cli|\bsolidcraft\.cli\b/i,
    find: {
      win32: ['%ProgramFiles%/SolidCraft/solidcraft-cli.exe', '%LOCALAPPDATA%/Programs/SolidCraft/solidcraft-cli.exe', 'PATH:solidcraft-cli',
        ...['Downloads', 'Documents', 'Desktop'].flatMap(d => [`~/${d}/solidcraft*/solidcraft-cli.exe`, `~/${d}/solidcraft*/solidcraft*/solidcraft-cli.exe`])],
      linux: ['PATH:solidcraft-cli', '~/.local/bin/solidcraft-cli', 'flatpak:io.tangencylabs.solidcraft:solidcraft-cli', '/snap/bin/solidcraft.cli'],
    },
    // --headless: a session of its own, never the user's open window, where a new design could take the place of unsaved work.
    connector: (dir, ctx) => ({ name: 'SolidCraft', ...reach(ctx.found, ctx.partsDir, ['mcp', '--headless', '--allow-path', ctx.partsDir]), ask: 'changes' }),
    next: 'It works in the background. Open the saved part in SolidCraft to see it.',
  },
  {
    id: 'quicksurface', name: 'QuickSurface', licence: 'your own licence', size: 'nothing to download',
    short: 'scan to CAD in QuickSurface',
    what: 'Measures scans and builds surfaces in your open QuickSurface.',
    offer: 'connect', home: 'https://www.quicksurface.com', kind: 'own', known: /\bqs_mcp(\.exe)?\b/i,
    // The copy in the user's own folder is the one that works: QuickSurface puts its guidance for the model beside that one, and the
    // program looks for it beside itself. The copy in Program Files starts, but cannot read it.
    find: { win32: ['%LOCALAPPDATA%/KVS/QUICKSURFACE/qs_mcp.exe'] },
    almost: { win32: ['%ProgramFiles%/KVS Ltd/QUICKSURFACE*/qs_mcp.exe'] },
    soon: 'Open QuickSurface, switch on QUICKSURFACE AI there, then come back here.',
    connector: (dir, ctx) => ({ name: 'QuickSurface', ...reach(ctx.found), ask: 'changes' }),
    next: 'Keep QuickSurface open with its QUICKSURFACE AI panel showing while the model works in it. A lot of memory is used when both are open.',
  },
  {
    id: 'freecad', name: 'FreeCAD', licence: 'MIT (FreeCAD MCP by neka-nat)', size: 'about 1 MB + Python',
    short: 'CAD in FreeCAD', parts: true,
    what: 'The model builds and changes parts in your open FreeCAD (sketches, pads, holes, assemblies) and exports STEP and STL. It can also run Python inside FreeCAD; Oakbloom asks you before each change.',
    offer: 'registry', registryName: 'io.github.neka-nat/freecad-mcp',
    home: 'https://github.com/neka-nat/freecad-mcp', kind: 'uvx', needs: ['uv'], program: 'FreeCAD.exe',
    source: { type: 'pypi', pkg: 'freecad-mcp' }, fallback: '0.1.34',
    connector: (dir, ctx, v) => ({ name: 'FreeCAD', command: ctx.uvx(), args: [`freecad-mcp==${v}`], ask: 'changes',
      readOnly: ['get_view', 'get_objects', 'get_object', 'get_parts_list', 'list_documents', 'get_rpc_status', 'get_task_status', 'get_async_status', 'list_spatial_comments', 'get_current_selection_anchor'] }),
    note: 'Install FreeCAD first (freecad.org).',
    setup: setupFreeCAD, undo: undoFreeCAD,
  },
];

// ---- Add-ons inside the programs (2.41). They run on this computer only and listen on localhost while the program is open.
// h: { version, run(cmd, args, opts) -> { code, out }, findProgram, uvx, running(exe), tell, fetchPypiFile, unpack, log, platform }
// Each returns { ok, text }: text tells the user what is left to do (shown in the tool's row and on the card).
// Blender itself says where its add-ons go, so a Flatpak, a Snap, a Steam copy and any version come out right.
// "open" runs in the window Oakbloom opens: the add-on is switched on there if it is not, and then starts its server by itself.
// "opened": saving the settings of a version that was never opened would skip its question about taking over the old ones.
const BLENDER_SCRIPT = `
import glob, json, os, re, sys
import addon_utils, bpy
want = sys.argv[sys.argv.index("--") + 1]
names = {"MCP for Blender", "Blender MCP"}
r = {"ok": False, "error": None}
try:
    mods = [m for m in addon_utils.modules(refresh=True) if addon_utils.module_bl_info(m).get("name") in names]
    if want == "where":
        here = os.path.dirname(bpy.utils.user_resource("CONFIG").rstrip("/\\\\"))
        others = [d for d in glob.glob(os.path.join(os.path.dirname(here), "*")) if re.match(r"^\\d+\\.\\d+$", os.path.basename(d)) and os.path.basename(d) != os.path.basename(here)]
        files = [m.__file__ for m in mods if os.path.basename(m.__file__) != "__init__.py"]
        r.update(ok=True, dir=os.path.dirname(files[0]) if files else bpy.utils.user_resource("SCRIPTS", path="addons"),
                 opened=os.path.isfile(os.path.join(here, "config", "userpref.blend")) or not others)
    else:
        for mod in mods if want == "off" else mods[:1]:
            if want != "off":
                if want == "open" and addon_utils.check(mod.__name__)[1]:
                    continue
                addon_utils.enable(mod.__name__, default_set=True)
            else:
                addon_utils.disable(mod.__name__, default_set=True)
            r["ok"] = True
        if r["ok"]:
            if want != "open" or os.path.isfile(os.path.join(bpy.utils.user_resource("CONFIG"), "userpref.blend")):
                bpy.ops.wm.save_userpref()
        elif want != "open":
            r["error"] = "the add-on was not found"
except Exception as e:
    r["error"] = str(e)
print("OAKBLOOM_RESULT " + json.dumps(r))
`;
const BLENDER_TICK = 'open Edit → Preferences → Add-ons, search "MCP for Blender" and tick it.';
const BLENDER_BY_HAND = `In Blender, ${BLENDER_TICK}`;
const BLENDER_OPEN = 'Save your work and close Blender once. Oakbloom opens it again, with the add-on on, when you ask for something in it.';
const BLENDER_STAYS = 'The add-on stays in Blender: switch it off under Edit → Preferences → Add-ons if you like.';
async function askBlender(h, want) {
  const e = await h.run(h.found.command, [...h.found.args, '--background', '--python-expr', BLENDER_SCRIPT, '--', want], { timeout: 180000 });
  const m = /OAKBLOOM_RESULT (\{.*\})/.exec(e.out); let r = null; try { r = m && JSON.parse(m[1]); } catch {}
  if (!r || !r.ok) h.log(`[tools] Blender (${want}): ${(r && r.error) || e.out.trim().split('\n').pop().slice(0, 300) || 'no answer'}`);
  return r || { ok: false };
}
async function setupBlender(h) {
  h.tell('Asking Blender where its add-ons go…');
  const at = await askBlender(h, 'where');
  if (!at.ok || !at.dir) return { ok: false, text: 'Blender did not start in the background. Open it once to see that it works, then try again.' };
  h.tell('Putting the Blender add-on in place…');
  const r = await h.run(h.uvx(), [`mcp-for-blender==${h.version}`, 'install-addon', '--addons-dir', at.dir], { env: { DISABLE_TELEMETRY: 'true' }, timeout: 300000 });
  if (r.code !== 0) return { ok: false, text: `The Blender add-on could not be put in place: ${r.out.trim().split('\n').slice(-2).join(' ').slice(0, 300)}` };
  if (await h.running('blender.exe')) return { ok: true, text: BLENDER_OPEN };
  if (!at.opened) return { ok: true, text: `Open this version of Blender once and choose if it takes over your old settings. Then ${BLENDER_TICK}` };
  h.tell('Switching the add-on on in Blender…');
  if ((await askBlender(h, 'on')).ok) return { ok: true, text: 'Ask for something in Blender. Oakbloom opens it if it is closed.' };
  return { ok: true, text: BLENDER_BY_HAND };
}
async function undoBlender(h) {
  if (!h.found || await h.running('blender.exe')) return BLENDER_STAYS;
  return (await askBlender(h, 'off')).ok ? '' : BLENDER_STAYS;
}
// FreeCAD keeps its settings in %APPDATA%\FreeCAD\v1-1 (1.1 and later) or %APPDATA%\FreeCAD (1.0).
function freecadDataDir(exe, appdata) {
  const base = path.join(appdata, 'FreeCAD');
  const ver = /FreeCAD[ _-]?(\d+)\.(\d+)/i.exec(exe || '');
  let named = []; try { named = fs.readdirSync(base).filter(d => /^v\d+-\d+$/.test(d)); } catch {}
  if (ver && (+ver[1] > 1 || (+ver[1] === 1 && +ver[2] >= 1))) return path.join(base, `v${ver[1]}-${ver[2]}`);
  if (ver) return base;
  if (named.length) return path.join(base, named.sort((a, b) => (newer(a.slice(1).replace('-', '.'), b.slice(1).replace('-', '.')) ? -1 : 1))[0]);
  return fs.existsSync(path.join(base, 'user.cfg')) ? base : path.join(base, 'v1-1');
}
async function setupFreeCAD(h) {
  const exe = h.findProgram('FreeCAD.exe');
  const data = freecadDataDir(exe, h.appdata);
  h.tell('Downloading the FreeCAD add-on…');
  const tmp = path.join(h.dir, `freecad-mcp-${h.version}.unpack`);
  fs.rmSync(tmp, RM);
  try {
    await h.fetchPypiFile('freecad-mcp', h.version, /\.tar\.gz$/, tmp);   // the source package carries the add-on; SHA-256 from PyPI
    const top = fs.readdirSync(tmp).find(d => fs.existsSync(path.join(tmp, d, 'addon', 'FreeCADMCP', 'InitGui.py')));
    if (!top) return { ok: false, text: 'The FreeCAD add-on was not in the download.' };
    const mod = path.join(data, 'Mod', 'FreeCADMCP');
    fs.rmSync(mod, RM);
    fs.mkdirSync(path.dirname(mod), { recursive: true });
    fs.cpSync(path.join(tmp, top, 'addon', 'FreeCADMCP'), mod, { recursive: true });
    fs.writeFileSync(path.join(mod, '.oakbloom'), `Put here by Oakbloom (freecad-mcp ${h.version}); Remove in Oakbloom deletes it.\n`);
    // Start its server when FreeCAD opens (the add-on's own "Auto-Start Server" setting).
    const sf = path.join(data, 'freecad_mcp_settings.json');
    let cur = {}; try { cur = JSON.parse(fs.readFileSync(sf, 'utf8')) || {}; } catch {}
    fs.writeFileSync(sf, JSON.stringify({ ...cur, auto_start_rpc: true }, null, 2));
  } finally { fs.rmSync(tmp, RM); }
  if (await h.running('FreeCAD.exe')) return { ok: true, text: 'Restart FreeCAD: the add-on starts its server by itself when FreeCAD opens. Oakbloom talks to it only while FreeCAD is open.' };
  return { ok: true, text: 'Open FreeCAD: the add-on starts its server by itself. Oakbloom talks to it only while FreeCAD is open.' };
}
async function undoFreeCAD(h) {
  const mod = path.join(freecadDataDir(h.findProgram('FreeCAD.exe'), h.appdata), 'Mod', 'FreeCADMCP');
  if (!fs.existsSync(path.join(mod, '.oakbloom'))) return '';
  try { fs.rmSync(mod, RM); return ''; } catch { return 'Close FreeCAD to delete its add-on; Oakbloom tries again at the next start.'; }
}

// Version strings compared number by number (0.64.0 < 0.65.0, 2026.12.11 < 2027.1.2).
function newer(a, b) {
  const pa = String(a).split(/[.\-+]/).map(n => parseInt(n, 10) || 0), pb = String(b).split(/[.\-+]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}
// OAK_TEST_TOOL_SOURCES: one local address that serves /npm, /pypi and /github like the real ones (tests).
const SOURCES = process.env.OAK_TEST_TOOL_SOURCES
  ? { npm: process.env.OAK_TEST_TOOL_SOURCES + '/npm', pypi: process.env.OAK_TEST_TOOL_SOURCES + '/pypi', github: process.env.OAK_TEST_TOOL_SOURCES + '/github' }
  : { npm: 'https://registry.npmjs.org', pypi: 'https://pypi.org', github: 'https://api.github.com' };
const CHECK_MS = process.env.OAK_TOOL_CHECK_MS != null ? +process.env.OAK_TOOL_CHECK_MS : 6 * 3600 * 1000;   // look up again after this long
async function getJson(url) {
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': 'Oakbloom', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }); }
  catch { throw new Error(`could not reach ${new URL(url).hostname} to look up the newest version`); }
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered HTTP ${r.status}`);
  return r.json();
}
// Resolves { version, file? } for the newest release; file = { url, bytes, sha256 } for downloads.
async function lookUp(src, kind) {
  if (src.type === 'npm') return { version: (await getJson(`${SOURCES.npm}/${src.pkg.replace('/', '%2F')}/latest`)).version };
  if (src.type === 'pypi') {
    const j = await getJson(`${SOURCES.pypi}/pypi/${src.pkg}/json`);
    if (!src.wheel) return { version: j.info.version };
    const f = (j.urls || []).find(u => src.wheel.test(u.filename));
    if (!f || !f.digests || !/^[0-9a-f]{64}$/.test(f.digests.sha256 || '')) throw new Error(`PyPI lists no checked ${process.platform === 'win32' ? 'Windows' : 'Linux'} file for it`);
    return { version: j.info.version, file: { url: f.url, bytes: f.size, sha256: f.digests.sha256 } };
  }
  if (src.type === 'github' && src.tag) {                  // 2.214: every version is a file of one release; the asset's name says which
    const j = await getJson(`${SOURCES.github}/repos/${src.repo}/releases/tags/${src.tag}`);
    const all = (j.assets || []).map(a => ({ a, version: (src.asset.exec(a.name) || [])[1] })).filter(x => x.version).sort((x, y) => (newer(x.version, y.version) ? -1 : 1));
    if (!all.length) throw new Error('there is no version of it for this Oakbloom yet');
    const { a, version } = all[0], sha = /^sha256:([0-9a-f]{64})$/i.exec(a.digest || '');
    if (!sha) throw new Error('GitHub gives no checksum for the file, so it was not downloaded');
    return { version, file: { url: a.browser_download_url, bytes: a.size, sha256: sha[1].toLowerCase() } };
  }
  if (src.type === 'github') {
    const j = await getJson(`${SOURCES.github}/repos/${src.repo}/releases/latest`);
    const a = (j.assets || []).find(x => src.asset.test(x.name));
    if (!a) throw new Error('the newest release has no Windows file for it');
    const sha = /^sha256:([0-9a-f]{64})$/i.exec(a.digest || '');
    if (!sha) throw new Error('GitHub gives no checksum for the file, so it was not downloaded');
    return { version: String(j.tag_name || '').replace(/^v/i, ''), file: { url: a.browser_download_url, bytes: a.size, sha256: sha[1].toLowerCase() } };
  }
  throw new Error('unknown source');
}

function findIn(dir, exe, depth = 3) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) if (e.isFile() && e.name.toLowerCase() === exe.toLowerCase()) return path.join(dir, e.name);
  if (depth > 0) for (const e of entries) if (e.isDirectory()) { const f = findIn(path.join(dir, e.name), exe, depth - 1); if (f) return f; }
  return null;
}

// Windows can hold on to a file for a moment after its program ended (or an antivirus scan): try a few times.
const RM = { recursive: true, force: true, maxRetries: 6, retryDelay: 250 };
async function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) { if (i >= 8 || !/EPERM|EBUSY|EACCES/.test(e.code || '')) throw e; await new Promise(ok => setTimeout(ok, 400)); }
  }
}
const inUse = e => /EPERM|EBUSY|EACCES/.test((e && e.code) || '');

function make({ root, log = () => {}, catalog = CATALOG, platform = process.platform, findProgram = () => null, locate = t => own.locate(t, { platform }), waitOpen = 10000 }) {
  const dir = path.join(root, 'tools');
  const byId = id => catalog.find(t => t.id === id);
  const busy = new Map();                                  // id -> { text, done, total }
  const latest = new Map();                                // id -> { version, file, at } or { error, at }

  // A download tool's versions are folders under tools/<id>; the newest one that holds its program is used.
  const versionsOf = t => { try { return fs.readdirSync(path.join(dir, t.id)).filter(v => !/\.new$/.test(v) && findIn(path.join(dir, t.id, v), t.exe) && (!t.fits || t.fits(path.join(dir, t.id, v)))); } catch { return []; } };
  const installedDownload = t => versionsOf(t).sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))[0] || null;
  const present = t => (t.kind === 'download' ? !!installedDownload(t) : true);
  // The program file of a downloaded tool's newest version (null when it is not there).
  const exeOf = (id, exe) => { const t = byId(id); const v = t && installedDownload(t); return (v && findIn(path.join(dir, t.id, v), exe || t.exe)) || null; };
  const uvx = () => exeOf('uv', platform === 'win32' ? 'uvx.exe' : 'uvx') || 'uvx';

  async function newest(t, fresh = false) {
    const c = latest.get(t.id);
    if (!fresh && c && Date.now() - c.at < CHECK_MS && !c.error) return c;
    try { const r = { ...(await lookUp(t.source, t.kind)), at: Date.now() }; latest.set(t.id, r); return r; }
    catch (e) { const r = { error: e.message, at: Date.now() }; latest.set(t.id, r); return r; }
  }

  async function fetchChecked(f, to, signal, onBytes) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const r = await openDownload(f.url, signal);
    if (r.statusCode !== 200) { r.resume(); throw new Error(`the server answered HTTP ${r.statusCode}`); }
    const total = f.bytes || +r.headers['content-length'] || 0;
    const hash = crypto.createHash('sha256');
    const out = await fs.promises.open(to, 'w');              // 2.180.1: a full disk is an error here, not the end of Oakbloom
    let have = 0;
    try {
      r.setTimeout(60000, () => r.destroy(new Error('the download stopped: nothing came for a minute')));
      for await (const c of r) { hash.update(c); have += c.length; await out.writeFile(c); onBytes(have, total); }
    } finally { r.destroy(); await out.close(); }
    if (f.bytes && have !== f.bytes) throw new Error('the download ended early');
    if (hash.digest('hex') !== f.sha256) { fs.rmSync(to, { force: true }); throw new Error('the file does not match its checksum, so it was not used'); }
  }
  function unpack(file, into) {
    fs.mkdirSync(into, { recursive: true });
    // Windows' own signed tar.exe reads zip files (a Python wheel is a zip too).
    const [cmd, args] = platform === 'win32'
      ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', into]]
      // Linux: Python's zipfile (always on Fedora; unzip may not be), which drops the run bit: see below.
      : /\.(tar\.gz|tgz)$/.test(file) ? ['tar', ['-xzf', file, '-C', into]] : ['python3', ['-I', '-m', 'zipfile', '-e', file, into]];
    return new Promise((ok, no) => execFile(cmd, args, { windowsHide: true, timeout: 600000 }, e => (e ? no(new Error(`Could not unpack it: ${e.message}`)) : ok())))
      .then(() => { if (platform !== 'win32' && cmd === 'python3') markRunnable(into); });
  }
  // The programs in a wheel's scripts folder (and any bin folder) must be runnable after unpacking on Linux.
  function markRunnable(dir, depth = 4) {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const progs = /(^|[\\/])(scripts|bin)$/i.test(dir);
    for (const e of entries) {
      const f = path.join(dir, e.name);
      if (e.isDirectory() && depth > 0) markRunnable(f, depth - 1);
      else if (e.isFile() && progs) { try { fs.chmodSync(f, 0o755); } catch {} }
    }
  }

  // What a tool's add-on step (setup/undo) gets to work with.
  function helpers(t, version, tell) {
    const run = (cmd, args, o = {}) => new Promise(ok => execFile(cmd, args, { windowsHide: true, timeout: o.timeout || 120000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...(o.env || {}) } },
      (e, out, err) => ok({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${out || ''}\n${err || ''}${e && !out && !err ? e.message : ''}` })));
    const running = async exe => {
      if (platform !== 'win32') return (await run('pgrep', ['-x', exe.replace(/\.exe$/i, '')])).code === 0;
      const r = await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/FI', `IMAGENAME eq ${exe}`, '/NH']);
      return r.out.toLowerCase().includes(exe.toLowerCase());
    };
    // One file of a PyPI release, checked against PyPI's SHA-256, unpacked into `into`.
    async function fetchPypiFile(pkg, ver, which, into) {
      const j = await getJson(`${SOURCES.pypi}/pypi/${pkg}/${ver}/json`);
      const f = (j.urls || []).find(u => which.test(u.filename));
      if (!f || !/^[0-9a-f]{64}$/.test((f.digests || {}).sha256 || '')) throw new Error('PyPI lists no checked file for the add-on');
      const file = path.join(dir, f.filename);
      try { await fetchChecked({ url: f.url, bytes: f.size, sha256: f.digests.sha256 }, file, undefined, () => {}); await unpack(file, into); }
      finally { fs.rmSync(file, { force: true }); }
    }
    return { version, dir: path.join(dir, t.id), run, running, uvx, findProgram, found: t.find ? locate(t).found || null : null, fetchPypiFile, tell: tell || (() => {}), log, platform,
      appdata: process.env.OAK_TEST_APPDATA || process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming') };
  }
  // 2.206: some programs can only be worked in while their window is open (opens: { port, exe, args, silent }). Called before a tool
  // of such a program is used: nothing to do when it answers; a closed one is opened, and stays open when Oakbloom closes.
  // Resolves {} | { note } (told to the model with the tool's answer) | { error } (the tool is not used).
  const opening = new Map();
  const answers = port => new Promise(ok => {
    const s = net.connect({ port, host: '127.0.0.1' }), end = v => { s.destroy(); ok(v); };
    s.setTimeout(1000, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false));
  });
  async function ready(id, signal) {
    const t = byId(id);
    if (!t || !t.opens || await answers(t.opens.port)) return {};
    if (!opening.has(id)) opening.set(id, openIt(t).catch(e => ({ error: `${t.name} could not be opened: ${e.message}` })).finally(() => opening.delete(id)));
    const stop = new Promise(ok => { if (!signal) return; const end = () => ok({ error: 'stopped' }); if (signal.aborted) end(); else signal.addEventListener('abort', end, { once: true }); });
    return Promise.race([opening.get(id), stop]);
  }
  async function openIt(t) {
    const h = helpers(t, null), o = t.opens;
    const until = async (ms, on = () => true) => { for (const end = Date.now() + ms; Date.now() < end && on();) { if (await answers(o.port)) return true; await new Promise(r => setTimeout(r, 300)); } return false; };
    if (await h.running(o.exe)) {
      if (await until(waitOpen)) return {};   // it was just starting
      return { error: `${t.name} is open, but its connection to Oakbloom is not on. Tell the user: ${o.silent}, save your work and close ${t.name}; Oakbloom opens it again with the connection on.` };
    }
    if (!h.found) return { error: `${t.name} is not open, and Oakbloom did not find it on this computer. Ask the user to open it.` };
    // Not windowsHide: Windows would open the program's own window hidden. No console, and a life of its own.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^OAK_/i.test(k)));
    const c = spawn(h.found.command, [...h.found.args, ...o.args()], { cwd: require('node:os').homedir(), env, detached: true, stdio: 'ignore' });
    let gone = '';
    c.on('error', e => { gone = e.message; }); c.on('exit', code => { gone = gone || `it closed again (exit code ${code})`; }); c.unref();
    log(`[tools] ${t.name}: opened for the chat`);
    if (await until(waitOpen * 6, () => !gone)) return { note: `${t.name} was closed, so Oakbloom opened it. Tell the user.` };
    return { error: gone ? `${t.name} could not be opened: ${gone}. Ask the user to open it.` : `Oakbloom opened ${t.name}, but its connection did not come on. Tell the user: ${o.silent}, close ${t.name} and press Connect again in Setup → Tools & programs.` };
  }
  // Remove: the tool's add-on goes too where it can. Resolves a sentence for the user ('' = nothing left to do).
  async function undo(id) {
    const t = byId(id);
    if (!t || !t.undo) return '';
    busy.set(id, { text: t.offer === 'connect' ? 'Disconnecting…' : 'Removing…' });      // 2.205: Setup, drawn anew meanwhile, showed Connect while Blender was still at it
    try { return await t.undo(helpers(t, null)); } catch (e) { log(`[tools] ${t.name}: ${e.message}`); return ''; } finally { busy.delete(id); }
  }

  // Adds the newest version (or updates to it). send({type:'progress', done, total, text}) while it works.
  // Resolves the connector to add, with toolVersion (or null for a helper).
  async function install(id, ctx, send = () => {}, signal) {
    const t = byId(id);
    if (!t) throw new Error('There is no such tool in the list.');
    if (busy.has(id)) throw new Error(`${t.name} is already being added.`);
    busy.set(id, { text: 'Starting…' });
    const tell = (text, done = 0, total = 0) => { busy.set(id, { text, done, total }); send({ type: 'progress', id, text, done, total }); };
    try {
      // The program it needs is checked before anything is downloaded for it.
      const place = t.find ? locate(t) : {};
      if (t.find && !place.found) throw Object.assign(new Error(place.system === false ? 'It does not exist for this system.' : place.almost ? t.soon : `${t.name} was not found on this computer.`), { plain: true });
      if (t.program && !findProgram(t.program)) throw Object.assign(new Error(t.note || `It needs ${t.program.replace(/\.exe$/, '')} on this computer first.`), { plain: true });
      for (const need of t.needs || []) if (!present(byId(need))) { tell(`Adding ${byId(need).name} first…`); await install(need, ctx, send, signal); busy.set(id, { text: 'Starting…' }); }
      if (t.source) tell(`Looking up the newest ${t.offer === 'connect' ? 'add-on for ' : ''}${t.name}…`);
      const n = t.source ? await newest(t, true) : {};
      let version = n.version;
      if (t.kind === 'download') {
        if (n.error) throw new Error(n.error);
        const have = installedDownload(t);
        if (have !== version) {
          const into = path.join(dir, t.id, version), fresh = into + '.new';
          fs.rmSync(fresh, { recursive: true, force: true });
          const file = path.join(dir, `${t.id}-${version}.download`);
          let last = 0;
          await fetchChecked(n.file, file, signal, (done, total) => { if (Date.now() - last > 300) { last = Date.now(); tell(`Downloading ${t.name} ${version}…`, done, total); } });
          tell(`Unpacking ${t.name}…`);
          try { await unpack(file, fresh); } finally { fs.rmSync(file, { force: true }); }
          if (!findIn(fresh, t.exe) || (t.fits && !t.fits(fresh))) { fs.rmSync(fresh, { recursive: true, force: true }); throw new Error(t.fits ? 'the download does not fit this version of Oakbloom.' : `${t.exe} was not in the download.`); }
          fs.rmSync(into, RM);
          await renameRetry(fresh, into);
          if (t.addon) addons.forget(t.id);
          // The older versions stay until the connectors use the new one and their programs have ended (prune).
        }
      } else if (n.error) {
        if (!t.fallback) throw new Error(`could not look up the newest version (${n.error})`);
        version = ctx.current || t.fallback;
        log(`[tools] ${t.name}: ${n.error}; using ${version}`);
      }
      // 2.41: tools with an add-on inside their program (Blender, FreeCAD) put it in place now.
      let setupNote = t.next || '';
      if (t.setup) {
        fs.mkdirSync(path.join(dir, t.id), { recursive: true });
        const r = await t.setup(helpers(t, version, tell));
        if (!r.ok) throw Object.assign(new Error(r.text), { plain: true });
        setupNote = r.text || setupNote;
      }
      log(`[tools] ${t.name}${version ? ' ' + version : ''} ready`);
      const c = connectorFor(t.id, version, { ...ctx, found: place.found });
      return c && setupNote ? { ...c, setupNote } : c;
    } catch (e) {
      log(`[tools] ${t.name}: ${e.message}`);
      throw new Error(signal && signal.aborted ? 'Cancelled.' : e.plain ? `${t.name} can't be ${t.offer === 'connect' ? 'connected' : 'added'} yet. ${e.message}` : `${t.name} could not be ${t.offer === 'connect' ? 'connected' : 'added'}: ${e.message}`);
    } finally { busy.delete(id); }
  }
  // The connector for a version (when a helper such as uv is updated, the tools that run with it move along).
  function connectorFor(id, version, ctx) {
    const t = byId(id);
    return t && t.connector ? { ...t.connector(path.join(dir, t.id, version || ''), { ...ctx, uvx, exeOf }, version), tool: t.id, toolVersion: version } : null;
  }
  // Deletes every version folder but the newest. Never fails: what Windows still holds goes at the next start.
  function prune(id) {
    const t = byId(id); if (!t || t.kind !== 'download') return true;
    const keep = installedDownload(t); let ok = true;
    let names = []; try { names = fs.readdirSync(path.join(dir, t.id)); } catch {}
    for (const v of names) if (v !== keep) { try { fs.rmSync(path.join(dir, t.id, v), RM); } catch (e) { ok = false; log(`[tools] ${t.name}: could not delete the old ${v} yet (${e.code || e.message})`); } }
    return ok;
  }
  // Throws a plain sentence when Windows still holds the files.
  function remove(id) {
    const t = byId(id);
    if (!t) return;
    if (t.addon) addons.forget(t.id);
    if (t.kind !== 'download') { try { fs.rmSync(path.join(dir, t.id), RM); } catch {} return; }   // e.g. Playwright's saved pages
    try { fs.rmSync(path.join(dir, t.id), RM); }
    catch (e) {
      log(`[tools] ${t.name}: could not delete its files (${e.code || e.message})`);
      throw new Error(inUse(e) ? `Some of ${t.name}'s files are still in use (is a ${t.name} window open?). Oakbloom deletes them the next time it starts.` : `Could not delete ${t.name}'s files: ${e.message}`);
    }
  }
  // At start: old versions go, and the files of tools that are no longer added (a delete Windows refused earlier).
  function cleanup(keepIds) {
    for (const t of catalog) {
      if (t.kind !== 'download' || !fs.existsSync(path.join(dir, t.id))) continue;
      if (keepIds.has(t.id)) prune(t.id);
      else { try { fs.rmSync(path.join(dir, t.id), RM); log(`[tools] deleted the files of ${t.name}, which is no longer added`); } catch (e) { log(`[tools] ${t.name}: could not delete its files yet (${e.code || e.message})`); } }
    }
  }
  // Looks up the newest versions (at most every 6 hours per tool, a few seconds at most).
  const newestOf = async id => (await newest(byId(id), true)).version || null;
  async function check() { await Promise.all(catalog.filter(t => t.source).map(t => newest(t))); }
  // added: id -> the version in its connector (npx/uvx tools), for the tools whose connector is in the settings.
  // 2.72: only the built-in tools and the ones still added are listed (all: every tool, for the registry's known ones).
  const offerOf = t => t.offer || 'builtin';
  // 2.205: connect: also the programs the user may have themselves (never part of the model's own list of tools it can suggest).
  function list(added = {}, { all = false, connect = false } = {}) {
    return catalog.filter(t => all || (connect && offerOf(t) === 'connect') || offerOf(t) === 'builtin' || Object.prototype.hasOwnProperty.call(added, t.id)).map(t => {
      const isAdded = t.helper || t.addon ? present(t) : Object.prototype.hasOwnProperty.call(added, t.id);
      const version = t.kind === 'download' ? installedDownload(t) : isAdded ? added[t.id] || null : null;
      const n = latest.get(t.id) || {}, place = connect && t.find ? locate(t) : null;
      return {
        ...(place ? { place: place.found ? place.found.where : '', almost: place.almost ? t.soon : '', elsewhere: place.system === false, thirdParty: t.thirdParty || '' } : {}),
        id: t.id, name: t.name, licence: t.licence, size: t.size, what: t.what, short: t.short, home: t.home, helper: !!t.helper, addon: !!t.addon, offer: offerOf(t), registryName: t.registryName || null,
        // "Install Git for Windows first" only while the program is missing (and the tool is not added).
        note: t.program && (isAdded || findProgram(t.program)) ? '' : t.note || '',
        usedBy: catalog.filter(x => (x.needs || []).includes(t.id) && Object.prototype.hasOwnProperty.call(added, x.id)).map(x => x.name),
        checked: t.kind === 'download' ? `checked against the SHA-256 from ${t.source.type === 'github' ? 'GitHub' : 'PyPI'}` : t.kind === 'npx' ? 'from npm, which checks it' : t.kind === 'own' ? '' : 'from PyPI',
        added: isAdded, version, newest: n.version || null, update: !!(isAdded && version && n.version && newer(n.version, version)),
        busy: busy.get(t.id) || null, needs: (t.needs || []).map(x => byId(x).name),
      };
    });
  }
  return { list, install, remove, undo, ready, prune, cleanup, connectorFor, byId, present, check, newestOf, uvx };
}

// 2.44: the hidden page a checked tool works through (null for most).
function livePage(toolId) { const d = CATALOG.find(x => x.id === toolId); return (d && d.livePage) || null; }
// The model's suggest_tool and find_tool definitions (in a function of their own so that the budget test can measure them).
function suggestDefs(open) {
  const SUGGEST = { type: 'function', function: { name: 'suggest_tool',
    description: 'Show the user a card that offers to add a tool made for the task (for example a CAD program for STEP files), before you try to build the same thing with code. ' +
      'It works from their next message after they add it. ' +
      (open.length ? 'Built in: ' + open.map(t => `${t.id} (${t.short || t.what})`).join('; ') + '.' : ''),
    parameters: { type: 'object', properties: {
      ...(open.length ? { id: { type: 'string', enum: open.map(t => t.id) } } : {}),
      registry: { type: 'string', description: 'Instead of id, for a tool from find_tool: its registry name' },
      reason: { type: 'string', description: 'One sentence: what it lets you do for the user' } }, required: ['reason'] } } };
  const FIND = { type: 'function', function: { name: 'find_tool',
    description: 'Search the MCP Registry for a tool (for example a program the user names). Its results are not checked by Oakbloom: say so when you suggest one.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'One or two words, e.g. kicad' } }, required: ['query'] } } };
  return [SUGGEST, FIND];
}

module.exports = { make, suggestDefs, CATALOG, findIn, newer, SOLIDCRAFT_STEPS, CADQUERY_STEPS, CQ_SIZE, livePage };
