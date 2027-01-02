// Oakbloom Core - milestone 2.1, the chat core.
// Plain JavaScript on the official Node.js: no packages, nothing compiled, so Smart App Control
// only ever sees the signed node.exe. Listens on 127.0.0.1 only and requires a per-launch key.
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const platform = require('./lib/platform');   // 2.75: Windows or Linux (Fedora GNOME)
const stream = require('./lib/stream');       // 2.111: open lines of events to the page

const PORT = Number(process.env.OAK_PORT || 3090);
const TOKEN = process.env.OAK_TOKEN || '';
const DATA = process.env.OAK_DATA || path.join(os.homedir(), '.oakbloom2');
const UI = path.join(__dirname, 'ui');
const VERSION = '2.225.0';

if (!TOKEN || TOKEN.length < 32) {
  console.error('OAK_TOKEN is missing. Start Oakbloom with start.ps1.');
  process.exit(1);
}
fs.mkdirSync(DATA, { recursive: true });

// The engine: Oakbloom runs the signed llama.cpp build itself, hidden, with its own settings file.
const engine = require('./lib/engine');
const ROOT = process.env.OAK_ROOT || path.dirname(DATA);
engine.configure({ presetsFile: path.join(DATA, 'models.ini'), logDir: path.join(ROOT, 'logs'), pidFile: path.join(ROOT, 'engine.pid') });
const LLAMA = engine.URL;

const llama = require('./lib/llama').makeClient(LLAMA);
// The voice engine frees its memory after 10 minutes without reading anything aloud.
let voiceTimer = null;
function voiceUsed() { clearTimeout(voiceTimer); voiceTimer = setTimeout(() => engine.stopVoice(), 10 * 60 * 1000); voiceTimer.unref && voiceTimer.unref(); }   // speaking on the processor (2.15)
const agent = require('./lib/agent');
const summary = require('./lib/summary');
const ctx = require('./lib/ctx');
const pastchats = require('./lib/pastchats');
const folders = require('./lib/folders');
const userFolders = folders.make(() => readSettings().folders);
const { makeTools } = require('./lib/tools');
// 2.37: connectors, programs that give the model tools through MCP (e.g. SolidCraft).
// 2.162: the user's Oakbloom folder in Documents, with everything made here: Pictures, Videos, Sound, Workspace and Parts.
const homes = require('./lib/home'), HOME_FILE = path.join(DATA, 'settings.json'), documentsNow = () => process.env.OAK_DOCS || platform.documentsFolderNow();
let HOME = homes.setUp({ settingsFile: HOME_FILE, documents: documentsNow, log: t => console.log(t) });
// 2.163: where the models are: the standard places, or the folder chosen in Setup → Model (moveModels, further down).
const modelhome = require('./lib/modelhome');
let modelBase = (() => { try { return String(JSON.parse(fs.readFileSync(HOME_FILE, 'utf8')).modelsFolder || ''); } catch { return ''; } })();
const modelPlaces = (base = modelBase) => modelhome.places(base, { root: ROOT, dataDir: DATA });
const modelsAway = () => !!modelBase && !modelhome.isDir(modelBase);   // its disk is not connected
require('./lib/engine').setModels(modelPlaces().chat, modelsAway);
// 2.37: STL, STEP… in a message are saved where the user finds them, and connectors may use them.
let PARTS_DIR = process.env.OAK_PARTS || HOME.parts;
let cadfiles = require('./lib/cadfiles').make(PARTS_DIR);
// 2.44: hidden pages for tools that work through a web page (ScanRuler), shown live in the side panel on request.
const browser = require('./lib/browser').make({ log: t => console.log(t) });   // 2.110: the browser pane
const livepages = require('./lib/livepage').make({ dataDir: DATA, log: t => console.log(t) });
const connectors = require('./lib/mcp').make({ getConnectors: () => readSettings().connectors, log: t => console.log(t), appVersion: VERSION, partsDir: PARTS_DIR, designOf: chatId => agent.openDesign(store.messages(chatId), PARTS_DIR), designsOf: chatId => agent.builtDesigns(store.messages(chatId)),
  ready: (conn, signal) => (conn.tool ? toolbox.ready(conn.tool, signal) : {}),   // 2.206
  dropArgsOf: conn => { const id = toolOf(conn); const d = id && regCatalog().find(x => x.id === id); return (d && d.dropArgs) || []; },
  // 2.101: the chats that are open in a window now: a program such a chat works with is not stopped for being idle.
  openChats: () => new Set([...presence].map(r => r.oakChat).filter(Boolean)),
  pages: livepages, livePageOf: conn => { const id = toolOf(conn); const d = id && regCatalog().find(x => x.id === id); return (d && d.livePage) || null; } });
// 2.76: SolidCraft is no longer part of Oakbloom (2026-12-18: CadQuery builds the parts). Its window tab (2.68) and
// its pictures in the side panel went with it; the side panel still shows a tool's hidden page when a tool has one.
// 2.40: the tool list (Setup → Tools & programs, and the model's suggest_tool card); since 2.72 only built-in tools and
// registry tools Oakbloom knows how to set up (see toolbox.js). OAK_TEST_TOOLS: a test catalog.
const addons = require('./lib/addons'); addons.configure(path.join(ROOT, 'tools'));   // 2.214: Scan to CAD, with versions of its own
const toolboxLib = require('./lib/toolbox');
const toolbox = toolboxLib.make({ root: ROOT, log: t => console.log(t), findProgram: exe => (exe === 'browser' ? require('./lib/preview').browserPath() : require('./lib/mcp').findProgram(exe)),
  ...(process.env.OAK_TEST_TOOLS ? { catalog: require(path.resolve(process.env.OAK_TEST_TOOLS)) } : {}) });
// 2.81: listening (speech to text) with whisper.cpp in a Python set up by uv: KB-Whisper small for Swedish, Whisper
// small for other languages, Silero voice detection. Replaces Gemma 4 E2B (see lib/listen.js).
const listen = require('./lib/listen').make({ models: () => modelPlaces().listening, dataDir: DATA, logDir: path.join(ROOT, 'logs'), toolbox, log: t => console.log(t) });
// A connector added by hand before 2.40 (same name as a tool in the list) counts as that tool.
// 2.205: so does one that runs a program from "Connect your programs", whatever name it was given.
const toolOf = c => { if (c.unchecked) return undefined; if (c.tool) return c.tool; const all = regCatalog(), line = [c.command, ...(c.args || [])].join(' ');
  return (all.find(t => t.name.toLowerCase() === String(c.name).toLowerCase()) || all.find(t => t.known && t.known.test(line)) || {}).id; };
// id -> the tool version in its connector (for npx/uvx tools; downloads know theirs from their folder).
const addedTools = () => Object.fromEntries((readSettings().connectors || []).filter(toolOf).map(c => [toolOf(c), c.toolVersion || null]));
// Adds a tool from the list and its connector (once). send gets the progress.
async function addTool(id, send, signal) {
  // 2.72: a tool that is no longer offered (Git, Blender) can still be updated while it is added, but not added anew.
  const def = toolbox.byId(id);
  if (def && def.offer === 'retired' && !Object.prototype.hasOwnProperty.call(addedTools(), id)) throw new Error(`${def.name} is no longer offered. Search the MCP Registry instead.`);
  // 2.214: Scan to CAD builds with CadQuery, which comes along when it is not there.
  if (def && def.addon && !cadAdded()) await addTool('cadquery', send, signal);
  const conn = await toolbox.install(id, { partsDir: PARTS_DIR, browser: require('./lib/preview').browserPath(), current: addedTools()[id] }, send, signal);
  if (def && def.addon) {                                    // the running CAD program knows only the add-on it started with
    writeSettings({ scanToCad: 'here' });
    await connectors.stopHard((readSettings().connectors || []).filter(c => toolOf(c) === 'cadquery').map(c => c.id));
  }
  if (!conn) { await switchTools(id); return null; }   // a helper (uv): the tools that run with it move to the new version
  // 2.205: a program of the user's own is started once before it counts as connected.
  if (def && def.offer === 'connect') {
    send({ type: 'status', text: `Checking that ${def.name} answers…` });
    const t = await connectors.test({ id: 'check', ...conn });
    if (signal && signal.aborted) throw new Error('Cancelled.');
    if (!t.ok) throw new Error(`${def.name} was found, but did not start as a connector: ${t.error}`);
  }
  const list = readSettings().connectors || [];
  const old = list.find(c => toolOf(c) === id);
  if (!old && list.length >= 20) throw new Error('At most 20 connectors can be added. Remove one in Setup first.');
  const item = { ...(old || {}), ...conn, enabled: true, ask: (old && old.ask) || conn.ask || 'changes', notes: (old && old.notes) || conn.notes || '' };
  writeSettings({ connectors: old ? list.map(c => (c === old ? item : c)) : [...list, item] });
  console.log(`[connector] ${old ? 'updated' : 'added'} ${conn.name} from the tool list`);
  await switchTools(id);
  return item;
}
// 2.40: after a tool (or uv) got a new version: the connectors that run with it move to it, the programs still
// running from the old folder end, and only then the old folder goes (Windows keeps a running program's files).
async function switchTools(id) {
  const deps = toolbox.list(addedTools()).filter(x => x.added && !x.helper && (toolbox.byId(x.id).needs || []).includes(id)).map(x => x.id);
  let list = readSettings().connectors || [];
  for (const d of deps) {
    const c = list.find(x => toolOf(x) === d); if (!c) continue;
    const fresh = toolbox.connectorFor(d, c.toolVersion, { partsDir: PARTS_DIR, browser: require('./lib/preview').browserPath() });
    if (fresh && (fresh.command !== c.command || JSON.stringify(fresh.args) !== JSON.stringify(c.args))) { list = list.map(x => (x === c ? { ...c, command: fresh.command, args: fresh.args } : x)); console.log(`[connector] ${c.name} now runs with the new ${toolbox.byId(id).name}`); }
  }
  writeSettings({ connectors: list });
  const ids = (readSettings().connectors || []).filter(c => [id, ...deps].includes(toolOf(c))).map(c => c.id);
  await connectors.stopHard(ids);
  connectors.sync();
  toolbox.prune(id);
}
// The model's suggest_tool: it can only show the user a card with an Add button, never install anything itself.
// 2.42: find_tool looks further, in the official MCP Registry; what it finds is offered as unchecked.
const registry = require('./lib/registry');
const { norm } = require('./lib/appnames');
const programs = require('./lib/programs').make({ log: t => console.log(t) });
const regCatalog = () => toolboxLib.CATALOG.concat(process.env.OAK_TEST_TOOLS ? require(path.resolve(process.env.OAK_TEST_TOOLS)) : []);
const addedUnchecked = () => new Set((readSettings().connectors || []).map(c => c.unchecked).filter(Boolean));
const cadAdded = () => Object.prototype.hasOwnProperty.call(addedTools(), 'cadquery');
const cadReady = () => (readSettings().connectors || []).some(c => c && c.enabled !== false && toolOf(c) === 'cadquery');
// 2.207: Stop is heard while a package list or the registry is read. Those took up to minutes on a slow network, and the answer went on until
// they were done. The reading itself ends on its own time limit, and what it found is remembered for the next question.
function untilStop(p, signal) {
  if (!signal) return p;
  p.catch(() => {});
  return new Promise((ok, no) => {
    const end = () => no(new Error('stopped')); if (signal.aborted) return end();
    signal.addEventListener('abort', end, { once: true });
    p.then(ok, no).finally(() => signal.removeEventListener('abort', end));
  });
}
// 2.214: the card that offers Scan to CAD, when a CAD part of a scan is wanted and the add-on is not here (agent.js). file: that scan.
function scanCard(file) {
  const t = toolbox.list(addedTools()).find(x => x.id === 'scan-to-cad');
  if (!t || t.added) return null;
  return { ok: true, sources: [], query: t.name, summary: 'card shown', suggest: { id: t.id, name: t.name, what: t.what, licence: t.licence, size: cadAdded() ? t.size : `about ${toolboxLib.CQ_SIZE} with CadQuery, the program it builds with`, goOn: true, file },
    text: 'A card with an "Add Scan to CAD" button is now shown to the user. Do not say it is added: tell them that Oakbloom makes the part once they press it.' };
}
// 2.214: until 2.213 the scan build was part of the app. Who had CadQuery then gets the add-on by itself, in the background, so that
// nothing they had is gone after the update; the same when the app was updated and the add-on that is here does not fit it any more.
// Offline it is tried again at the next start and when a scan is attached. scanToCad in the settings: 'wanted' until it is here,
// 'here' (gone without Remove, as when an earlier Oakbloom tidied it away: wanted again), 'no' for who never had it or removed it.
let gettingScan = null;
function getScanAddon() {
  if (gettingScan) return gettingScan;
  if (addons.dirOf('scan-to-cad')) return null;
  let old = false; try { old = fs.readdirSync(path.join(ROOT, 'tools', 'scan-to-cad')).some(v => /^\d+\.\d+\.\d+$/.test(v)); } catch {}
  const was = readSettings().scanToCad, now = was === 'wanted' || was === 'here' || old || (was === undefined && cadAdded()) ? 'wanted' : 'no';
  if (now !== was) writeSettings({ scanToCad: now });
  if (now === 'no' || !cadAdded()) return null;
  gettingScan = addTool('scan-to-cad', () => {}).then(() => console.log('[addon] Scan to CAD has versions of its own now; it was added by itself'), e => console.log(`[addon] Scan to CAD could not be added yet: ${e.message}`)).finally(() => { gettingScan = null; });
  return gettingScan;
}
// 2.215: an add-on that is older than the one that came out with this Oakbloom is replaced in the background, once at each start until it
// is done. Not while an answer is written; the one that is here works on when there is no network or the download fails.
function updateScanAddon() {
  const dir = addons.dirOf('scan-to-cad'), have = dir && dir.startsWith(path.join(ROOT, 'tools') + path.sep) ? addons.read(dir) : null, want = addons.WITH['scan-to-cad'];
  if (!have || gettingScan || !addons.above(want, have.version)) return;
  if (running.size) { setTimeout(updateScanAddon, 60000).unref(); return; }
  gettingScan = toolbox.newestOf('scan-to-cad').then(async v => {
    if (!v || !addons.above(v, have.version)) return console.log(`[addon] Scan to CAD ${have.version} stays for now: ${v ? 'no newer one is out' : 'the newest could not be looked up'}`);
    await addTool('scan-to-cad', () => {}); console.log(`[addon] Scan to CAD ${have.version} was replaced by ${v}, which belongs to this Oakbloom`);
  }).catch(e => console.log(`[addon] Scan to CAD ${have.version} stays for now: ${e.message}`)).finally(() => { gettingScan = null; });
}
function suggestTools(chat = null) {
  const added = addedTools();
  // 2.46: a program that is already connected (also one set up by hand, not from the list) is never suggested again.
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const connected = new Set((readSettings().connectors || []).filter(c => c && c.enabled !== false).map(c => norm(c.name)));
  const open = toolbox.list(added).filter(t => !t.helper && !t.addon && !t.added && !connected.has(norm(t.name)));
  // 2.198: a part wanted in a CAD program that is not here (programs.cad): the card for CadQuery, whose button also goes on with the job.
  const cadOpen = () => open.some(t => t.id === 'cadquery') && !(chat && chat().cadShown);
  async function cadCard(p) {
    if (!p || p.cad === undefined) return p;
    const r = await self.execute('suggest_tool', { id: 'cadquery', reason: p.cad ? `It makes the part here on your computer. You can open its STEP file in ${p.cad}.` : '' }); if (!r.suggest) return null;
    return { ...r, sources: [], query: p.cad, summary: p.cad && !p.without ? 'not on this computer' : r.summary, suggest: { ...r.suggest, goOn: true }, text: (p.cad && !p.without ? `${p.cad} was not found on the user's computer, and you cannot work in it. ` : '') + r.text,
      cad: p.cad, without: p.without };
  }
  // A tool looked for or suggested that works in a CAD program which is not on this computer: CadQuery makes the part instead (2.203: a
  // model with CadQuery there still offered an unchecked SolidCraft tool, and built nothing).
  async function insteadOfCad(text) {
    const missing = (cadOpen() || cadReady()) && programs.cadMissing(text, chat()); if (!missing) return null;
    if (cadReady()) return { ok: true, sources: [], summary: 'not on this computer', text: `${missing} was not found on the user's computer, and no tool can work in it without it. Make the part with CadQuery, which you have, and say so: its STEP file opens in ${missing}.` };
    return cadCard(await programs.cad({ ...chat(), cadOpen: true }) || { cad: missing });
  }
  // 2.205: a program the user has and that can be connected ("Connect your programs"): a card with Connect, once per chat, instead of the one
  // that goes on in "This computer", where the model would write scripts for a second, hidden copy of it. want: what is to be connected.
  const canConnect = want => { const q = norm(want); return q ? toolbox.list(addedTools(), { connect: true }).find(t => t.offer === 'connect' && !t.added && t.place && q.includes(norm(t.name)) && !connected.has(norm(t.name))) : null; };
  const connectCard = (t, keys) => ({ ok: true, sources: [], summary: 'can be connected', query: t.name, suggest: { id: t.id, name: t.name, what: t.what, licence: t.licence, size: t.size, note: t.thirdParty, connect: true, goOn: true, keys },
    text: `${t.name} is on the user's computer but not connected to Oakbloom. A card with a "Connect" button is now shown to the user. Do not say it is connected: tell them that you can work in ${t.name} once they press it.` });
  const orConnect = p => { const t = p && p.install && p.install.installed && !p.install.already && canConnect(p.install.name); return t ? connectCard(t, p.install.keys) : p; };
  const self = { cadCard, cadOpen, orConnect, DEFS: toolboxLib.suggestDefs(open), has: n => n === 'suggest_tool' || n === 'find_tool',
    label: (n, a) => n === 'find_tool' ? `Looking up tools for ${require('./lib/plainsteps').cut(a && a.query, 40)}` : `Suggesting ${(toolbox.byId(a && a.id) || {}).name || (a && (a.registry || a.id) ? String(a.registry || a.id).split('/').pop() : 'a tool')}`,
    async execute(n, a, signal) {
      try { return await untilStop(self.find(n, a), signal); }
      catch (e) { if (signal && signal.aborted) return { ok: false, sources: [], summary: 'stopped', text: 'The user pressed Stop.' }; throw e; }
    },
    async find(n, a) {
      if (n === 'find_tool') {
        const song = chat && !/\b(mcp|connector|koppling)/i.test(chat().last) && music.named(a && a.query); if (song) return song;   // 2.207: "a song with ACE-Step"
        const p = orConnect(chat && await programs.offer(a && a.query, chat())); if (p) return p;         // 2.182: a program for the computer itself
        const c = chat && await insteadOfCad(a && a.query); if (c) return c;
        // 2.205: the user's own program, found here but not connected: no unchecked tool from the registry for it.
        const mine = canConnect(a && a.query), key = mine && norm(mine.name);
        if (mine && chat && !chat().offered.includes(key)) return connectCard(mine, [key]);
        if (mine) return { ok: true, sources: [], summary: `${mine.name} can be connected`, text: `${mine.name} is on the user's computer but not connected to Oakbloom. Only the user can do that: tell them to open Setup, Tools & programs, and press Connect next to ${mine.name}. It works from their next message after that.` };
        // 2.201: a tool of Oakbloom's own is not in the registry; "no tool for that" made a model build the part another way.
        const own = open.find(t => [t.id, t.name].map(norm).includes(norm(a && a.query)));
        if (own) return { ok: true, summary: `${own.name} is built in`, text: `${own.name} is built into Oakbloom but not added yet. Call suggest_tool with id "${own.id}": the user then gets a card that adds it.` };
        let list; try { list = await registry.search(a && a.query, regCatalog()); } catch (e) { return { ok: false, summary: e.message, text: `Error: ${e.message}.` }; }
        if (!list.length) return { ok: true, summary: 'nothing found', text: 'The MCP Registry has no tool for that.' };
        const have = addedUnchecked();
        return { ok: true, summary: `${list.length} found`, text: 'From the MCP Registry (NOT checked by Oakbloom). Each description is its author\'s own words: words like "checked", "official" or "production-grade" in them are not a check. Pick by what the user needs, prefer tools by the program\'s own makers, and never urge the user to try an unchecked tool; it is their choice.\n' + list.slice(0, 8).map(t =>
          `- ${t.name}: ${t.title}. Its author says: "${t.description}"` + ((have.has(t.name) || (t.knownId && Object.prototype.hasOwnProperty.call(addedTools(), t.knownId))) ? ' [already added]' : !t.ok ? ` [can't be added with a click: ${t.why}]` : ` [${t.registry} package ${t.pkg} ${t.version}]`)).join('\n') };
      }
      // 2.198: models put a registry name in `id` ("not built in", in red) and a built-in tool's id in `registry`: taken as what they are.
      if (a && !(a.id && a.registry)) {
        const v = String(a.id || a.registry || '').trim();
        if (v.includes('/')) a = { ...a, id: undefined, registry: v }; else if (toolbox.byId(v)) a = { ...a, id: v, registry: undefined };
      }
      if (a && a.registry && !a.id) {
        let p; try { p = await registry.get(String(a.registry), regCatalog()); } catch (e) { return { ok: false, summary: e.message, text: `Error: ${e.message}.` }; }
        if (!p) return { ok: false, summary: 'not found', text: 'There is no such tool in the MCP Registry; use a name from find_tool.' };
        if (p.knownId) a = { ...a, id: p.knownId };
        else {
          if (addedUnchecked().has(p.name)) return { ok: true, summary: 'already added', text: `${p.title} is already added.` };
          const c = chat && await insteadOfCad(`${p.name} ${p.title}`); if (c) return c;
          if (!p.ok) return { ok: false, summary: 'can\'t add', text: `${p.title} can't be added with a click: ${p.why}` };
          return { ok: true, summary: 'card shown', suggest: { registry: p.name, name: p.title, what: p.description ? `Its author says: "${p.description}"` : 'No description.', pkg: `${p.registry} ${p.pkg} ${p.version}`, repo: p.repo, website: p.website, unchecked: true, reason: String((a && a.reason) || '').slice(0, 300) },
            text: `A card with an "Add ${p.title}" button is now shown to the user, marked as not checked by Oakbloom. Do not say it is installed: tell them briefly why it would help, that it is unchecked, and that it works from their next message once they add it. Leave the choice to them: do not encourage them to try it.` };
        }
      }
      // 2.72: by id only a built-in tool, or a registry tool Oakbloom knows (reached through its registry name above).
      const t = toolbox.list(addedTools(), { all: true }).find(x => x.id === (a && a.id) && (x.offer === 'builtin' || (x.offer === 'registry' && a.registry)));
      if (!t) return { ok: false, summary: 'not built in', text: `${a && a.id ? 'That is not a built-in tool' : 'Give an id or a registry name'}. ${open.length ? `The ids: ${open.map(x => `"${x.id}" (${x.short || x.what})`).join('; ')}. ` : ''}For another tool, use find_tool to search the MCP Registry, then call suggest_tool with a name from its list as registry.` };
      if (t.added) return { ok: true, summary: 'already added', text: `${t.name} is already added.` };
      return { ok: true, summary: 'card shown', suggest: { id: t.id, name: t.name, what: t.what, licence: t.licence, size: t.size, note: t.note, registry: t.offer === 'registry' ? t.registryName : undefined, reason: String((a && a.reason) || '').slice(0, 300) },
        text: `A card with an "Add ${t.name}" button is now shown to the user. Do not say it is installed: tell them briefly why it would help, and that it works from their next message once they add it.` };
    } };
  return self;
}
// 2.42: adds an unchecked tool from the MCP Registry (the user clicked Add). Python ones get uv (built in) first.
async function addRegistryTool(name, send, signal) {
  const p = await registry.get(name, regCatalog());
  if (!p) throw new Error('That tool is not in the MCP Registry any more.');
  if (p.knownId) return addTool(p.knownId, send, signal);
  if (!p.ok) throw new Error(`${p.title} can't be added with a click: ${p.why}`);
  if (p.kind === 'uvx' && toolbox.byId('uv') && !toolbox.present(toolbox.byId('uv'))) { send({ type: 'progress', text: 'Adding uv first…', done: 0, total: 0 }); await toolbox.install('uv', {}, send, signal); }
  const conn = registry.connectorFor(p, toolbox.uvx);
  const list = readSettings().connectors || [];
  const old = list.find(c => c.unchecked === p.name);
  if (!old && list.length >= 20) throw new Error('At most 20 connectors can be added. Remove one in Setup first.');
  // A name that another connector already has gets "(registry)" after it.
  if (list.some(c => c !== old && c.name.toLowerCase() === conn.name.toLowerCase())) conn.name = `${conn.name.slice(0, 29)} (registry)`;
  const item = { ...(old || {}), ...conn, enabled: true };
  writeSettings({ connectors: old ? list.map(c => (c === old ? item : c)) : [...list, item] });
  connectors.sync();
  console.log(`[connector] added unchecked ${p.name} ${p.version} (${p.registry} ${p.pkg})`);
  return item;
}
const workspace = require('./lib/workspace');
// The workspace is offered to the model only when it exists and is sealed (checked at most once a minute).
let wsCache = { at: 0, st: null }, nodeTried = false;
const WSL_PENDING = path.join(DATA, 'wsl-pending.json');
const VIEWABLE = /\.(html?|svg|png|jpe?g|gif|webp|bmp|pdf|txt|md|csv|json|ics|docx|xlsx|pptx|mp3|wav|ogg|flac|m4a|mp4|webm|mkv|mov|avi)$/i;   // never .docm/.xlsm/.pptm (macros)
async function fullStatus(fresh) {
  if (fresh || !wsCache.st || Date.now() - wsCache.at > 60000) {
    const st = await workspace.status().catch(e => ({ wsl: false, distro: false, error: e.message }));
    // WSL was installed but Windows has not restarted since: say so instead of "Not installed".
    let pending = null; try { pending = JSON.parse(fs.readFileSync(WSL_PENDING, 'utf8')); } catch {}
    if (process.platform === 'win32' && !st.distro) {
      const w = await workspace.windowsState();
      // Ask Windows whether it still waits for a restart, instead of guessing from the time since start-up.
      if (pending && w.rebootPending === false) { try { fs.rmSync(WSL_PENDING, { force: true }); } catch {} pending = null; }
      if (pending) st.restartPending = true;
      // WSL is there but cannot run: virtualization is switched off in the BIOS/UEFI (a restart will not help).
      if (w.virtualization === false) { st.virtualizationOff = true; st.restartPending = false; }
    } else if (pending && st.distro) { try { fs.rmSync(WSL_PENDING, { force: true }); } catch {} }
    // 2.72: a Full workspace made before Node.js was part of it gets it now (once per start, in the background).
    if (st.distro && st.sealed && !st.stale && !st.node && st.internet && !nodeTried) {
      nodeTried = true;
      console.log('[workspace] installing Node.js in the Full workspace');
      workspace.ensureNode().then(r => { console.log(`[workspace] Node.js: ${(r.out || r.err || '').trim().slice(-200) || `exit ${r.code}`}`); wsCache.at = 0; }, e => console.log(`[workspace] Node.js failed: ${e.message}`));
    }
    wsCache = { at: st.distro && !st.ok ? 0 : Date.now(), st };   // a container that is just starting is asked again
  }
  return wsCache.st;
}

// Two kinds of coding workspace: "light" (Python in WebAssembly + sandboxed Node.js in a normal folder; no
// virtual machine, set up by itself) and "full" (the sealed WSL Linux computer, for advanced coding).
const lightws = require('./lib/lightws');
const { make: projectFolders, inside: inFolder, split: splitName, mark: markName } = require('./lib/projectdirs');
const projectDirs = projectFolders({ file: path.join(DATA, 'project-folders.json'), home: () => HOME.home });
lightws.setParts(PARTS_DIR);   // 2.43: programs may read (never write) the Parts folder
// 2.44: view_part and compare_to_scan (Oakbloom draws and compares meshes itself). They read files in the Parts folder
// (full path, /parts/..., or a path inside it) or in the light workspace.
const parts3d = require('./lib/parts3d');
const partFile = p => {
  const s = String(p || '').trim();
  try { const f = lightws.partsPath(s); if (fs.existsSync(f)) return f; } catch {}
  const inParts = path.resolve(PARTS_DIR, s.replace(/^\/parts\/?/i, ''));
  if ((inParts + path.sep).startsWith(path.resolve(PARTS_DIR) + path.sep) && fs.existsSync(inParts) && fs.statSync(inParts).isFile()) return inParts;
  try { const f = lightws.wsPath(s); if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; } catch {}
  throw new Error(`${s} was not found in the Parts folder (${PARTS_DIR}) or the workspace`);
};
const partsTools = parts3d.tools(partFile);
const partview = require('./lib/partview');   // 2.143: the 3D viewer in the side panel
// Chats that work on 3D parts: a connector is on, or a 3D file was added.
const CAD_NAME = /\.(stl|step|stp|3mf|obj|iges|igs|ply)$/i;
// 2.203: a 3D file that the user's words name in the Parts folder makes a CAD chat as much as an attached one (lib/scanask.js)
const partsNow = () => { try { return fs.readdirSync(PARTS_DIR).filter(n => CAD_NAME.test(n)); } catch { return []; } };
const scanAsk = require('./lib/scanask');
const cadChat = chatId => { const rows = store.messages(chatId).filter(m => m.role === 'user');
  if (rows.some(m => m.data && Array.isArray(m.data.files) && m.data.files.some(f => CAD_NAME.test(String(f.name || ''))))) return true;
  if (String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).includes('scanask')) return false;
  const said = rows.filter(m => !(m.data && m.data.hidden) && /\S/.test(String(m.content || '')));
  if (!said.length) return false;
  const files = partsNow();
  return !!files.length && said.some(m => require('./lib/scanask').named(m.content, files).length); };
const docs = require('./lib/docs');
const installed = require('./lib/installed');
const thinking = require('./lib/thinking');
let lastCudaNote = null;   // why the last CUDA install did not work (shown on the engine card)
thinking.configure(path.join(DATA, 'model-thinking.json'));
installed.configure(ROOT);
const memory = require('./lib/memory');
memory.configure(DATA);
docs.configure(DATA);
const longtable = require('./lib/longtable'), attached = require('./lib/attached'); attached.configure(DATA);   // 2.203: the attached files themselves
folders.configure(docs);      // PDF, Word, Excel and PowerPoint files in the user's folders (2.32.6: was never connected)
ctx.configure(DATA, id => SETUP_LIB.contextOf(id) > SETUP_LIB.BIG_CTX,
  id => SETUP_LIB.contextOf(id) <= SETUP_LIB.BIG_CTX && !!SETUP_LIB.contextChoice(hwKnown, id, modelBytes(id)));
lightws.configure({ root: path.join(ROOT, 'light'), folder: HOME.workspace, projects: projectDirs.root() });
let lightSetup = null;
function setupLight(onStatus = () => {}) {
  if (!lightSetup) lightSetup = lightws.setup(onStatus).then(r => { getPackages(); return r; }).finally(() => { lightSetup = null; });
  return lightSetup;
}
// 2.129: numpy, matplotlib and the like, fetched quietly so they work without the internet later. Not in tests with a fake
// engine. What does not work now is tried again at the next start.
function getPackages() {
  if (require('./lib/engine').EXTERNAL && !process.env.OAK_PY_PACKAGES) return;
  lightws.fetchPackages().then(n => { if (n) console.log(`[workspace] fetched ${n} Python package file(s) for use without the internet`); },
    e => console.log(`[workspace] Python packages not fetched now: ${e.message}`));
}
async function workspaceStatus(fresh) {
  const full = await fullStatus(fresh);
  const light = { ...lightws.status(), settingUp: !!lightSetup };
  const fullReady = !!(full.distro && full.sealed);
  const want = readSettings().workspaceKind;
  const kind = want === 'full' && fullReady ? 'full' : want === 'light' && light.ready ? 'light'
    : fullReady && want !== 'light' ? 'full' : light.ready ? 'light' : null;
  return { kind, available: !!kind, chosen: want || '', light, full };
}
const images = require('./lib/images').makeImages(DATA);
// 2.162: what the model makes is also saved in the user's Oakbloom folder.
const made = require('./lib/made').makeMade({ file: path.join(DATA, 'made.json'), source: images.source, folder: async kind => path.join(HOME.home, kind), log: t => console.log(t) });
let store = null, storeError = null;
try { store = require('./lib/store').open(DATA); } catch (e) { storeError = String(e && e.message || e); }
const halfway = require('./lib/halfway').open(DATA);
if (store && HOME.moves.length) try { store.moved(HOME.moves); made.moved(HOME.moves); homes.told(HOME_FILE); } catch (e) { console.log(`[folders] chats still name the old folders: ${e.message}`); }

// ---------- settings (a small JSON file) ----------
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const safefile = require('./lib/safefile');
const DEFAULT_SETTINGS = { model: '', webSearch: true, research: false, listenOnCpu: true, keepRunning: false, welcomed: false, voice: 'female', showThinking: false, workspaceKind: '', workspaceOnDemand: true, lightFolder: '', memory: true, chatSearch: true, folders: [], connectors: [], shareModel: false, shareKey: '', alt: '' };
// 2.71: Oakbloom runs one model, so the model in the settings is always that one, whatever an older version saved there
// (Gemma, another Qwen 4 size). The only switch: "Show uncensored versions" on and its uncensored version downloaded ->
// that one instead. 2.100: the model comes in two sizes and the computer decides which (setup.pickFor). A computer that
// already has the other size keeps using it until the size meant for it is downloaded, so nobody is left without a model.
const SETUP_LIB = require('./lib/setup');
let hwKnown = null;   // the hardware, once looked up (start-up); until then the larger size, as before 2.100
// 2.158: also later, because on Linux a card's memory may only be known once the engine is installed.
const lookHardware = again => SETUP_LIB.hardware({ again }).then(h => { if (h !== hwKnown) { hwKnown = h; uncHave.at = 0; } return h; });
lookHardware().catch(() => {});
const tierNow = () => SETUP_LIB.pickFor(hwKnown);
const otherTier = () => SETUP_LIB.MODELS.find(m => m !== tierNow());
let uncHave = { at: 0, v: false, plain: '', unc: '' };   // which files are there (looked up at most every 30 s)
let engineHas = null;                // the models the engine listed last time (null: not asked yet)
// 2.71: the uncensored files are pinned (lib/pin.js): only the exact files checked by hand are used. Not checked
// against a fake engine (tests), where there are no files.
const pins = require('./lib/pin').make({ dataDir: DATA, hfCache: () => require('./lib/engine').HF_CACHE, log: t => console.log(t) });
const pinsOn = () => !(require('./lib/engine').EXTERNAL && !process.env.OAK_CHECK_FILES);
let pinChecking = null;
function pinState(id) {
  if (!pinsOn() || !pins.pinned(id)) return 'ok';
  const st = pins.state(id);
  if (st === 'unchecked' && !pinChecking) {   // downloaded before (or outside Oakbloom): check it once in the background
    pinChecking = pins.verify(id).catch(e => console.log(`[pin] ${e.message}`)).finally(() => { pinChecking = null; uncHave.at = 0; });
  }
  return st;
}
function haveModel(id) { try { return engineHas ? engineHas.has(id) : modelBytes(id) > 0; } catch { return false; } }   // too early at start-up
function modelsNow() {
  if (Date.now() - uncHave.at > 30000) {
    const want = tierNow(), other = otherTier();
    const plain = haveModel(want.id) ? want.id : haveModel(other.id) ? other.id : want.id;
    const uncOk = id => { try { return haveModel(id) && pinState(id) === 'ok'; } catch { return false; } };
    const unc = uncOk(want.uncensored.id) ? want.uncensored.id : uncOk(other.uncensored.id) ? other.uncensored.id : '';
    uncHave = { at: Date.now(), v: !!unc, plain, unc };
  }
  return uncHave;
}
// 2.103: another model chosen instead of Qwen 4 (setup.ALTS): used once its files are here, the engine
// is a build that can run it, and the computer still has the memory for it. Until then (or if not) Qwen 4 as before.
function altReady(id) {
  const a = SETUP_LIB.altOf(id);
  if (!a || !haveModel(id)) return false;
  if (id !== a.id && pinState(id) !== 'ok') return false;   // 2.104: its uncensored version, only the exact files checked
  if (hwKnown && !hwKnown.error && !a.fits(hwKnown)) return false;
  const v = require('./lib/engine').state.version;
  return !v || SETUP_LIB.buildNo(v) >= SETUP_LIB.buildNo(a.engine) || !!require('./lib/engine').EXTERNAL;
}
function readSettings() {
  const s = { ...DEFAULT_SETTINGS, ...safefile.readJson(SETTINGS_FILE, {}) };
  const mn = modelsNow();
  const altUnc = s.alt && SETUP_LIB.altOf(s.alt) && SETUP_LIB.altOf(s.alt).uncensored;
  s.model = s.alt && s.uncensored === true && altUnc && altReady(altUnc.id) ? altUnc.id
    : s.alt && altReady(s.alt) ? s.alt : s.uncensored === true && mn.v ? mn.unc : mn.plain;
  // 2.107: no room for Qwen 4 and none here: Gemma 4 (or Glimmer on a 24 GB card) is this computer's model, without choosing it.
  const auto = SETUP_LIB.autoFor(hwKnown);
  if (SETUP_LIB.altOf(auto.id) && !SETUP_LIB.altOf(s.model) && !haveModel(s.model)) s.model = s.uncensored === true && altReady(auto.uncensored.id) ? auto.uncensored.id : auto.id;
  // 2.218: the other way round: set up while the card's driver was missing, so with Gemma 4 E4B, and now the card counts. Qwen 4 is this computer's
  // model from here on, but until it is downloaded the one that is here goes on answering (the chat said "no model" and stopped).
  const small = SETUP_LIB.GEMMA_SMALL;
  if (!s.alt && !haveModel(s.model)) s.model = s.uncensored === true && altReady(small.uncensored.id) ? small.uncensored.id : altReady(small.id) ? small.id : s.model;
  return s;
}
// The engine build to install: the pinned one, or a newer tested one when a chosen or downloaded model, or this computer's own, needs it.
function engineBuild() {
  let want = require('./lib/engine').PINNED;
  const s = (() => { try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { return {}; } })();
  const auto = SETUP_LIB.autoFor(hwKnown);
  for (const a of SETUP_LIB.ALTS) if ((a === auto || s.alt === a.id || haveModel(a.id) || (a.uncensored && haveModel(a.uncensored.id))) && SETUP_LIB.buildNo(a.engine) > SETUP_LIB.buildNo(want)) want = a.engine;
  return want;
}
function writeSettings(patch) {
  const s = readSettings();
  if (typeof patch.webSearch === 'boolean') s.webSearch = patch.webSearch;
  if (typeof patch.research === 'boolean') s.research = patch.research;
  if (typeof patch.listenOnCpu === 'boolean') s.listenOnCpu = patch.listenOnCpu;
  if (typeof patch.keepRunning === 'boolean') s.keepRunning = patch.keepRunning;
  if (['mica', 'acrylic', 'solid'].includes(patch.windowBackdrop)) s.windowBackdrop = patch.windowBackdrop;   // 2.109: what is behind Oakbloom's own window (Windows 11)
  if (typeof patch.welcomed === 'boolean') s.welcomed = patch.welcomed;
  if (['female', 'male'].includes(patch.voice)) s.voice = patch.voice;
  if (require('./lib/store').THINKING.includes(patch.thinking)) s.thinking = patch.thinking;   // 2.129: the last choice, for new chats
  if (typeof patch.showThinking === 'boolean') s.showThinking = patch.showThinking;
  if (['wanted', 'here', 'no'].includes(patch.scanToCad)) s.scanToCad = patch.scanToCad;   // 2.214, see getScanAddon
  if (patch.scanOffered === true) s.scanOffered = true;                  // 2.214: "Not now" beside an attached scan: not offered there again
  if (patch.moeRuleDropped === true) s.moeRuleDropped = true;            // 2.28: the old Qwen4 memory rule was taken out once
  if (patch.arcRulesDropped === true) s.arcRulesDropped = true;          // 2.40: the old Intel/Arc settings were taken out once
  if (Array.isArray(patch.mtpSet)) s.mtpSet = patch.mtpSet.filter(x => typeof x === 'string').slice(-200);   // 2.60: models given draft-mtp once
  if (Array.isArray(patch.tuneSet)) s.tuneSet = patch.tuneSet.filter(x => typeof x === 'string').slice(-200);   // 2.85: models moved to MTP 3 / 65k once
  if (Array.isArray(patch.roomSet)) s.roomSet = patch.roomSet.filter(x => typeof x === 'string').slice(-200);   // 2.107.1: models given fit-target once
  if (typeof patch.arcangel === 'boolean') s.arcangel = patch.arcangel;   // 2.170: Qwen 4 with ArcAngel (Setup → Model)
  if (Array.isArray(patch.cardSet)) s.cardSet = patch.cardSet.filter(x => typeof x === 'string').slice(-200);   // 2.217: models checked once against the right graphics card
  if (Array.isArray(patch.hostSet)) s.hostSet = patch.hostSet.filter(x => typeof x === 'string').slice(-200);   // 2.158: models given op-offload once
  if (typeof patch.memory === 'boolean') s.memory = patch.memory;
  if (typeof patch.chatSearch === 'boolean') s.chatSearch = patch.chatSearch;
  if (typeof patch.buildPictures === 'boolean') s.buildPictures = patch.buildPictures;   // 2.97
  if (typeof patch.alt === 'string' && (patch.alt === '' || SETUP_LIB.altOf(patch.alt))) s.alt = patch.alt;   // 2.103: another model instead
  if (typeof patch.uncensored === 'boolean') { s.uncensored = patch.uncensored; if (s.uncensored) s.uncensoredAccepted = new Date().toISOString(); }   // 2.35: the warning was accepted
  // 2.105: Setup > Model has a Use button for each version: one model id, stored in the same two settings (alt + uncensored).
  if (patch.uncensoredOk === true) s.uncensoredAccepted = new Date().toISOString();   // the warning was accepted, nothing switched yet
  if (typeof patch.use === 'string' && SETUP_LIB.isModel(patch.use)) {
    const c = SETUP_LIB.choiceOf(patch.use);
    if (!c.uncensored || s.uncensoredAccepted || s.uncensored === true) { s.alt = c.alt; s.uncensored = c.uncensored; }
  }
  if (typeof patch.instructions === 'string') s.instructions = patch.instructions.trim().slice(0, 4000);   // 2.33: the user's own instructions for every chat
  if (Array.isArray(patch.folders)) s.folders = patch.folders.filter(f => f && typeof f.name === 'string' && typeof f.path === 'string').slice(0, 20).map(f => ({ name: f.name.slice(0, 60), path: f.path.slice(0, 500), added: f.added || new Date().toISOString() }));
  // 2.37: connectors (MCP programs) the user added in Setup.
  if (Array.isArray(patch.connectors)) s.connectors = patch.connectors.filter(c => c && typeof c.name === 'string' && typeof c.command === 'string').slice(0, 20).map(c => ({
    id: String(c.id || crypto.randomBytes(6).toString('hex')).replace(/[^a-z0-9]/gi, '').slice(0, 24), name: c.name.trim().slice(0, 40), command: c.command.trim().slice(0, 500),
    args: (Array.isArray(c.args) ? c.args : []).map(a => String(a).slice(0, 500)).slice(0, 30), cwd: typeof c.cwd === 'string' ? c.cwd.slice(0, 500) : '',
    notes: typeof c.notes === 'string' ? c.notes.trim().slice(0, 5000) : '',   // 2.39: the user's (or a preset's) steps for the model
    env: Object.fromEntries(Object.entries(c.env && typeof c.env === 'object' ? c.env : {}).filter(([k]) => /^[A-Z0-9_]{1,60}$/i.test(k) && !/^OAK_/i.test(k)).slice(0, 20).map(([k, v]) => [k, String(v).slice(0, 500)])),
    tool: typeof c.tool === 'string' && /^[a-z0-9-]{1,30}$/.test(c.tool) ? c.tool : undefined,   // 2.40: added from the checked tool list
    toolVersion: typeof c.toolVersion === 'string' ? c.toolVersion.slice(0, 40) : undefined,
    setupNote: typeof c.setupNote === 'string' && c.setupNote ? c.setupNote.slice(0, 400) : undefined,   // 2.41: what is left to do (open Blender…)
    unchecked: typeof c.unchecked === 'string' && /^[\w.\-]+\/[\w.\-]+$/.test(c.unchecked) ? c.unchecked.slice(0, 120) : undefined,   // 2.42: added from the MCP Registry, not checked
    // 2.41: tools the list knows only look (their program doesn't mark them), so "ask before changes" lets them run.
    readOnly: Array.isArray(c.readOnly) && c.readOnly.length ? c.readOnly.filter(n => typeof n === 'string').map(n => n.slice(0, 64)).slice(0, 40) : undefined,
    enabled: c.enabled !== false, ask: ['always', 'changes', 'never'].includes(c.ask) ? c.ask : 'changes', added: c.added || new Date().toISOString() }));
  if (['', 'light', 'full'].includes(patch.workspaceKind)) s.workspaceKind = patch.workspaceKind;
  if (typeof patch.workspaceOnDemand === 'boolean') s.workspaceOnDemand = patch.workspaceOnDemand;
  if (patch.fullAutoTried === true) s.fullAutoTried = true;   // 2.75: Linux set up the Full workspace by itself once
  // 2.69: other programs on this computer (a CAD program's assistant, an editor…) may use the model through /v1, with their own key.
  if (typeof patch.shareModel === 'boolean') { s.shareModel = patch.shareModel; if (s.shareModel && !s.shareKey) s.shareKey = 'oak-' + crypto.randomBytes(24).toString('hex'); }
  if (patch.newShareKey === true) s.shareKey = 'oak-' + crypto.randomBytes(24).toString('hex');
  if (typeof patch.modelsFolder === 'string') s.modelsFolder = patch.modelsFolder || undefined;      // 2.163
  if (patch.modelsFrom !== undefined) s.modelsFrom = patch.modelsFrom === null ? undefined : String(patch.modelsFrom);   // the place left; its files go
  if (typeof patch.lightFolder === 'string' && patch.lightFolder.length < 500) s.lightFolder = patch.lightFolder;
  safefile.write(SETTINGS_FILE, JSON.stringify(s, null, 2));
  return { ...s, model: readSettings().model };   // 2.103: the model as these settings make it (alt or uncensored just changed)
}

// ---------- helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
               '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function isLoopbackHost(host) {
  const h = String(host || '').replace(/:\d+$/, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
}

function authorized(req) {
  const got = String(req.headers['x-oak-key'] || '');
  if (got.length !== TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ TOKEN.charCodeAt(i);
  return diff === 0;
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
const readBody = async (req, limit = 1_000_000) => (await readRaw(req, limit)).toString('utf8');
async function readJson(req, limit) {
  const t = await readBody(req, limit);
  if (!t) return {};
  return JSON.parse(t);
}

const smartAppControl = require('./lib/appcontrol').state;

// Models that cannot chat (embedding, classifier/"decision" models). Learned from Llama's answers and kept on disk.
const NOT_CHAT_FILE = path.join(DATA, 'not-chat.json');
let notChat = new Set();
try { notChat = new Set(JSON.parse(fs.readFileSync(NOT_CHAT_FILE, 'utf8'))); } catch { /* none yet */ }
function markNotChat(id) {
  if (notChat.has(id)) return;
  notChat.add(id);
  try { fs.writeFileSync(NOT_CHAT_FILE, JSON.stringify([...notChat], null, 1)); } catch { /* best effort */ }
}
const isChat = m => !notChat.has(m.id) && m.outputsText !== false && require('./lib/setup').canChat(m.id);

// 2.30.1: a model the engine lists whose files are gone (deleted by hand, or by an uninstaller that kept the
// settings): the engine still lists it from models.ini, but loading it fails. Such a model is shown as
// "Not downloaded" with a Download button instead. Only Hugging Face ids (org/repo:QUANT) and sections with
// a model = path are checked; anything else counts as present. Split models need every part.
function filesMissing(id, sections) {
  if (engine.EXTERNAL && !process.env.OAK_CHECK_FILES) return false;   // tests against a fake engine
  const sec = sections && sections[id];
  if (sec && sec.model) return !fs.existsSync(sec.model);
  const m = /^([\w.\-]+)\/([\w.\-]+)(?::([\w.\-]+))?$/.exec(id);
  if (!m) return false;
  const snaps = path.join(engine.HF_CACHE, `models--${m[1]}--${m[2]}`, 'snapshots');
  const quant = (m[3] || '').toLowerCase();
  const files = [];
  const walk = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      const f = path.join(dir, d.name);
      if (d.isDirectory() && depth < 3) walk(f, depth + 1);
      else if (/\.gguf$/i.test(d.name) && !/mmproj/i.test(d.name) && !SETUP_LIB.isSidecar(d.name)) files.push(f);
    }
  };
  walk(snaps, 0);
  const want = files.filter(f => !quant || path.relative(snaps, f).toLowerCase().includes(quant));
  if (!want.some(f => fs.existsSync(f))) return true;   // existsSync follows the cache's links: a link to a deleted blob is missing
  for (const f of want) {
    const sp = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(f);
    if (!sp) continue;
    for (let i = 1; i <= +sp[2]; i++) if (!fs.existsSync(f.replace(/-\d{5}-of-(\d{5})\.gguf$/i, `-${String(i).padStart(5, '0')}-of-$1.gguf`))) return true;
  }
  return false;
}

async function llamaModels() {
  // The natural voice (LFM3-Audio) lives in the same model folder, but it is not a chat model: it is left out
  // of the list, and only reported as installed.
  try {
    const all = await llama.models();
    const isVoice = m => String(m.id).split(':')[0].toLowerCase() === engine.VOICE_MODEL.split(':')[0].toLowerCase();
    const sections = require('./lib/setup').iniSections(require('./lib/setup').readIni());
    const models = all.filter(m => !isVoice(m)).map(m => ({ ...m, chat: isChat(m), missing: filesMissing(m.id, sections) }));
    engineHas = new Set(models.filter(m => !m.missing).map(m => m.id)); uncHave.at = 0;   // 2.71: what readSettings() picks from
    return { ok: true, voiceInstalled: all.some(isVoice), models };
  }
  catch (e) { return { ok: false, error: String(e && e.message || e), models: [] }; }
}

let memFullSaid = 0;   // when the user was last told that the memory is almost full
function makeTitle(text) {
  let t = String(text).replace(/\s+/g, ' ').trim();
  if (t.length > 48) t = t.slice(0, 47).replace(/\s+\S*$/, '') + '…';
  return t || 'New chat';
}

// ---------- pictures (2.34) ----------
// How big a downloaded model is on the disk (0: not known).
function modelBytes(id) {
  const sec = setup.iniSections(setup.readIni())[id];
  try { if (sec && sec.model) return fs.statSync(sec.model).size; } catch { return 0; }
  const m = /^([\w.\-]+)\/([\w.\-]+)(?::([\w.\-]+))?$/.exec(id);
  if (!m) return 0;
  try {
    const dir = path.join(engine.HF_CACHE, `models--${m[1]}--${m[2]}`, 'snapshots'), seen = new Map();
    for (const f of fs.readdirSync(dir, { recursive: true })) {
      if (/\.gguf$/i.test(f) && !setup.isSidecar(f) && (!m[3] || /mmproj/i.test(f) || new RegExp(`(^|[-_./])${m[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_])`, 'i').test(f))) seen.set(path.basename(f), fs.statSync(path.join(dir, f)).size);
    }
    // 2.36: the picture file (mmproj) is shared by every size of a model, so alone it is not the model.
    if (![...seen.keys()].some(f => !/mmproj/i.test(f))) return 0;
    return [...seen.values()].reduce((a, b) => a + b, 0);
  } catch { return 0; }
}
// 2.60: the model's own file (the first part of a split file; not the picture file), or null.
function modelFile(id) {
  const sec = setup.iniSections(setup.readIni())[id];
  if (sec && sec.model) return fs.existsSync(sec.model) ? sec.model : null;
  const m = /^([\w.\-]+)\/([\w.\-]+)(?::([\w.\-]+))?$/.exec(id);
  if (!m) return null;
  try {
    const repo = path.join(engine.HF_CACHE, `models--${m[1]}--${m[2]}`), dir = require('./lib/hubcache').current(repo) || path.join(repo, 'snapshots');   // 2.204: the version in use
    const q = m[3] ? new RegExp(`(^|[-_./])${m[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_])`, 'i') : null;
    const files = fs.readdirSync(dir, { recursive: true }).map(String)
      .filter(f => /\.gguf$/i.test(f) && !/mmproj/i.test(f) && !setup.isSidecar(f) && (!q || q.test(f)) && !/-0000[2-9]-of-|-000[1-9]\d-of-/i.test(f))
      .sort((a, b) => (/ud-/i.test(a) - /ud-/i.test(b)) || a.length - b.length);
    return files.length ? path.join(dir, files[0]) : null;
  } catch { return null; }
}
// 2.170: ArcAngel, a faster engine for Qwen 4 on Linux with an Intel Arc card, when the user chose it (lib/arcangel.js). It
// was tested with Q4_K_M, and its loading with the uncensored Q4_K_XL; the smaller IQ4_XS was not.
function arcFiles(id) {
  if (id !== setup.MODEL.id && id !== setup.MODEL.uncensored.id) return null;
  const model = modelFile(id);
  if (!model || !fs.existsSync(model.replace(/-00001-of-(\d{5})\.gguf$/i, '-$1-of-$1.gguf'))) return null;
  let mmproj = '';   // the file with which it sees pictures: next to the model, or one folder up
  for (const d of [path.dirname(model), path.dirname(path.dirname(model))]) try { mmproj = mmproj || fs.readdirSync(d).filter(f => /^mmproj.*\.gguf$/i.test(f)).sort((a, b) => /bf16/i.test(b) - /bf16/i.test(a)).map(f => path.join(d, f)).find(f => fs.existsSync(f)) || ''; } catch { /* no such folder */ }
  return { model, mmproj };
}
const arc = require('./lib/arcangel').make({ root: ROOT, logDir: path.join(ROOT, 'logs'), base: LLAMA, files: arcFiles, on: () => readSettings().arcangel === true, hw: () => hwKnown, log: t => console.log(t),
  size: id => Math.max(setup.BIG_CTX, setup.contextOf(id)),   // 2.225
  taken: () => pictures.isBusy() || speech.onCard() || music.isBusy() });
arc.install();
engine.alsoStop(() => arc.stop());
// 2.171: a newer ArcAngel than the one on this computer is built in the background, with the old one in use meanwhile.
if (platform.LINUX) { const look = () => { if (!setupBusy && !engineInstalling) arc.refresh().catch(e => console.log('[arcangel]', e.message)); }; setTimeout(look, Number(process.env.OAK_ARC_LOOK_MS) || 60 * 1000).unref(); setInterval(look, 10 * 60 * 1000).unref(); }
const arcInfo = () => (arc.supported() || arc.installed() ? { ...arc.status(), supported: arc.supported(), missing: arc.installed() ? [] : arc.missing(), model: [setup.MODEL.id, setup.MODEL.uncensored.id].includes(readSettings().model) && !!arcFiles(readSettings().model) } : null);
// 2.60: does the model's file carry its own guessing layers (MTP)? Read once per file and size.
const mtpSeen = new Map();
function mtpOf(id) {
  const f = modelFile(id);
  if (!f) return false;
  let key; try { key = `${f}|${fs.statSync(f).size}`; } catch { return false; }
  if (!mtpSeen.has(key)) mtpSeen.set(key, require('./lib/gguf').hasMtp(f));
  return mtpSeen.get(key);
}
// 2.60: turns guessing with the model's own layers on for a model whose file has them, once per model (settings.mtpSet):
// when the engine later refuses it, healing writes "none" and that stays. A value other than "none" is the user's own.
function applyMtp(id, sup) {
  if (!sup || !sup.draftMtp || setup.altOf(id) || (readSettings().mtpSet || []).includes(id) || !mtpOf(id)) return false;
  const sec = setup.iniSections(setup.readIni())[id] || {};
  writeSettings({ mtpSet: [...(readSettings().mtpSet || []), id] });
  if (sec['spec-type'] !== undefined && sec['spec-type'] !== 'none') return false;
  const hit = [setup.setPresetKey(id, 'spec-type', 'draft-mtp'), sec['spec-draft-n-max'] === undefined && setup.setPresetKey(id, 'spec-draft-n-max', String(setup.MTP_AHEAD))].some(Boolean);
  if (hit) console.log(`[setup] ${id}: the model file has its own guessing layers; spec-type = draft-mtp, spec-draft-n-max = ${setup.MTP_AHEAD}`);
  return hit;
}
// 2.105: the same with a separate guess-ahead file (setup.js "drafter", lib/drafter.js), once that file is here.
const drafters = require('./lib/drafter').make({ dataDir: DATA, models: () => modelPlaces().ahead });
const drafterOf = id => { const a = setup.altOf(id); return (a && a.drafter) || null; };
function applyDrafter(id, sup) {
  const d = drafterOf(id);
  if (!d || !sup || !sup.draftMtp || !drafters.have(d)) return false;
  const sec = setup.iniSections(setup.readIni())[id] || {};
  if (sec['spec-type'] !== undefined && sec['spec-type'] !== 'none') return false;   // the user's own choice
  const hit = Object.entries(drafters.preset(d)).map(([k, v]) => setup.setPresetKey(id, k, v)).some(Boolean);
  if (hit) console.log(`[setup] ${id}: guesses ahead with ${d.name}, ${d.ahead} words at a time`);
  return hit;
}
// 2.127: a guess-ahead file that could not be downloaded in Setup: once more after each start, in the background. Its
// settings are read by the engine at once when nothing is being answered, otherwise at the next start.
async function fetchFailedDrafters() {
  if (modelsAway() || modelMove) return;
  for (const a of setup.ALTS) if (a.drafter && drafters.failed(a.drafter)) try {
    await drafters.get(a.drafter);
    const sup = await engine.supports();
    for (const id of [a.id, a.uncensored && a.uncensored.id]) if (id && haveModel(id)) applyDrafter(id, sup);
    if (!running.size && await engine.isUp()) await setup.reloadPresets(LLAMA);
  } catch (e) { console.log(`[setup] ${a.drafter.name}: ${e.message}`); }
}
// The file is gone (deleted by hand): without it the engine would not load the model, so its settings go too.
function dropLostDrafter(id) {
  const d = drafterOf(id), sec = setup.iniSections(setup.readIni())[id];
  if (!d || !sec || sec['model-draft'] !== drafters.file(d) || drafters.have(d) || modelsAway()) return false;
  for (const k of Object.keys(drafters.preset(d))) setup.dropPresetKey(id, k);
  console.log(`[setup] ${id}: ${d.name} is missing, so guessing ahead with it is off`);
  return true;
}
// 2.107: an uncensored version whose file has an older chat template than the original (setup.js "template"): the engine
// gets the original's. A copy in the data folder, so the setting stays right whatever happens to the program's own folder.
// The engine reads the path as plain text, so a path with other letters than a-z keeps the file's own template.
const templateFile = id => { const a = setup.altOf(id), U = a && a.uncensored; return U && U.id === id && U.template ? path.join(DATA, 'templates', U.template) : null; };
function applyTemplate(id) {
  const to = templateFile(id);
  if (!to || !/^[\x20-\x7e]+$/.test(to)) return false;
  const text = fs.readFileSync(path.join(__dirname, 'templates', path.basename(to)));
  let same = false; try { same = fs.readFileSync(to).equals(text); } catch { /* not there yet */ }
  if (!same) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); }
  const sec = setup.iniSections(setup.readIni())[id] || {};
  return (sec['chat-template-file'] === undefined && setup.setPresetKey(id, 'chat-template-file', to)) || !same;
}
// Takes the chat model off the graphics card when a picture needs the room; the next message loads it again.
// needMiB: what the picture uses; the chat model stays when both fit (its size, and a sixth more for what it remembers).
async function freeChatModel(needMiB = Infinity) {
  // 2.172.1: ArcAngel fills the card whatever the size of its model, so it always goes, also when llama.cpp does not answer.
  const a = arc.status(), was = a.running || a.starting; if (was) await arc.stop('the graphics card is needed');
  const loaded = (await llamaModels()).models.filter(m => m.state && !['unloaded', 'sleeping'].includes(m.state));
  if (!loaded.length) return was;
  const gpu = (await setup.hardware().catch(() => ({}))).gpu;
  if (gpu && gpu.vram) {
    const sizes = loaded.map(m => modelBytes(m.id));
    if (sizes.every(Boolean) && sizes.reduce((a, b) => a + b * 7 / 6 + 1e9, 0) + needMiB * 1024 * 1024 < gpu.vram) return was;
  }
  for (const m of loaded) await fetch(`${LLAMA}/models/unload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.id }), signal: AbortSignal.timeout(15000) }).catch(() => {});
  for (let i = 0; loaded.length && i < 40; i++) {
    if (!(await llamaModels()).models.some(m => loaded.some(l => l.id === m.id) && m.state && m.state !== 'unloaded')) break;
    await new Promise(r => setTimeout(r, 250));
  }
  return loaded.length > 0;
}
const pictures = require('./lib/pictures').makePictures({ models: () => modelPlaces().pictures, root: ROOT, log: t => console.log(t), freeChatModel,
  run: process.env.OAK_PICTURE_ENGINE ? JSON.parse(process.env.OAK_PICTURE_ENGINE) : null });   // tests use a fake engine
// The natural voice says a piece of text: a WAV. An error has the HTTP status for the window with it.
async function naturalVoice({ text, lang, voice }, signal) {
  const fail = (error, status) => Object.assign(new Error(error), { status });
  const v = await engine.startVoice();
  if (!v.ok) throw fail(v.error, 503);
  voiceUsed();
  let r;
  try {
    r = await fetch(`${engine.VOICE_URL}/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]),
      body: JSON.stringify({ model: engine.VOICE_MODEL, input: text, lang: NATURAL_LANGS.includes(lang) ? lang : 'en', voice: voice || readSettings().voice }) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
  } catch (e) { throw fail(`The voice did not answer (${e.message}).`, 502); }
  throw fail(`The voice answered HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`, 502);
}
const NATURAL_LANGS = ['sv', 'en', 'da', 'fi', 'de', 'fr', 'es', 'it', 'nl', 'pl'];
// While the main engine is still starting it cannot list models: then look in the model folder itself.
async function hasNaturalVoice(models) {
  const r = models || await llamaModels();
  return !!r.voiceInstalled || (!r.ok && fs.existsSync(path.join(engine.HF_CACHE, 'models--' + engine.VOICE_MODEL.split(':')[0].replace('/', '--'))));
}
// 2.120: speech files, voice-over and your own voice (Chatterbox).
const speech = require('./lib/speech').makeSpeech({ models: () => modelPlaces().speech, root: ROOT, dataDir: DATA, log: t => console.log(t), freeChatModel, natural: naturalVoice,
  hasCard: async () => { const g = (await setup.hardware()).gpu; return !!g && g.vram > 4e9; },
  run: process.env.OAK_SPEECH_ENGINE ? JSON.parse(process.env.OAK_SPEECH_ENGINE) : null });     // tests use a fake one
// Songs and music (ACE-Step 1.5, MiniMax Music 3).
const music = require('./lib/music').makeMusic({ models: () => modelPlaces().music, root: ROOT, log: t => console.log(t), freeChatModel,
  run: process.env.OAK_MUSIC_ENGINE ? JSON.parse(process.env.OAK_MUSIC_ENGINE) : null });     // tests use a fake one
// The newest video made in a chat, for a voice over it (not one that already has one).
function newestClip(chatId) {
  const r = store.messages(chatId).filter(r => r.role === 'tool' && r.data && r.data.name === 'make_video' && r.data.images && r.data.images.length).pop();
  return r ? r.data.images[0].id : null;
}
// Two sets of tools as one (either can be null).
function joinTools(...sets) {
  const have = sets.filter(Boolean), of = name => have.find(s => s.has(name));
  if (!have.length) return null;
  return { definitions: () => have.flatMap(s => s.definitions()), has: name => !!of(name), label: (name, a) => of(name).label(name, a), execute: (name, ...rest) => of(name).execute(name, ...rest) };
}
// The chat's pictures, newest first: attached by the user or made here (not the model's page screenshots).
function chatPictures(chatId) {
  return store.messages(chatId).filter(r => r.data && r.data.images && (r.role === 'user' || /^(make|edit)_picture$/.test(r.data.name || '')))
    .flatMap(r => r.data.images).reverse().map(i => images.read(i.id)).filter(Boolean);
}
// Holds the engine's turn, so no answer is written while a picture test uses the graphics card.
async function withTurn(send, signal, fn) {
  if (engineTurn.busy) { send({ type: 'status', text: 'Waiting for the answer in a chat to finish…' }); await engineTurn.wait(signal); } else engineTurn.busy = true;
  try { return await fn(); } finally { engineTurn.release(); }
}

// ---------- answering: send, edit and regenerate share one streamed run ----------
const running = new Map();   // chatId -> AbortController (one answer at a time per chat)
const live = new Map();      // chatId -> { events, listeners, userId } of the answer being written
// The engine works on one answer at a time; the next waiting answer gets it when the current one ends.
const engineTurn = {
  busy: false, queue: [],
  wait(signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('stopped'));
      const entry = { resolve, reject };
      this.queue.push(entry);
      signal.addEventListener('abort', () => {
        const i = this.queue.indexOf(entry);
        if (i >= 0) { this.queue.splice(i, 1); reject(new Error('stopped')); }
      }, { once: true });
    });
  },
  release() {
    const next = this.queue.shift();
    if (next) next.resolve(); else this.busy = false;
  },
};
const MAX_FILES = 5, MAX_FILE_CHARS = 200_000, MAX_ALL_FILE_CHARS = 400_000;

function checkFiles(list) {
  if (!list || !list.length) return [];
  if (!Array.isArray(list) || list.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files per message.`);
  let total = 0;
  return list.map(f => {
    const name = String(f && f.name || 'file').slice(0, 200);
    const text = String(f && f.text || '');
    if (text.includes('\u0000')) throw new Error(`${name} is not a text file.`);
    if (text.length > MAX_FILE_CHARS) throw new Error(`${name} is too long (max ${MAX_FILE_CHARS / 1000}k characters).`);
    total += text.length;
    if (total > MAX_ALL_FILE_CHARS) throw new Error('The attached files are too long together.');
    return { name, text };
  });
}

// 2.184: the user's files that were made in these chats and nowhere else (lib/chatfiles.js).
const chatFilesOf = ids => require('./lib/chatfiles').filesOf({ chats: ids.map(id => store.allMessages(id).sort((a, b) => a.id - b.id)), others: function* () { for (const r of store.otherMessages(ids)) yield { ...r, folder: r.project && projectDirs.name(r.project) }; }, workspace: HOME.workspace, projects: projectDirs.root(), parts: PARTS_DIR, made, copyOf: images.source, original: attached.bin });
// Deletes chats, and their project (pid) when one is given. withFiles: the files made in them go to the trash.
// Returns { deleted, trashed, left }: left are the files that could not be moved there.
async function deleteChats(ids, { withFiles = false, pid = null } = {}) {
  ids = [...new Set(ids)].filter(id => store.getChat(id));
  for (const id of ids) { const a = running.get(id); if (a) a.abort(); }
  // An answer that was still being written may be saving a file: it ends first.
  if (withFiles) for (let i = 0; i < 50 && ids.some(id => running.has(id)); i++) await new Promise(r => setTimeout(r, 100));
  let files = [];
  if (withFiles) try { files = chatFilesOf(ids); } catch (e) { console.log(`[files] not looked up: ${e.message}`); }
  const gone = files.length ? await platform.trash(files) : [], left = files.filter(f => !gone.includes(f));
  if (files.length) { for (const d of [HOME.workspace, projectDirs.root()]) require('./lib/chatfiles').tidyFolders(gone, d); console.log(`[files] ${gone.length} moved to the trash${left.length ? `, ${left.length} could not be` : ''}`); }
  const rows = ids.flatMap(id => store.allMessages(id));
  for (const id of ids) store.deleteChat(id);
  if (pid) { store.deleteProject(pid, false); projectDirs.forget(pid); }
  removeImagesOf(rows); sweepSoon();
  return { deleted: ids.length, trashed: gone.length, left };
}

function removeImagesOf(rows, keep) {
  // 2.129: called after the messages are gone. A picture that a branch or an earlier version of the chat still shows stays.
  if (!rows.some(r => r.data && (r.data.images || r.data.buildShots))) return;
  const keepIds = new Set([...(keep || []).map(i => i.id), ...store.imageRefs()]);
  for (const r of rows) if (r.data && r.data.images) images.remove(r.data.images.filter(i => !keepIds.has(i.id)));
  for (const r of rows) if (r.data && r.data.buildShots) images.remove(r.data.buildShots.filter(i => !keepIds.has(i.id)));   // 2.97
}

// What the engine wrote since it last started to load this model (from logs\\engine.log).
function engineLogSinceLoad(model) {
  let text = '';
  try {
    const file = path.join(ROOT, 'logs', 'engine.log');
    const size = fs.statSync(file).size, len = Math.min(size, 256 * 1024);
    const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch { return ''; }
  const at = text.lastIndexOf(`loading model '${model}'`);
  return at >= 0 ? text.slice(at) : text.slice(-8000);
}
// The engine's own reason for the last failed load of a model.
function engineLoadError(model) {
  const tail = engineLogSinceLoad(model);
  const line = tail.split(/\r?\n/).find(l => /failed to load draft model|cannot run the operation|out of memory|failed to load model ''|ErrorDeviceLost|failed to allocate|GGML_ASSERT|error:|abort/i.test(l));
  return line ? line.replace(/^\[\d+\]\s*/, '').trim() : null;
}

// Known load crashes with a settings fix. Returns true when a setting was changed (then retry once).
async function healLoad(model, emit) {
  const why = engineLoadError(model) || '';
  console.log(`[engine] ${model} failed to load: ${why || 'no reason in engine.log'}`);
  // 2.105.1: its guess-ahead file was deleted while the engine ran: the engine then refuses the whole model.
  if (dropLostDrafter(model)) {
    emit({ type: 'status', text: 'The file this model guesses ahead with is gone. Going on without it (Setup → Model → remove and download brings it back)…' });
    await setup.reloadPresets(LLAMA);
    return true;
  }
  // 2.107: its chat template was deleted while the engine ran: put back. An engine that refuses it uses the model's own.
  const tpl = templateFile(model);
  if (tpl && (setup.iniSections(setup.readIni())[model] || {})['chat-template-file'] === tpl) {
    const back = !fs.existsSync(tpl) && applyTemplate(model);
    if (back || (/template/i.test(why) && setup.dropPresetKey(model, 'chat-template-file'))) {
      emit({ type: 'status', text: 'The engine could not use the chat template Oakbloom gave it. Changed that, trying again…' });
      await setup.reloadPresets(LLAMA);
      return true;
    }
  }
  // 2.225: no room for the larger context after all: the standard one, and Setup shows it.
  if (setup.contextOf(model) > setup.BIG_CTX && !/specul|spec-type|ngram|draft|failed to load model ''/i.test(why) && setup.setPresetKey(model, 'ctx-size', String(setup.BIG_CTX))) {
    ctx.expect(model, setup.BIG_CTX);
    emit({ type: 'status', text: 'The model could not be loaded with the large context. Set it back to the standard size, trying again…' });
    await setup.reloadPresets(LLAMA);
    return true;
  }
  // "cannot run the operation (SET_ROWS)": the attention cache does not fit the card's limits. First give the model a
  // fixed 32k context if it has none (2.31: Qwen4 on an Arc B580 asked for 4 x 262k); then flash attention on.
  const sec = setup.iniSections(setup.readIni())[model] || {};
  if (/SET_ROWS/.test(why) && sec['ctx-size'] === undefined && setup.setPresetKey(model, 'ctx-size', '32768')) {
    emit({ type: 'status', text: 'The model asked for more context than this graphics card can hold. Set it to 32k, trying again…' });
    await setup.reloadPresets(LLAMA);
    return true;
  }
  if (/SET_ROWS/.test(why) && setup.setPresetKey(model, 'flash-attn', 'on')) {
    emit({ type: 'status', text: 'This model needs flash attention on this graphics card. Changed the setting, trying again…' });
    await setup.reloadPresets(LLAMA);
    return true;
  }
  // An engine that refuses guessing ahead for this model (2.28): turn it off for this model only.
  if (/specul|spec-type|ngram|draft/i.test(why) && setup.setPresetKey(model, 'spec-type', 'none')) {
    emit({ type: 'status', text: 'This model cannot use guessing ahead on this engine. Turned it off for this model, trying again…' });
    await setup.reloadPresets(LLAMA);
    return true;
  }
  return false;
}

// The graphics card gave up in the middle of a big step ("ErrorDeviceLost": the driver resets a card that is
// busy too long). Smaller steps, one chat at a time and a 32k context usually fix it: change the model's
// settings once and try the answer again. With those settings already there (2.32.7: an Arc B580 was reset with them
// too, after 18 minutes of steady work), the model is only started again: one reset must not cost the user the answer.
async function healDeviceLost(model, emit) {
  const changed = [setup.setPresetKey(model, 'batch-size', '512'), setup.setPresetKey(model, 'ubatch-size', '512'),
    setup.setPresetKey(model, 'ctx-size', setup.contextOf(model) > setup.BIG_CTX ? String(setup.BIG_CTX) : '32768'), setup.setPresetKey(model, 'parallel', '1')].some(Boolean);   // 2.225: from the larger context to the standard one first
  console.log(`[engine] ${model}: graphics card lost (DeviceLost); ${changed ? 'smaller steps set, retrying' : 'settings were already small'}`);
  emit({ type: 'discard' });                       // the text written before the crash is shown again by the retry
  emit({ type: 'status', text: changed ? 'The graphics card gave up on a big step. Changed the model to smaller steps, trying again…' : 'The graphics driver reset the card. Starting the model again…' });
  if (changed) await setup.reloadPresets(LLAMA);
  await new Promise(r => setTimeout(r, 3000));      // let the engine notice that the model is gone and bring it back
  for (let i = 0; i < 20; i++) {                    // it answers "Could not establish connection" until then
    const st = await modelStatus(model);
    if (st !== 'loaded') break;
    if (await fetch(`${LLAMA}/props?model=${encodeURIComponent(model)}&autoload=false`, { signal: AbortSignal.timeout(3000) }).then(r => r.ok, () => false)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
}
async function modelStatus(model) {
  try { const j = await (await fetch(`${LLAMA}/models`, { signal: AbortSignal.timeout(3000) })).json(); return ((j.data.find(m => m.id === model) || {}).status || {}).value; } catch { return null; }
}
// The model's process died under the answer: the engine says so (DeviceLost), or only that it lost the connection to it.
function lostCard(msg, model) {
  if (/DeviceLost/i.test(msg)) return true;
  return /Failed to read connection|Could not establish connection|terminated|fetch failed|other side closed/i.test(msg) && /ErrorDeviceLost|device lost/i.test(engineLogSinceLoad(model));
}

// Validates, then calls prepare(emit) to change the stored chat, then runs the model and streams events.
// 2.195: the whole answer works in the chat's own folder: its project's, else Workspace (lib/projectdirs.js).
const answer = (res, chatId, ...rest) => { const f = folderOf(chatId); return inFolder(f, () => answerIn(f, res, chatId, ...rest)); };
// 2.210: talk mode was opened and the model sleeps: it is loaded and reads its instructions while the user thinks of what
// to say (78 s to the first word on a laptop, 12 to 18 after that). An answer in no chat: nothing is saved, and the model writes one word.
const WARM = 'warm';
async function warmUp(model, web, chat) {
  if (!model || engineTurn.busy || running.has(WARM)) return false;
  const m = ((await llamaModels()).models || []).find(x => x.id === model);
  if (!m || m.missing || m.state === 'loaded' || engineTurn.busy || running.has(WARM)) return false;
  const t0 = Date.now(), nowhere = { on() {}, writableEnded: true };
  await answerIn(null, nowhere, WARM, model, web, () => {}, undefined, false, true, { chat });
  console.log(`[talk] ${model}: ready before the first question, in ${Math.round((Date.now() - t0) / 1000)} s`);
  return true;
}
const ENGINE_GONE = /^(terminated|fetch failed|other side closed)$|connection terminated|Failed to read connection|ECONNRESET|socket hang up/i;
const GONE_SAY = 'The model stopped in the middle of the answer. Press Continue to go on.';
async function answerIn(folder, res, chatId, model, webSearch, prepare, useWorkspace, research = false, talk = false, warm = false) {
  const abort = new AbortController();
  running.set(chatId, abort);
  platform.fullSpeed(); const working = setInterval(platform.fullSpeed, 20000);   // 2.203: until the answer is there
  if (!warm) openStream(res);
  // The answer keeps running when the window looks at another chat or reloads; only Stop ends it.
  // Its events are kept, so a window that comes back can replay them and follow the rest (/live).
  const run = { events: [], listeners: new Set([res]), userId: null };
  live.set(chatId, run);
  res.on('close', () => run.listeners.delete(res));
  const half = warm ? null : halfway.follow(chatId, model);   // 2.215: what is written so far, should Oakbloom stop now
  const emit = obj => {
    if (obj.type === 'user') run.userId = obj.id;
    if (half) half.see(obj);
    const line = `data: ${JSON.stringify(obj)}\n\n`;
    if (run.events.length < 200000) run.events.push(line);
    for (const l of run.listeners) if (!l.writableEnded) l.write(line);
  };

  // 2.127: stopped with nothing written yet, or in the middle of a step: that is kept too, so Continue is there, also when
  // the chat is opened again.
  const noteStop = () => {
    if (!abort.signal.aborted || !store.getChat(chatId)) return;
    const l = store.messages(chatId).filter(r => r.role !== 'tool').pop();
    if (l && (l.role === 'user' || (l.role === 'assistant' && l.data && l.data.toolCalls))) store.addMessage(chatId, 'assistant', '', { stopped: true, model });
  };
  let turnHeld = false;
  let webNow = null;     // 2.110: this answer's view of the browser pane
  let connsNow = null;   // 2.48: this answer's connected programs, released when it ends
  const arcT0 = Date.now(); let arcBusy = false;           // 2.170; a taken card is said once per answer (2.171)
  const arcQuiet = arc.onFail((why, how) => {
    if (how === 'busy') { if (arcBusy) return; arcBusy = true; }
    emit({ type: 'status', text: how === 'busy' ? 'Another program is using the graphics card. Going on with the normal engine…' : how ? 'The new ArcAngel version stopped working. Going on with the earlier one…' : 'ArcAngel stopped working. Going on with the normal engine…' });
  });
  try {
    prepare(emit);
    store.touchChat(chatId, model);

    // One answer at a time: on one graphics card two answers side by side are each much slower (Qwen4:
    // about 8 + 8 tok/s instead of 23). The others wait their turn; Stop also works while waiting.
    if (engineTurn.busy) {
      emit({ type: 'status', text: running.has(WARM) ? 'Getting the model ready…' : 'Waiting for the answer in another chat to finish…' });
      await engineTurn.wait(abort.signal);
    } else engineTurn.busy = true;
    turnHeld = true;

    // Tell the window when the model has to be loaded first (it sleeps after a few idle minutes).
    let list = await llamaModels();
    if (!list.ok) {
      // The engine was stopped: start it and carry on, instead of failing the message.
      emit({ type: 'status', text: 'Starting the engine…' });
      const r = await startLlama(text => emit({ type: 'status', text }));
      list = await llamaModels();
      if (!list.ok) throw new Error(`Could not start the engine (${String(r.error || list.error).replace(/\.$/, "")}). Open "Setup" to check it.`);
      emit({ type: 'llama', ok: true });
    }
    const m = list.models.find(x => x.id === model);
    if ((!m || m.missing) && modelsAway()) throw new Error(`${awayText()} Then send the message again.`);
    if (!m) throw new Error(`The model "${model}" is not installed. Pick another model.`);
    if (m.missing) throw new Error(`The files of ${model} are not on this computer any more. Download it again under "Setup", or pick another model.`);
    if (m.state && m.state !== 'loaded') emit({ type: 'status', text: 'Waking up the model…' });

    // 2.21: a chat too long for the model's context gets its earlier part summarized first.
    // 2.24.1: sized by the model's real context (learned from the engine), not a fixed number of characters.
    const room = () => ({ budget: ctx.historyChars(model, 24000, research ? agent.RESEARCH_CHARS : agent.CONTEXT_CHARS),
      chunkChars: Math.min(30000, Math.floor(ctx.info(model).nCtx * 0.45 * ctx.info(model).cpt)) });
    await summary.ensure({ llama, store, chatId, model, ...room(), dataUrl: () => 'data:', emit, signal: abort.signal });
    if (abort.signal.aborted) throw new Error('stopped');

    const web = research || (typeof webSearch === 'boolean' ? webSearch : readSettings().webSearch);   // research always searches
    // 2.174: a chat that works on the computer itself: its commands run here, or in the terminal that asked.
    const term = terminals.get(chatId);
    const saidHere = () => store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.hidden)).map(m => String(m.content || '')).join('\n');
    const here = computerLib.supported() && !research && !talk && (store.getChat(chatId) || {}).place === 'computer'
      ? computer.forChat(chatId, { terminal: term, title: () => (store.getChat(chatId) || {}).title || '', said: saidHere(),
        base: folder ? projectDirs.full(folder) : HOME.workspace, whole: !!folder,
        used: store.messages(chatId).some(m => m.role === 'tool' && m.data && m.data.name === 'create_document'),
        looked: store.messages(chatId).some(m => m.role === 'tool' && m.data && m.data.name === 'look_at_page') }) : null;
    const wantWs = !here && useWorkspace !== false;      // 2.194: always there; no switch, and one saved as off no longer counts
    // 2.195: a container from before the projects' folders cannot reach them. It is made again when Oakbloom starts; until then the light
    // workspace, which has the same files, does a project's work.
    const wsNow = async () => { const st = await workspaceStatus(), old = folder && st.kind === 'full' && st.full.stale; return st.kind === 'full' && !old ? workspace : st.kind === 'light' || (old && st.light.ready) ? lightws : null; };
    let ws = null;
    if (wantWs) ws = await wsNow();
    // 2.22: Word and Excel files can be made in every chat: without a workspace to run code in they go into the
    // workspace folder too (the model gets create_document only, not running code).
    const wsKind = ws === workspace ? 'full' : 'light';
    let files = null;
    if (here) ws = here;
    else if (!ws) files = await wsNow();
    // 2.203: what the user attached is there from the first step that works in the folder.
    if (ws) ws = attached.into(ws, { files: () => attached.filesIn(store.messages(chatId)), write: here ? async (f, bytes) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes, { flag: 'wx' }); } : ws.writeBytes, where: here ? null : ws === lightws ? lightws.wsPath : workspace.windowsPathOf });
    // The chat's Thinking choice, turned into what this model understands (nothing for its default).
    const think = thinking.requestFields((store.getChat(chatId) || {}).thinking, model);
    let thought = false;
    // 2.37: connectors start on first use and keep running (a design stays open between answers).
    // 2.48: only the programs this chat works with are started and shown to the model in full: a program for 3D parts when
    // the chat has a 3D file, and any program whose tools were used in this chat before. The others cost one line and join
    // when the model switches one on (use_program).
    const catalogOf = c => { const id = toolOf(c); return (id && regCatalog().find(x => x.id === id)) || null; };
    // 2.100: said before the model starts when the memory is already full (it would crawl, then stop as "silent").
    const memFull = require('./lib/llama').memoryFull();
    // 2.204: once in half an hour: the model itself fills most of a 32 GB laptop, and every answer there began with this line though none was slow.
    if (memFull && Date.now() - memFullSaid > 30 * 60000) { memFullSaid = Date.now(); emit({ type: 'status', text: `The computer's memory is almost full (${memFull}). If answers are slow, close other programs…` }); }
    const hasPart = cadChat(chatId);
    // 2.182: what the user wrote and which programs they were already offered here (lib/programs.js).
    const aboutPrograms = () => { const all = store.messages(chatId), mine = all.filter(m => m.role === 'user' && !(m.data && m.data.hidden)).map(m => String(m.content || ''));
      return { said: mine.join('\n'), last: mine[mine.length - 1] || '', connected: (readSettings().connectors || []).filter(c => c && c.enabled !== false).map(c => String(c.name || '')),
        worked: all.some(m => m.role === 'tool' && m.data && /^run_/.test(m.data.name || '')), cadShown: all.some(m => m.role === 'tool' && m.data && m.data.suggest && m.data.suggest.id === 'cadquery'),
        offered: all.flatMap(m => (m.role === 'tool' && m.data && (m.data.install || m.data.suggest || {}).keys) || []) }; };
    // 2.198: a part wanted in a CAD program that is not here, and CadQuery is: it is switched on for the job (a small model offered to add
    // an unchecked SolidCraft tool instead).
    const cadFor = !here && !hasPart && cadReady() ? ((await untilStop(programs.cad({ ...aboutPrograms(), cadReady: true }), abort.signal).catch(() => null)) || {}).cad : undefined, cadHere = cadFor !== undefined;
    const conns = await connectors.forChat(chatId, emit, {
      // 2.203: the program the user named is another one than CadQuery (it said "I assume that's the one you meant by SolidCraft")
      also: c => (cadFor && toolOf(c) === 'cadquery' ? `\n${cadFor} was not found on the user's computer. CadQuery is another program: say that you use it instead, and that the STEP file opens in ${cadFor}.` : ''),
      title: (store.getChat(chatId) || {}).title || '',
      uses: c => (hasPart && !here && !!(catalogOf(c) || {}).parts) || (cadHere && toolOf(c) === 'cadquery'), what: c => (catalogOf(c) || {}).short || '',
      // 2.101: a program the user named in this chat is switched on at once and does the job; and how much of this
      // model's room one program's tools may take before they are found by name instead of all being listed.
      said: store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.hidden)).map(m => String(m.content || '')).join('\n'),
      nCtx: ctx.info(model).nCtx,
      used: store.messages(chatId).filter(m => m.role === 'tool' && m.data && m.data.name && m.data.ok !== false).map(m => (m.data.name === 'use_program' ? `use_program:${(m.data.args || {}).name || ''}` : m.data.name)) });
    connsNow = conns;
    // 2.68: said in the chat (not to the model) when a program works in the user's own open window.
    if (conns && conns.windows) for (const w of conns.windows()) emit({ type: 'window', name: w.name, version: w.version });
    // While it waits for the user's OK, other chats may use the engine; it takes its turn back afterwards.
    const waiting = ask => async (n, callId, sig) => {
        if (turnHeld) { engineTurn.release(); turnHeld = false; }
        const choice = await ask(n, callId, sig);
        if (choice === 'stopped' || sig.aborted) return 'stopped';
        if (engineTurn.busy) {
          emit({ type: 'status', text: 'Waiting for the answer in another chat to finish…' });
          try { await engineTurn.wait(sig); } catch { return 'stopped'; }
        } else engineTurn.busy = true;
        turnHeld = true;
        return choice;
    };
    if (conns) conns.approve = waiting(conns.approve);
    // 2.110: the browser pane's four tools, only in a chat that uses it (costs nothing in any other chat).
    // (2.178: also in a chat that works on the computer itself, but not from a terminal: nobody sees the pane there.)
    webNow = (here && term) || research || talk || cadChat(chatId) ? null : browser.forChat(chatId, {
      said: store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.hidden)).map(m => String(m.content || '')).join('\n'),
      used: store.messages(chatId).some(m => m.role === 'tool' && m.data && /^browser_(open|click|type|read)$/.test(m.data.name)) });
    // 2.120: the speech tool, the same way: only in a chat where the user wrote about sound, a voice or reading aloud.
    const aboutSpeech = { clip: () => newestClip(chatId), used: store.messages(chatId).some(m => m.role === 'tool' && m.data && m.data.name === 'make_speech'),
      said: store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.hidden)).map(m => String(m.content || '')).join('\n') };
    aboutSpeech.hasNatural = speech.wanted(aboutSpeech) && await hasNaturalVoice();
    // The music tool, the same way.
    const aboutMusic = { said: aboutSpeech.said, used: store.messages(chatId).some(m => m.role === 'tool' && m.data && m.data.name === 'make_music') };
    // 2.130: the video tool, the same way.
    const aboutVideo = require('./lib/pictures').wantsVideo({ said: aboutSpeech.said, used: !!newestClip(chatId),
      offered: store.messages(chatId).filter(m => m.role === 'assistant').map(m => String(m.content || '')).join('\n') });
    // 2.209: a video or a song is asked for, and its model is not here: where it is, how large, and whether this computer can run it (lib/notyet.js).
    const notYet = [], aboutSong = require('./lib/music').wanted(aboutMusic);
    if ((aboutVideo || aboutSong) && !research && !talk) try {
      const pic = pictures.status(), mus = music.status(), hw = await setup.hardware().catch(() => null), NY = require('./lib/notyet');
      if (aboutVideo && pic.supported) notYet.push(NY.line('real videos', pic.models.filter(m => m.video), hw, ' A drawn animation as a page you can still offer.'));
      if (aboutSong && mus.supported) notYet.push(NY.line('songs and music', mus.models, hw));
    } catch (e) { console.log(`[notyet] ${e.message}`); }
    const askUser = waiting((what, callId, sig) => connectors.waitApproval(chatId, callId, what, sig));
    if (conns && conns.failed.length) emit({ type: 'status', text: conns.failed.map(f => `${f.name} could not start: ${f.error}`).join(' · ') });
    // 2.49: workspace on demand (setting workspaceOnDemand, on unless set to false; OAK_WS_ON_DEMAND=0/1 for tests): a chat that has not used the workspace gets one small tool
    // (use_workspace) instead of its tools and rules, and the model switches it on when the task needs it.
    const WS_USED = new Set([...require('./lib/tools').WS_NAMES, 'use_workspace']);
    const wsAsleep = !!ws && !here && !research && (process.env.OAK_WS_ON_DEMAND === '1' || (process.env.OAK_WS_ON_DEMAND !== '0' && readSettings().workspaceOnDemand !== false)) &&
      !store.messages(chatId).some(m => m.role === 'tool' && m.data && WS_USED.has(m.data.name));
    // 2.101: the user asked for a program in this chat, so the job is that program's: Oakbloom's own part tools (looking at
    // a scan, its sketches, comparing) are not offered next to it, as they would not be in any other app the program is
    // connected to. Unless the program asked for is the one Oakbloom's own build uses.
    const asked = conns && conns.askedFor ? conns.askedFor() : [];
    const ownOut = asked.length > 0 && !asked.some(n => /cadquery/i.test(n));
    const suggest = here ? null : suggestTools(aboutPrograms);
    if (hasPart && !here && getScanAddon()) { emit({ type: 'status', text: 'Adding Scan to CAD…' }); await untilStop(getScanAddon() || Promise.resolve(), abort.signal).catch(() => {}); emit({ type: 'status', text: '' }); }   // 2.214
    const go = () => agent.run({ llama, store, connectors: conns, tools: Object.assign(withVersions(makeTools({ wsAsleep, browser: webNow, connectors: conns, suggest, parts: !here && !ownOut && ((conns && conns.names().length) || cadChat(chatId)) ? partsTools : null, lean: !!(conns && cadChat(chatId)) && !scanAsk.otherJob(store.messages(chatId)), pictures: here && !aboutVideo && !speech.wanted(aboutSpeech) && !require('./lib/music').wanted(aboutMusic) && !require('./lib/pictures').wantsPicture(aboutSpeech.said) ? null : joinTools(pictures.tools({ chatPictures: () => chatPictures(chatId), video: aboutVideo }), speech.tools(aboutSpeech), music.tools(aboutMusic)), web, workspace: ws, memory: readSettings().memory === false ? null : memory, chatId, docs, docIds: [...docs.idsIn(store.messages(chatId)), ...projectDocIds(chatId)], picIds: docs.picsIn([...docs.textsOf(store.messages(chatId)), ...((projectOf(chatId) || {}).files || []).map(f => String(f.text || ''))]), pageChars: research ? 7000 : 12000, files, past: readSettings().chatSearch === false || !store.listChats().some(c => c.id !== (warm ? warm.chat : chatId)) || cadChat(chatId) ? null : pastchats.make(store, chatId), folders: !here && userFolders.folders().length ? userFolders : null }), ws && !here ? wsKind : null, chatId), { askUser, notYet: notYet.filter(Boolean).join('\n'), savedIn: here ? '' : (folder ? projectDirs.full(folder) : HOME.workspace).replace(os.homedir() + path.sep, ''), partsList: partsNow, scanOffer: here || ownOut || addons.dirOf('scan-to-cad') ? null : scanCard, missing: here ? null : (a, out) => untilStop(programs.offer(programs.missing(a, out).join(' , '), aboutPrograms()), abort.signal),
      // 2.194: the card before a step is spent (early), at the workspace's door (atWork), or instead of a copy built inside it (copying).
      ...(here || research || talk || hasPart || !computerLib.supported() ? {} : { early: async () => suggest.orConnect(await suggest.cadCard(await untilStop(programs.early({ ...aboutPrograms(), cadOpen: suggest.cadOpen() }), abort.signal))), atWork: () => untilStop(programs.note(aboutPrograms()), abort.signal), copying: a => untilStop(programs.copying(a, aboutPrograms()), abort.signal) }) }), chatId, model, research: !!research, talk, warm, project: projectOf(chatId), instructions: readSettings().instructions || '', thinking: think, signal: abort.signal, emit: ev => { if (ev.type === 'thinking') thought = true; emit(ev); }, dataUrl: images.dataUrl, saveImage: png => images.saveAll([`data:image/png;base64,${png.toString('base64')}`])[0], saveClip: images.saveClip, saveSound: (wav, over) => (over ? images.saveDub(over, wav) : images.saveSound(wav)), keepMade: made.keep, buildPictures: readSettings().buildPictures !== false });
    try { await go(); }
    catch (e) {
      // A model that crashes the engine while loading: fix the known cases in its settings and try once more.
      const msg = String(e && e.message);
      if (abort.signal.aborted) throw e;
      if (ctx.isOverflow(e)) {
        // More than the model can read at once: now that the engine told its real size, make room (summarize
        // the earlier part of the chat) and try once more.
        emit({ type: 'status', text: 'The chat was more than the model can read at once. Making room and trying again…' });
        emit({ type: 'discard' });
        await summary.ensure({ llama, store, chatId, model, ...room(), dataUrl: () => 'data:', emit, signal: abort.signal });
      }
      else if (arc.failedSince(arcT0) && /connection terminated/i.test(msg)) emit({ type: 'discard' });   // 2.170: the normal engine writes the answer again
      else if (lostCard(msg, model)) await healDeviceLost(model, emit);
      else if (!/failed to load/i.test(msg) || !(await healLoad(model, emit))) throw e;
      const again = Date.now();
      try { await go(); }
      catch (e2) {
        // 2.171: a new ArcAngel version and then the earlier one, in the same answer: the normal engine writes it.
        if (!abort.signal.aborted && arc.failedSince(again) && /connection terminated/i.test(String(e2 && e2.message))) { emit({ type: 'discard' }); await go(); }
        else throw !abort.signal.aborted && lostCard(String(e2 && e2.message), model) ? new Error('The graphics card stopped twice in the middle of the answer (the driver reset it). Try again; if it keeps happening, pick a smaller model.') : e2;
      }
    }
    emit({ type: 'answered' });                       // talk mode can read it aloud now; the title comes after
    noteStop();
    // The model is loaded now: learn which thinking levels it offers (the Thinking control adapts to it).
    if (thought) thinking.sawThinking(model);
    ctx.learnProps(llama, model).catch(() => {});
    thinking.learn(llama, model).then(n => { if (n) emit({ type: 'thinking-info', model, info: thinking.info(model) }); }).catch(() => {});
    // 2.127: not after Stop: the window stayed busy, with no Continue button, until the title was written. The next answer names it.
    if (!abort.signal.aborted && !warm) await nameChat(chatId, model, emit, abort.signal);
  } catch (e) {
    // 2.215: the engine ended in the middle of the answer (closed, updated, crashed): what was written stays in the chat as a stopped
    // answer, so that Continue goes on from it. Before, the chat kept only "terminated", and Continue began a new answer.
    const lost = !abort.signal.aborted && ENGINE_GONE.test(String(e && e.message || e)), cut = (closing || lost || (e && e.stalled)) && !abort.signal.aborted && half && half.text();
    if (lost) console.log(`[chat] ${chatId.slice(0, 8)}: the engine stopped in the middle (${e.message}), ${cut ? cut.content.length : 0} characters kept`);
    if (cut) { store.addMessage(chatId, 'assistant', cut.content, { ...(cut.thinking ? { thinking: cut.thinking } : {}), stopped: true, model }); emit(lost || !closing ? { type: 'error', message: lost ? GONE_SAY : e.message } : { type: 'stopped' }); }
    else if (abort.signal.aborted) { noteStop(); console.log(`[chat] ${chatId.slice(0, 8)}: stopped by the user (${model})`); emit({ type: 'stopped' }); }
    else {
      console.error(e);
      let msg = String(e && e.message || e);
      if (lost) msg = /^fetch failed$/.test(msg) ? 'The model could not be reached. Press Continue to try again.' : GONE_SAY;
      else if (ctx.isOverflow(e)) {
        const { nCtx } = ctx.info(model);
        msg = `This is more text than ${model.replace(/^.*\//, '').replace(/[-_.]GGUF.*$/i, '').replace(/:.*$/, '')} can read at once (it holds about ${nCtx.toLocaleString('en-GB')} tokens). ` +
          'Send very long text as an attached file (Oakbloom then lets the model search it), start a new chat, or pick a model that can read more.' + ctx.hint(model);
      } else if (/HTTP 501|not_supported|without text generation|does not support chat|embedding/i.test(msg)) {
        markNotChat(model);
        msg = `${model} is not a chat model (it cannot write replies). Pick a chat model at the top, or remove this one in "Setup".`;
      } else if (/failed to load/i.test(msg)) {
        const why = engineLoadError(model);
        // "failed to load model ''": the engine lists the model, but its files are gone or incomplete
        // (a test PC: Qwen4 half deleted while another program had it open).
        if (/failed to load model ''|failed to load model$/i.test(why || '')) msg = `The files of ${model} are missing or incomplete. Download it again under "Setup" → Model.`;
        else msg = `The engine could not load ${model}.` + (why ? ` Reason: ${why.slice(0, 300)}` : '') +
          (/out of memory|failed to allocate/i.test(why || '') ? ' The graphics card ran out of memory; try a smaller model.' : ' Try another model, or send the log file logs\\engine.log for help.');
      } else if (/image|multimodal|mmproj|vision/i.test(msg) && store.messages(chatId).some(m => m.data && m.data.images)) {
        msg = `This model can't see images (${model}). Pick a model with vision, such as Qwen4, or start a new chat without images.`;
      }
      // Keep the error in the chat, so a reopened chat shows why that message got no answer.
      try { store.addMessage(chatId, 'error', msg, {}); } catch {}
      emit({ type: 'error', message: msg });
    }
  } finally {
    if (webNow) webNow.done();
    if (connsNow) connsNow.done();
    arcQuiet();
    if (turnHeld) engineTurn.release();
    running.delete(chatId);
    clearInterval(working); if (half) half.end();
    if (live.get(chatId) === run) live.delete(chatId);
    store.touchChat(chatId, null);
    for (const l of run.listeners) if (!l.writableEnded) l.end('data: {"type":"end"}\n\n');   // 2.215: without it, Oakbloom stopped in the middle
  }
}

// The project a chat belongs to (its name, instructions and files go into the model's instructions).
function projectOf(chatId) {
  const c = store.getChat(chatId);
  return c && c.project ? store.getProject(c.project) : null;
}
const folderOf = chatId => projectDirs.ofChat(store.messages(chatId), projectOf(chatId), HOME.workspace);
function projectDocIds(chatId) {
  const p = projectOf(chatId);
  return p ? p.files.filter(f => f.doc).map(f => f.doc) : [];
}

// After the first answer, the model gives the chat a short title (like "Snake game") in place of the start
// of the first message. Quick (no thinking, a few words); on any problem the old title simply stays.
async function nameChat(chatId, model, emit, stop) {
  const chat = store.getChat(chatId);
  if (!chat || !chat.autotitle) return;
  const msgs = store.messages(chatId);
  const user = msgs.find(m => m.role === 'user');
  const answerText = msgs.filter(m => m.role === 'assistant' && m.content).map(m => m.content).pop() || '';
  if (!user) return;
  const files = ((user.data && user.data.files) || []).map(f => f.name).join(', ');
  // 2.215: a chat that begins with a scan made into a CAD part is named by its file, without the model (seen: 7 of 14 were "CAD Part from STL Scan")
  const scans = ((user.data && user.data.files) || []).map(f => String(f.name || '')).filter(n => /\.(stl|obj)$/i.test(n)).map(n => n.replace(/\.[^.]+$/, ''));
  if (scans.length && msgs.some(m => m.role === 'assistant' && m.data && m.data.built)) {
    const sv = offertext.swedish(user.content), title = `${sv ? (scans.length > 1 ? 'CAD-delar' : 'CAD-del') : scans.length > 1 ? 'CAD parts' : 'CAD part'}: ${scans.join(', ')}`;
    const t = title.length > 60 ? title.slice(0, 59) + '…' : title; store.setAutoTitle(chatId, t, false); emit({ type: 'title', title: t }); return;
  }
  const ask = `${user.content || ''}${files ? `\n(Attached: ${files})` : ''}`.slice(0, 1500);
  let out = '';
  try {
    await llama.streamChat({ model, signal: AbortSignal.any([AbortSignal.timeout(30000), ...(stop ? [stop] : [])]), messages: [
      { role: 'system', content: 'You name chats. Reply with a short title of 2 to 5 words for the chat below, in ' + (offertext.swedish(user.content) ? 'Swedish. ' : offertext.english(user.content) ? 'English. ' : 'the language the user wrote in. ') +
        'Only the title: no quotes, no full stop, no emoji, no "Title:".' },
      { role: 'user', content: `The user wrote:\n${ask}\n\nThe answer began:\n${answerText.slice(0, 600)}` },
    ], extra: { ...(thinking.alwaysThinks(model) ? thinking.quick(model, 24) : { max_tokens: 24, chat_template_kwargs: { enable_thinking: false } }), temperature: 0.3 },
    onEvent: ev => { if (ev.type === 'text') out += ev.text; } });
  } catch { return; }
  const title = out.replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
  const clean = title.replace(/^(title|titel)\s*:\s*/i, '').replace(/^["'“”*#\s]+|["'“”*.\s]+$/g, '').slice(0, 60);
  if (clean.length < 2 || clean.split(/\s+/).length > 8) return;
  const now = store.getChat(chatId);
  if (!now || !now.autotitle) return;           // renamed by the user meanwhile
  store.setAutoTitle(chatId, clean, false);
  emit({ type: 'title', title: clean });
}

// mode: 'send' (new message), 'edit' (replace message :msgId and everything after it), 'regenerate'
// 2.174: "This computer" (lib/computer.js), and the terminals that wait for an answer ("oakbloom", terminal.js). A command of
// such a chat goes to its terminal as an event of the answer; the terminal runs it and posts what came of it (/exec).
const offertext = require('./lib/offertext');
const computerLib = require('./lib/computer');
const computer = computerLib.make({ dataDir: DATA, hint: programs.hint });
const terminals = new Map();
function terminalFor(res, chatId, t) {
  const waiting = new Map();
  const send = obj => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
  const term = { cwd: typeof t.cwd === 'string' && path.isAbsolute(t.cwd) ? t.cwd : null,
    result: b => { const f = waiting.get(String(b.id || '')); if (f) f(b); return !!f; },
    run: ({ command, cwd, secs, signal, looks, admin }) => new Promise(resolve => {
      const id = require('node:crypto').randomUUID(), started = Date.now();
      const done = b => { if (!waiting.delete(id)) return; if (signal) signal.removeEventListener('abort', onAbort);
        resolve({ code: Number.isInteger(b.code) ? b.code : -1, out: String(b.out || ''), why: String(b.why || ''), cwd: typeof b.cwd === 'string' && path.isAbsolute(b.cwd) ? b.cwd : cwd, secs: (Date.now() - started) / 1000 }); };
      const onAbort = () => { send({ type: 'exec-stop', id }); setTimeout(() => done({ code: 130, why: 'stopped' }), 5000).unref(); };
      waiting.set(id, done);
      if (res.destroyed || res.writableEnded) return done({ code: -1, why: 'the terminal was closed' });
      send({ type: 'exec', id, command, cwd, secs, looks: !!looks, admin: !!admin });
      if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    }) };
  terminals.set(chatId, term);
  res.on('close', () => {
    if (terminals.get(chatId) === term) terminals.delete(chatId);
    for (const f of [...waiting.values()]) f({ code: -1, why: 'the terminal was closed' });
    if (!res.writableEnded) { const a = running.get(chatId); if (a) a.abort(); }          // closed in the middle of an answer
  });
}

async function handleAnswer(req, res, chatId, mode, msgId) {
  const chat = store.getChat(chatId);
  if (!chat) return sendJson(res, 404, { error: 'chat not found' });
  let body;
  try { body = await readJson(req, 48_000_000); } catch { return sendJson(res, 400, { error: 'bad request (attachments too large?)' }); }
  if (!engineHas) await llamaModels();   // 2.203: the first question, before anyone asked the engine what it has
  const model = readSettings().model;   // 2.71: the one model (or its uncensored version), whatever the window sent
  if (homeMove) return sendJson(res, 409, { error: 'Oakbloom is moving its files to another folder. Send it again when that is done.' });
  if (modelMove && modelMove.phase === 'switch') return sendJson(res, 409, { error: 'Oakbloom is changing to the new model folder. Send it again in a minute.' });
  if (running.has(chatId)) return sendJson(res, 409, { error: 'this chat is already answering' });
  if (typeof body.thinking === 'string') store.setChatThinking(chatId, body.thinking);
  if (typeof body.computer === 'boolean') store.setChatPlace(chatId, body.computer ? 'computer' : '');
  if (body.terminal && computerLib.supported()) terminalFor(res, chatId, body.terminal);
  // 2.182: the user pressed "Install" on a card of this chat: the command that card showed runs once without a second card.
  computer.expect(chatId, typeof body.install === 'string' && store.messages(chatId).some(m => m.role === 'tool' && m.data && m.data.install && !m.data.install.installed && m.data.install.command === body.install) ? body.install : null);

  if (mode === 'regenerate') {
    const last = store.lastUserMessageId(chatId);
    if (!last) return sendJson(res, 400, { error: 'nothing to regenerate' });
    return answer(res, chatId, model, body.webSearch, emit => {
      removeImagesOf(store.setAside(chatId, last));
      emit({ type: 'user', id: last });
    }, body.workspace, body.research === true, body.talk === true);
  }

  // 2.26: Continue a stopped (or failed) answer: an automatic message asks the model to go on where it stopped.
  if (mode === 'continue') {
    const rows = store.messages(chatId).filter(r => r.role !== 'tool');
    const lastRow = rows[rows.length - 1];
    if (!lastRow || !((lastRow.role === 'assistant' && lastRow.data && lastRow.data.stopped) || lastRow.role === 'error')) return sendJson(res, 400, { error: 'there is no stopped answer to continue' });
    // 2.127: stopped before anything was written or done: the question is simply answered.
    const before = rows[rows.length - 2];
    if (lastRow.role === 'assistant' && !String(lastRow.content || '').trim() && before && before.role === 'user') return answer(res, chatId, model, body.webSearch, emit => {
      store.deleteFrom(chatId, lastRow.id);
      emit({ type: 'user', id: before.id });
    }, body.workspace, body.research === true, false);
    return answer(res, chatId, model, body.webSearch, emit => {
      const id = store.addMessage(chatId, 'user', '[Automatic message from Oakbloom] The user pressed Continue: go on with your previous answer exactly where it stopped. ' +
        'Do not repeat what you already wrote and do not apologise; just continue (finish the sentence or code block it stopped in).', { hidden: true, auto: 'continue' });
      emit({ type: 'user', id });
    }, body.workspace, body.research === true, false);
  }

  let content = String(body.content || '').trim();
  if (content.length > 200_000) return sendJson(res, 413, { error: 'message too long' });
  let files, saved = [], old = null;
  try { files = checkFiles(body.files); } catch (e) { return sendJson(res, 400, { error: e.message }); }

  if (mode === 'edit') {
    old = store.getMessage(chatId, Number(msgId));
    if (!old || old.role !== 'user') return sendJson(res, 404, { error: 'message not found' });
    saved = (old.data && old.data.images) || [];           // an edit keeps the message's images and files
    if (!body.files) files = (old.data && old.data.files) || [];
  } else {
    try { saved = images.saveAll(body.images); } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  // 2.203: the files themselves get a place in the chat's folder, for the steps that work there (lib/attached.js).
  const place = list => { const f = folderOf(chatId), full = (store.getChat(chatId) || {}).place === 'computer'; return attached.stamp(list, { chat: chatId, folder: f || '', full, root: f ? projectDirs.full(f) : HOME.workspace }); };
  if ((mode !== 'edit' || body.files) && body.talk !== true) files = place(files);
  if (mode !== 'edit' && body.talk !== true && saved.length) { const f = folderOf(chatId); saved = attached.stampPictures(saved, id => (images.read(id) || {}).buf, { chat: chatId, folder: f || '', full: (store.getChat(chatId) || {}).place === 'computer', root: f ? projectDirs.full(f) : HOME.workspace }); }
  // 2.24.1: very long pasted text and text files go on the side (searched by the model), sized by the model's context.
  const sentText = content;
  const pasteLimit = Math.min(40000, Math.floor(ctx.historyChars(model, 24000, agent.CONTEXT_CHARS) * 0.45));
  if (content.length > pasteLimit) {
    const { ask, rest } = require('./lib/longask').split(content);
    files = [...files, { ...place([{ name: 'Pasted text.txt', text: rest }])[0], text: docs.keep('Pasted text.txt', rest, pasteLimit).text, chars: rest.length }];
    content = ask;
  }
  files = files.map(f => (f.text.length > pasteLimit && !/^\[doc:[0-9a-f]{12}\]/.test(f.text) ? { ...f, text: docs.keep(f.name, f.text, pasteLimit).text, chars: f.text.length } : f));
  // 2.203: of a long table the model sees the start and the odd rows, and works with the file (needs a folder it can work in).
  if (lightws.status().ready || (store.getChat(chatId) || {}).place === 'computer') files = files.map(f => { const short = f.at && !f.short && longtable.short(f.name, f.text); return short ? { ...f, short } : f; });
  if (!content && !saved.length && !files.length) return sendJson(res, 400, { error: 'the message is empty' });

  return answer(res, chatId, model, body.webSearch, emit => {
    if (old) removeImagesOf(store.setAside(chatId, (store.messages(chatId).filter(r => r.id < old.id).pop() || { id: 0 }).id, content), saved);
    const first = store.messages(chatId).length === 0;
    const data = {};
    if (saved.length) data.images = saved;
    if (files.length) data.files = files;
    if (body.talk === true) data.talk = true;                 // lib/agent.js: how to answer something said out loud
    // 2.210: pages the user put back to an earlier version since (the model would go on from the newest).
    const back = [...new Set([...((old && old.data && old.data.pagesBack) || []), ...store.pages.backs(chatId)])]; if (back.length) data.pagesBack = back;
    const userId = store.addMessage(chatId, 'user', content, Object.keys(data).length ? data : null);
    emit({ type: 'user', id: userId });
    if (first && !old) {
      const title = sentText ? makeTitle(sentText) : files.length ? makeTitle(files[0].name) : (saved.length > 1 ? 'Images' : 'Image');
      store.setAutoTitle(chatId, title, true); emit({ type: 'title', title });
    }
  }, body.workspace, body.research === true, body.talk === true);
}

// ---------- setup: the engine, models, settings and self-test ----------
const setup = require('./lib/setup');
const upgrade = require('./lib/upgrade').make({ setup, dataDir: DATA, log: t => console.log(t) });
// The models on this computer, also when the engine is not running: every id Oakbloom knows of that has files.
const modelsOnDisk = () => [...new Set([...Object.keys(setup.iniSections(setup.readIni())), ...setup.MODELS.flatMap(m => [m.id, m.uncensored.id]), ...setup.ALTS.flatMap(a => [a.id, ...(a.uncensored ? [a.uncensored.id] : [])]), ...installed.load().models, readSettings().model])].filter(id => id && id !== '*' && modelBytes(id) > 0);
// Every version of a model that is one card in Setup.
const sameModel = id => (setup.tierOf(id) ? setup.MODELS : [setup.altOf(id)].filter(Boolean)).flatMap(m => [m.id, ...(m.uncensored ? [m.uncensored.id] : [])]);
const llamaUp = async () => (await llamaModels()).ok;
// 2.204: a download that was stopped must not hide the version that is already whole (lib/hubcache.js).
// 2.218: it goes on by itself when Hugging Face is busy or the network blinks, and says when the disk is full (lib/modelget.js).
const modelget = require('./lib/modelget');
const freeForModels = () => { try { fs.mkdirSync(engine.HF_CACHE, { recursive: true }); const st = fs.statfsSync(engine.HF_CACHE); return st.bavail * st.bsize; } catch { return null; } };
const downloadModel = (id, signal, onProgress, sidecars, say) => modelget.get({ signal, onProgress, say, logFile: path.join(ROOT, 'logs', 'engine.log'), free: freeForModels, log: t => console.log(t),
  once: async progress => {
    await setup.downloadModel(LLAMA, id, signal, progress, undefined, sidecars);
    // 2.127: the engine says "finished" also when Hugging Face refused to send anything (seen: HTTP 429, too many requests).
    if (setup.isModel(id) && filesMissing(id, {})) throw new Error('Hugging Face did not send the model. It may be busy, or your network blocks it. Wait a few minutes and try again.');
  } }).catch(e => { engine.tidyModels(); throw e; });
// Settings for all models that depend on what this engine knows (2.28): written into [*] before the engine
// starts, never over a value the user set. Also takes out the old Qwen4-only memory rule once, so the engine
// sizes that model itself like any other (only when the engine can do that: it knows --fit-ctx).
async function prepareEngineSettings() {
  try {
    const sup = await engine.supports();
    const hw = await lookHardware().catch(() => ({}));
    // 2.36: other hardware than last time? Then Oakbloom's own settings are worked out again first.
    let changed = false;
    try { changed = upgrade.check({ hw, ids: modelsOnDisk(), bytesOf: modelBytes, sup, mtpOf }); } catch (e) { console.log(`[hardware] ${e.message}`); }
    changed = setup.ensureGlobal(setup.globalPresetFor(hw, sup)) || changed;
    if (changed) console.log(`[setup] settings for all models: ${Object.entries(setup.globalPresetFor(hw, sup)).map(([k, v]) => `${k} = ${v}`).join(', ')}`);
    if (sup.fitCtx && !readSettings().moeRuleDropped) {
      const hit = setup.dropOldMoeRule();
      writeSettings({ moeRuleDropped: true });
      if (hit.length) { changed = true; console.log(`[setup] the engine now sizes ${hit.join(', ')} itself (took out n-gpu-layers 99 + n-cpu-moe 36; backup: models.ini.bak)`); }
    }
    // 2.71.2: one settings section per model ("UD-" sections renamed or dropped; the engine drops "UD-" from names).
    try { const ud = setup.fixUdSections(); if (ud.length) { changed = true; console.log(`[setup] ${ud.join('; ')} (backup: models.ini.bak)`); } } catch (e) { console.log(`[setup] ${e.message}`); }
    // 2.40: the old Intel/Arc settings go once (they were for Intel's old driver; slower with the new one).
    if (!readSettings().arcRulesDropped) {
      const hit = setup.dropOldArcRules(hw, modelBytes);
      writeSettings({ arcRulesDropped: true });
      if (hit.length) { changed = true; console.log(`[setup] took out the old Intel/Arc settings (${hit.join('; ')}; backup: models.ini.bak)`); }
    }
    // 2.60: models already on this computer whose file has its own guessing layers (once per model).
    if (sup.draftMtp) for (const id of modelsOnDisk()) { try { changed = applyMtp(id, sup) || changed; } catch (e) { console.log(`[setup] ${id}: ${e.message}`); } }
    for (const a of setup.ALTS) for (const id of [a.id, a.uncensored && a.uncensored.id]) if (id) {
      if (dropLostDrafter(id)) changed = true;
      if (templateFile(id) && (setup.iniSections(setup.readIni())[id] || {})['chat-template-file'] === templateFile(id)) changed = applyTemplate(id) || changed;   // 2.107: still there, and the current one
      // 2.105.1: 2.105.0 used the guess-ahead file without a fixed context.
      const sec = a.drafter && setup.iniSections(setup.readIni())[id];
      if (sec && sec['model-draft'] === drafters.file(a.drafter) && sec['ctx-size'] === undefined && setup.setPresetKey(id, 'ctx-size', String(setup.presetOf(a, hw)['ctx-size']))) { changed = true; console.log(`[setup] ${id}: a fixed context next to its guess-ahead file`); }
    }
    // 2.85 (once per model, settings.tuneSet): Oakbloom's own earlier values move to the measured ones, a value the user
    // typed stays. Guessing 2 ahead -> 3 (setup.MTP_AHEAD). A model bigger than the graphics card: 32,768 -> 65,536
    // (setup.BIG_CTX), also when its section has none: until 2.71.1 the size check counted Unsloth's 240 MB drafter file
    // as the model, so Qwen4 Q4_K_M looked small enough for the card and its section was written without ctx-size.
    for (const id of modelsOnDisk()) {
      try {
        if ((readSettings().tuneSet || []).includes(id) || setup.altOf(id)) continue;   // 2.103: these keep their own settings
        writeSettings({ tuneSet: [...(readSettings().tuneSet || []), id] });
        const sec = setup.iniSections(setup.readIni())[id] || {};
        const did = [];
        if (sec['spec-type'] === 'draft-mtp' && sec['spec-draft-n-max'] === '2' && setup.setPresetKey(id, 'spec-draft-n-max', String(setup.MTP_AHEAD))) did.push(`spec-draft-n-max = ${setup.MTP_AHEAD}`);
        if (setup.fitOf(hw, modelBytes(id)) !== 'gpu' && (sec['ctx-size'] === '32768' || (sec['ctx-size'] === undefined && setup.isModel(id))) && setup.setPresetKey(id, 'ctx-size', String(setup.BIG_CTX))) did.push(`ctx-size = ${setup.BIG_CTX}`);
        if (did.length) { changed = true; console.log(`[setup] ${id}: ${did.join(', ')} (measured on the test PC 2026-12-18; backup: models.ini.bak)`); }
      } catch (e) { console.log(`[setup] ${id}: ${e.message}`); }
    }
    // 2.217 (once per model, settings.cardSet): set up while a chip built into the processor was taken for a large graphics card (cards.js), Qwen 4 got no
    // context of its own, because it seemed to fit the card whole. upgrade.check puts that right too, but only when it knows what was there before.
    for (const id of modelsOnDisk()) {
      try {
        if (!hw.ram || !setup.tierOf(id) || (readSettings().cardSet || []).includes(id)) continue;
        writeSettings({ cardSet: [...(readSettings().cardSet || []), id] });
        if (setup.fitOf(hw, modelBytes(id)) === 'gpu' || (setup.iniSections(setup.readIni())[id] || {})['ctx-size'] !== undefined) continue;
        if (setup.setPresetKey(id, 'ctx-size', String(setup.BIG_CTX))) { changed = true; console.log(`[setup] ${id}: ctx-size = ${setup.BIG_CTX} (it is bigger than the graphics card; backup: models.ini.bak)`); }
      } catch (e) { console.log(`[setup] ${id}: ${e.message}`); }
    }
    // 2.107.1 (once per model, settings.roomSet): room on an Intel card for what a newer engine does not count itself. A value
    // the user typed (for the model or for all) stays.
    for (const id of modelsOnDisk()) {
      try {
        if (!setup.isModel(id) || (readSettings().roomSet || []).includes(id) || !setup.needsRoom(hw, id, modelBytes(id), sup)) continue;
        writeSettings({ roomSet: [...(readSettings().roomSet || []), id] });
        const all = setup.iniSections(setup.readIni());
        if ((all[id] || {})['fit-target'] !== undefined || (all['*'] || {})['fit-target'] !== undefined) continue;
        if (setup.setPresetKey(id, 'fit-target', String(setup.FIT_TARGET))) { changed = true; console.log(`[setup] ${id}: fit-target = ${setup.FIT_TARGET} (this engine needs more room on an Intel card; backup: models.ini.bak)`); }
      } catch (e) { console.log(`[setup] ${id}: ${e.message}`); }
    }
    // 2.158 (once per model, settings.hostSet): faster reading on Linux with an Intel card. A value the user typed stays.
    for (const id of modelsOnDisk()) {
      try {
        if (!setup.isModel(id) || (readSettings().hostSet || []).includes(id) || !setup.readsOnHost(hw, id, modelBytes(id), sup)) continue;
        writeSettings({ hostSet: [...(readSettings().hostSet || []), id] });
        const all = setup.iniSections(setup.readIni());
        if (setup.HOST_KEYS.some(k => (all[id] || {})[k] !== undefined || (all['*'] || {})[k] !== undefined)) continue;
        if (setup.setPresetKey(id, 'op-offload', 'off')) { changed = true; console.log(`[setup] ${id}: op-offload = off (reads long texts faster on an Intel card on Linux; backup: models.ini.bak)`); }
      } catch (e) { console.log(`[setup] ${id}: ${e.message}`); }
    }
    if (changed && await engine.isUp()) await setup.reloadPresets(LLAMA);
  } catch (e) { console.log(`[setup] could not prepare the engine settings: ${e.message}`); }
}
let lastStartError = null, engineMissing = false;   // 2.30.1: shown in the window's footer
const startLlama = async onStatus => {
  await prepareEngineSettings();
  const r = await engine.start(onStatus).catch(e => ({ ok: false, error: e.message }));
  lastStartError = r && !r.ok ? r.error : null;
  engineMissing = !!(r && !r.ok && r.notInstalled);
  return r;
};
async function restartEngine(send) {
  send({ type: 'status', text: 'Restarting the engine…' });
  const r = await engine.restart(text => send({ type: 'status', text }));
  if (!r.ok) throw new Error(r.error);
}

// A streamed setup job: run(send, signal) sends {type, ...} events; the window shows them.
// Stored documents of deleted chats and project files are removed (at start and shortly after a delete).
function sweepDocs(minAgeMs) {
  try { attached.sweep(store.attachedRefs(), minAgeMs); } catch (e) { console.log('[attached] sweep failed:', e.message); }
  try { const r = docs.sweep(store.docRefs(), minAgeMs); if (r.removed) console.log(`[docs] removed ${r.removed} unused document(s), ${Math.round(r.bytes / 1024)} KB`); } catch (e) { console.log('[docs] sweep failed:', e.message); }
}
let sweepTimer = null;
const SWEEP_MS = Number(process.env.OAK_SWEEP_MS) || 30 * 1000;   // after the start (tests: sooner)
const sweepSoon = () => { clearTimeout(sweepTimer); sweepTimer = setTimeout(() => sweepDocs(), 5000); };
const openStream = res => stream.openStream(res, platform.LINUX);
let activeJobs = 0;
async function job(res, run) {
  activeJobs++; res.on('close', () => { activeJobs--; });
  openStream(res);
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  const send = obj => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
  try { await run(send, abort.signal); send({ type: 'done' }); }
  catch (e) { if (!abort.signal.aborted) { console.error(e); send({ type: 'error', message: String(e && e.message || e) }); } }
  res.end();
}

let setupBusy = false;
const updater = require('./lib/update').make({ root: ROOT, appDir: __dirname, currentVersion: VERSION, log: t => console.log(t),
  busy: () => running.size ? 'An answer is still being written. Wait for it to finish or stop it, then update.'
    : activeJobs > 0 || engineInstalling ? 'A download or setup step is still running. Update when it is done.' : null });
const ghUpdate = require('./lib/ghupdate').make({ dataDir: DATA, currentVersion: VERSION, updater, log: t => console.log(t),
  apiBase: process.env.OAK_TEST_GITHUB || undefined });
// Look for a new release a little after start and then a few times a day (unless switched off; at most every 6 h).
setTimeout(() => ghUpdate.check().catch(() => {}), 30 * 1000).unref();
setInterval(() => ghUpdate.check().catch(() => {}), 3 * 3600 * 1000).unref();
let engineInstalling = false; // the window says "Installing the engine" instead of "Engine is off"
async function setupRoute(req, res, p, M) {
  if (M === 'GET' && p === '/api/setup') {
    const [app, list, hw] = await Promise.all([
      engine.status().then(st => ({ ...st, cudaNote: lastCudaNote })).catch(e => ({ installed: false, problem: e.message })),
      llamaModels(),
      lookHardware(new URL(req.url, 'http://x').searchParams.has('again')).catch(e => ({ error: e.message })),   // 2.218: "Check again"
    ]);
    const installed = new Set(list.models.filter(m => !m.missing).map(m => m.id));
    // 2.71: the one model, with its real size and whether this computer has room; 2.81: listening is whisper.cpp (listen.js).
    // 2.100: the size this computer gets (setup.pickFor), and the other size when its files are here (used until the right
    // size is downloaded, then removable).
    const M = setup.pickFor(hw.error ? null : hw), O = setup.MODELS.find(x => x !== M), auto = setup.autoFor(hw.error ? null : hw);
    const info = async T => {
      const b = await setup.hfSize(T.id), U = T.uncensored, ub = U ? await setup.hfSize(U.id) : 0;
      const o = { id: T.id, name: T.name, quant: T.quant, size: T.size, vision: T.vision, blurb: T.blurb, needs: T.needs, speed: setup.speedOf(T, hw.error ? null : hw), maker: T.maker, bytes: (b ? b + (T.visionBytes || 0.9e9) + (T.sidecarBytes || 0) : T.approxBytes) + (T.drafter ? T.drafter.bytes : 0),   // + its vision file (and guess-ahead file)
        installed: installed.has(T.id), fits: hw.error ? null : T.fits(hw) };
      if (!hw.error && setup.bestFor(T, hw)) o.best = setup.bestFor(T, hw);   // what to choose it for, where there is a choice
      if (!hw.error) o.fit = setup.fitOf(hw, o.bytes);
      if (o.installed) o.context = setup.contextChoice(hw.error ? null : hw, T.id, modelBytes(T.id));   // 2.225
      if (!o.installed) o.kept = Math.min(modelget.kept(engine.HF_CACHE, T.id), o.bytes);   // 2.218: what a stopped download left
      if (!U) return o;
      o.uncensored = { id: U.id, by: U.by, quant: U.quant, bytes: (ub ? ub + (U.visionBytes || T.visionBytes || 0.9e9) + (T.sidecarBytes || 0) : U.approxBytes) + (T.drafter ? T.drafter.bytes : 0), installed: installed.has(U.id) };
      if (o.uncensored.installed) { o.uncensored.pin = pinState(U.id); o.uncensored.context = setup.contextChoice(hw.error ? null : hw, U.id, modelBytes(U.id)); }   // pin: ok / unchecked / bad (2.71)
      return o;
    };
    const model = await info(M);
    // Card + memory together, so the window can say why this size was picked.
    if (!hw.error) model.totalBytes = (hw.ram || 0) + (hw.gpu ? hw.gpu.vram : 0);
    const other = await info(O);
    if (other.installed || other.uncensored.installed) model.other = other;
    // 2.103: models to choose instead of Qwen 4. 2.105: also listed where they do not fit, greyed with the reason.
    const alts = [];
    for (const A of setup.altsFor(hw.error ? null : hw)) {
      const fits = !hw.error && A.fits(hw);
      if (hw.error && !installed.has(A.id) && !(A.uncensored && installed.has(A.uncensored.id))) continue;
      const a = await info(A);
      if (!fits && !hw.error) a.lack = A.lack(hw);
      a.engine = A.engine; a.chosen = readSettings().alt === A.id;
      if (a.uncensored && a.uncensored.installed) a.uncensored.pin = pinState(A.uncensored.id);
      a.auto = A === auto;   // 2.107: this computer's own model where Qwen 4 does not fit (setup.autoFor)
      const G2 = setup.GEMMAS.includes(A) && setup.GEMMAS.find(x => x !== A);   // the other size, when its files are here
      if (G2) { const o = await info(G2); if (o.installed || o.uncensored.installed) a.other = o; }
      a.engineOk = !app.version || setup.buildNo(app.version) >= setup.buildNo(A.engine) || !!app.external;
      alts.push(a);
    }
    const listener = { ...listen.status(), smartAppControl: await smartAppControl() };
    const sections = setup.iniSections(setup.readIni());
    const oldModels = list.models.filter(x => isOldModel(x.id)).map(x => ({ id: x.id, missing: !!x.missing, bytes: x.missing ? 0 : modelBytes(x.id) }));
    return sendJson(res, 200, { oldModels, alts,
      version: VERSION, platform: process.platform, engine: { ...app, installing: engineInstalling }, llamaRunning: list.ok, models: list.models, hardware: { ...hw, ...modelDisk() }, model, listener,
      arcangel: arcInfo(),   // 2.170
      ini: setup.INI, presets: Object.fromEntries(list.models.map(m => [m.id, sections[m.id] || null])),
      notChat: list.models.filter(m => !m.chat).map(m => m.id),
      global: sections['*'] || null,
      defaultModel: readSettings().model, uncensored: readSettings().uncensored === true,
      uncensoredOk: readSettings().uncensored === true || !!readSettings().uncensoredAccepted,   // 2.105: the warning was accepted once
    });
  }
  // 2.36: the computer got other hardware. GET: what to tell the user (or null); POST: "dismiss" or "unpin".
  if (M === 'GET' && p === '/api/setup/upgrade') {
    const n = upgrade.notice();
    return sendJson(res, 200, { notice: n });
  }
  if (M === 'POST' && p === '/api/setup/upgrade') {
    let b = {}; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    if (b.action === 'dismiss') { upgrade.dismiss(); return sendJson(res, 200, { ok: true }); }
    if (b.action === 'unpin') { const ids = upgrade.unpin(); if (ids.length) await setup.reloadPresets(LLAMA); return sendJson(res, 200, { ok: true, models: ids }); }
    return sendJson(res, 400, { error: 'bad request' });
  }
  if (p === '/api/setup/arcangel' && M === 'GET') return sendJson(res, 200, { arcangel: arcInfo() });
  if (M !== 'POST') return sendJson(res, 404, { error: 'not found' });
  let body = {}; try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
  if (setupBusy) return sendJson(res, 409, { error: 'Setup is already doing something. Wait for it to finish.' });
  setupBusy = true;
  try {
    if (p === '/api/setup/install-engine') {
      return await job(res, async (send) => {
        // Nvidia card: also install Nvidia CUDA, so the installer picks the fast CUDA engine (14x faster reading
        // than Vulkan on an RTX 3060 Laptop). Without it, or if the user says no, the Vulkan engine is used.
        const hw = await setup.hardware().catch(() => ({}));
        const nvidia = !!((hw.gpus || []).concat(hw.gpu ? [hw.gpu] : []).some(g => g && g.vendor === 'nvidia'));
        engineInstalling = true;
        // What was there before, for the uninstaller (installed.json).
        const hadEngine = (await engine.status().catch(() => ({}))).installed, hadCuda = engine.cudaInstalled();
        let r0;
        try {
          r0 = await engine.install(text => send({ type: 'status', text }), {
            nvidia, force: !!body.force, build: engineBuild(),
            onProgress: (done, total) => send({ type: 'progress', text: 'Downloading Nvidia CUDA:', done, total }),
          });
        } finally { engineInstalling = false; }
        if (r0 && r0.cudaNote) console.log(`[engine] CUDA not installed: ${r0.cudaNote}`);
        lastCudaNote = nvidia && platform.WIN && !engine.cudaInstalled() ? (r0 && r0.cudaNote) || 'reason unknown' : null;
        installed.record('engine', !!hadEngine);
        if (nvidia) { if (hadCuda) installed.record('cuda', true); else if (engine.cudaInstalled()) installed.record('cuda', false); }
        if (setup.migrateFromLlama()) send({ type: 'status', text: 'Copied your model settings from the Llama app.' });
        const r = await startLlama(text => send({ type: 'status', text }));
        if (!r.ok) throw new Error(r.error);
        // Asked for the fast Nvidia engine but CUDA did not come: say so instead of "Done" (2.20.5).
        if (body.force && lastCudaNote) throw new Error(`The engine still runs on Vulkan, because Nvidia CUDA was not installed: ${lastCudaNote}.`);
        // 2.218: the same on Linux: the installer found no CUDA, so it took another build again.
        if (body.force && platform.LINUX && nvidia && !engine.EXTERNAL && (await engine.status()).cudaBuild === false) throw new Error('The engine still runs without Nvidia CUDA, because the CUDA part of Nvidia’s driver was not found. On Fedora, add it with: sudo dnf install xorg-x11-drv-nvidia-cuda');
        send({ type: 'status', text: 'The engine is running.' });
      });
    }
    // 2.170: ArcAngel. add (packages, download, build, a first question), use (true or false; also "try again"), remove.
    if (p === '/api/setup/arcangel') {
      if (body.action === 'use') { arc.retry(); writeSettings({ arcangel: body.on === true }); if (!body.on) await arc.stop('switched off in Setup'); return sendJson(res, 200, { ok: true }); }
      if (body.action === 'remove') { writeSettings({ arcangel: false }); await arc.remove(); return sendJson(res, 200, { ok: true }); }
      if (body.action !== 'add') return sendJson(res, 400, { error: 'bad request' });
      return await job(res, async (send, signal) => {
        const had = !arc.missing().length;
        await arc.quit();
        await arc.put({ send, signal }); await arc.renew();
        installed.record('intel-packages', had);
        writeSettings({ arcangel: true });
        const model = readSettings().model;
        if (!arc.takes(model)) return;                   // Qwen 4 is not here yet, or another model is chosen
        send({ type: 'status', text: 'Starting ArcAngel and asking it something…' });
        const t0 = Date.now(), r = await fetch(`${LLAMA}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
          body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with just the word: ready' }], ...thinking.quick(model, 200), stream: false }) });
        const said = (((await r.json().catch(() => ({}))).choices || [{}])[0].message || {}).content || '';
        if (arc.busySince(t0)) throw new Error('ArcAngel is added, but another program is using the graphics card now. The normal engine answers until it is free.');
        const st = arc.status(); if (arc.failedSince(t0)) throw new Error(st.failed ? `${st.failed}. Oakbloom goes on with the normal engine.` : `${(st.news || {}).why || 'The new version failed'}. Oakbloom goes on with the earlier version.`);
        if (!/ready/i.test(said)) { writeSettings({ arcangel: false }); await arc.stop('a wrong answer to the first question'); throw new Error(`ArcAngel runs, but answered "${said.trim().slice(0, 60)}" when asked for one word. Oakbloom goes on with the normal engine.`); }
      });
    }
    // 2.225: the context size of a model, for every version of it that is here. It is loaded with it at the next question.
    if (p === '/api/setup/context') {
      const id = String(body.id || ''), c = setup.isModel(id) ? setup.contextChoice(hwKnown, id, modelBytes(id)) : null;
      if (!c || ![c.standard, c.large].includes(body.size)) return sendJson(res, 400, { error: 'This computer does not have room for that context size.' });
      if (running.size || shareBusy) return sendJson(res, 409, { error: 'An answer is still being written. Change the size when it is done.' });
      const ids = sameModel(id).filter(x => x === id || (haveModel(x) && setup.contextChoice(hwKnown, x, modelBytes(x))));
      for (const x of ids) { setup.setPresetKey(x, 'ctx-size', String(body.size)); ctx.expect(x, body.size); }
      console.log(`[setup] ctx-size = ${body.size} for ${ids.join(', ')} (chosen in Setup; backup: models.ini.bak)`);
      if (await llamaUp()) {
        await setup.reloadPresets(LLAMA);
        // Loaded with the old size: put away (by way of ArcAngel too, when it is the one that runs).
        for (const m of (await llamaModels()).models) if (ids.includes(m.id) && m.state && !/^unloaded$/.test(m.state)) await fetch(`${LLAMA}/models/unload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m.id }), signal: AbortSignal.timeout(15000) }).catch(() => {});
      }
      return sendJson(res, 200, { ok: true, size: body.size });
    }
    if (p === '/api/setup/start-engine') {
      return await job(res, async (send) => {
        const r = body.restart ? await engine.restart(text => send({ type: 'status', text })) : await startLlama(text => send({ type: 'status', text }));
        if (!r.ok) throw new Error(r.error);
        send({ type: 'status', text: r.already ? 'The engine is already running.' : 'The engine is running.' });
      });
    }
    if (p === '/api/setup/model') {
      const id = String(body.id || '');
      if (!/^[\w.\-]+\/[\w.\-]+:[\w.\-]+$/.test(id)) return sendJson(res, 400, { error: 'not a valid model id' });
      // 2.71: Oakbloom downloads only its one model (or its uncensored version); 2.81: listening is no model of the engine.
      if (!setup.isModel(id)) return sendJson(res, 400, { error: `Oakbloom runs ${setup.MODEL.name}, in the size Setup picks for this computer, or ${setup.altsFor(hwKnown).map(a => a.name).join(' or ')} instead.` });
      const alt = setup.altOf(id), tier = alt || setup.tierOf(id), isUnc = id === (tier.uncensored && tier.uncensored.id);
      if (alt) { const h0 = await setup.hardware().catch(() => null); if (h0 && !h0.error && !alt.fits(h0)) return sendJson(res, 400, { error: `${alt.name} needs ${alt.needs}.` }); }
      if (isUnc && readSettings().uncensored !== true && !readSettings().uncensoredAccepted) return sendJson(res, 403, { error: 'Accept the warning for uncensored versions under Setup → Model first.' });
      return await job(res, async (send, signal) => {
        const hw = await setup.hardware();
        // 2.103: a model that needs a newer engine build (Muse Glimmer 1.5: b13489+) gets it first, from llama.app like any engine.
        const est = await engine.status().catch(() => ({}));
        if (alt && est.installed && !est.external && setup.buildNo(est.version) < setup.buildNo(alt.engine)) {
          send({ type: 'status', text: `${alt.name} needs a newer engine (build ${alt.engine}; this one is ${est.version || 'older'}). Updating the engine…` });
          const nvidia = !!((hw.gpus || []).concat(hw.gpu ? [hw.gpu] : []).some(g => g && g.vendor === 'nvidia'));
          engineInstalling = true;
          try { await engine.install(text => send({ type: 'status', text }), { nvidia: nvidia && engine.cudaInstalled(), build: alt.engine }); } finally { engineInstalling = false; }
          const r = await startLlama(text => send({ type: 'status', text }));
          if (!r.ok) throw new Error(r.error);
        }
        const sup = await engine.supports().catch(() => ({}));
        const global = setup.globalPresetFor(hw, sup);
        if (setup.ensureGlobal(global)) send({ type: 'status', text: `Saved safe settings for all models (${Object.entries(global).map(([k, v]) => `${k} = ${v}`).join(', ')}).` });
        const approx = (await setup.hfSize(id).catch(() => 0)) || (isUnc ? tier.uncensored : tier).approxBytes;
        const preset = { ...setup.presetFor(hw, id, approx, sup), ...(alt ? setup.presetOf(alt, hw) : {}) };
        // 2.225: another version of a model that has the larger context gets it too.
        if (sameModel(id).some(x => x !== id && haveModel(x) && setup.contextOf(x) === setup.LARGE_CTX) && setup.contextChoice(hw, id, approx)) preset['ctx-size'] = setup.LARGE_CTX;
        if (setup.HOST_KEYS.some(k => (setup.iniSections(setup.readIni())['*'] || {})[k] !== undefined)) delete preset['op-offload'];   // 2.158: the user's own choice for all models
        // Its tested settings stay as they are: the start-up passes (guessing layers, 2.85 context) leave it alone.
        if (alt) writeSettings({ mtpSet: [...new Set([...(readSettings().mtpSet || []), id])], tuneSet: [...new Set([...(readSettings().tuneSet || []), id])] });
        const ini = Object.keys(preset).length ? setup.ensurePreset(id, preset) : { written: false };
        if (ini.written) send({ type: 'status', text: `Saved extra settings for this model (${Object.entries(preset).map(([k, v]) => `${k} = ${v}`).join(', ')}).` });
        if (!(await llamaUp())) { const r = await startLlama(text => send({ type: 'status', text })); if (!r.ok) throw new Error(r.error); }
        const have = (await llamaModels()).models.find(m => m.id === id && !m.missing);
        if (have) send({ type: 'status', text: 'The model is already downloaded.' });
        else {
          send({ type: 'status', text: 'Downloading the model…' });
          let last = 0;
          installed.recordModel(id);                      // downloaded by Oakbloom (a model already there is never downloaded)
          await downloadModel(id, signal, pr => {
            if (Date.now() - last < 500) return; last = Date.now();
            send({ type: 'progress', done: pr.done, total: pr.total, text: 'Downloading the model…' });
          }, tier.sidecars, text => send({ type: 'status', text }));
          send({ type: 'status', text: 'Download complete.' });
        }
        if (pinsOn() && pins.pinned(id)) {   // 2.71: only the exact files that were checked by hand
          send({ type: 'status', text: 'Checking that these are the exact files Oakbloom checked (once, 1-3 minutes)…' });
          if (pinChecking) await pinChecking;
          let lastP = 0;
          const v = await pins.verify(id, (done, total) => {
            if (Date.now() - lastP < 500) return; lastP = Date.now();
            send({ type: 'progress', done, total, text: 'Checking the files…' });
          });
          uncHave.at = 0;
          if (!v.ok) throw new Error(`These are not the exact files Oakbloom checked (${v.bad.join(', ')}), so Oakbloom will not use them. Remove the uncensored version under Setup.`);
          send({ type: 'status', text: 'The files are the exact ones Oakbloom checked.' });
        }
        if (applyMtp(id, sup)) send({ type: 'status', text: `This model can guess its next words itself (its file has guessing layers): turned that on (spec-type = draft-mtp, spec-draft-n-max = ${setup.MTP_AHEAD}).` });
        if (applyTemplate(id)) send({ type: 'status', text: "Uses the original model's newer chat template (chat-template-file)." });
        const d = drafterOf(id);
        if (d && sup.draftMtp) {
          if (!drafters.have(d)) {
            send({ type: 'status', text: `Downloading ${d.what} (it makes the answers come faster)…` });
            let lastD = 0;
            // 2.127: the model works without it, only slower, so a failure here does not stop the setup.
            await drafters.get(d, signal, (done, total) => {
              if (Date.now() - lastD < 500) return; lastD = Date.now();
              send({ type: 'progress', done, total, text: `Downloading ${d.what}…` });
            }).catch(e => {
              if (signal.aborted) throw e;
              console.log(`[setup] ${id}: works without ${d.name}, but slower: ${e.message}`);
              send({ type: 'status', text: `The model works, but slower for now: ${e.message} Oakbloom tries again the next time it starts.` });
            });
          }
          if (applyDrafter(id, sup)) send({ type: 'status', text: `This model guesses its next words with that file (spec-type = draft-mtp, spec-draft-n-max = ${d.ahead}).` });
        }
        // The engine reads its settings file directly; ask it to read it again.
        await setup.reloadPresets(LLAMA);
        // Can it chat? A one-word test; the engine answers "not supported" for embedding and classifier models.
        send({ type: 'status', text: 'Checking that the model can chat…' });
        const probe = await fetch(`${LLAMA}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000),
          body: JSON.stringify({ model: id, messages: [{ role: 'user', content: 'Say hi.' }], max_tokens: 8 }) }).catch(e => ({ ok: false, status: 0, text: async () => e.message }));
        if (!probe.ok) {
          const t = await probe.text().catch(() => '');
          if (probe.status === 501 || /not_supported|without text generation|embedding/i.test(t)) {
            markNotChat(id);
            send({ type: 'status', text: 'This model cannot chat (it is an embedding or classifier model). It is installed, but Oakbloom keeps using your chat model. You can remove it.' });
            return;
          }
          console.log(`[setup] chat check for ${id} answered HTTP ${probe.status}: ${t.slice(0, 200)}`);
        }
        uncHave.at = 0;
        // 2.105: a download does not switch models by itself (Use does), except when there was no model to use.
        await llamaModels();
        if (!haveModel(readSettings().model)) writeSettings({ use: id });
        send({ type: 'model', id });
      });
    }
    if (p === '/api/setup/remove') {
      const id = String(body.id || '');
      const m = (await llamaModels()).models.find(x => x.id === id);
      if (!m) return sendJson(res, 404, { error: 'That model is not installed.' });
      return await job(res, async send => {
        await removeModel(m, send);
        await llamaModels();
        if (!haveModel(readSettings().model)) send({ type: 'status', text: 'Oakbloom needs this model to chat: download it again under Setup.' });
        send({ type: 'status', text: `Removed ${id}.` });
      });
    }
    // 2.71.1: every model from before Oakbloom ran one model, in one go (the "Old model files" line).
    if (p === '/api/setup/remove-old') {
      const old = (await llamaModels()).models.filter(m => isOldModel(m.id));
      if (!old.length) return sendJson(res, 404, { error: 'There are no old model files.' });
      return await job(res, async send => {
        const failed = [];
        for (const m of old) {
          try { await removeModel(m, send); send({ type: 'status', text: `Removed ${m.id}.` }); }
          catch (e) { failed.push(m.id); console.log(`[setup] could not remove ${m.id}: ${e.message}`); }
        }
        if (failed.length) throw new Error(`Could not remove ${failed.join(', ')}. Restart Oakbloom and try again.`);
      });
    }
    if (p === '/api/setup/selftest') {
      const model = String(body.model || '');
      if (!model) return sendJson(res, 400, { error: 'pick a model' });
      return await job(res, async (send, signal) => {
        if (!(await llamaUp())) { const r = await startLlama(text => send({ type: 'status', text })); if (!r.ok) throw new Error(r.error); }
        await setup.selfTest(LLAMA, model, signal, ev => send({ type: 'test', ...ev }));
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  } finally { setupBusy = false; }
}

// 2.71.1: a model Oakbloom no longer uses: not the one model, not its uncensored version, not the voice.
// 2.81: Gemma 4 E2B (the old listening model) is one of them now, so "Old model files · Remove" takes it away.
const isOldModel = id => !setup.isModel(id) && String(id).split(':')[0].toLowerCase() !== engine.VOICE_MODEL.split(':')[0].toLowerCase();
async function removeModel(m, send) {
  const id = m.id;
  // The engine only deletes plain downloaded models. A model with its own settings section counts as a
  // preset, so remove the section first; the engine lets go of it after a reload or restart.
  const hadSettings = setup.removePreset(id);
  if (hadSettings) send({ type: 'status', text: 'Removed its settings (backup: models.ini.bak).' });
  console.log(`[setup] removing ${id}: canRemove=${m.canRemove}, had settings=${hadSettings}, missing=${!!m.missing}`);
  if (hadSettings) await setup.reloadPresets(LLAMA);
  // 2.71.2: only its settings were left (no files): done, without asking the engine to delete (it answers "not found"
  // and the retry would restart the engine and unload the model in use).
  if (hadSettings && m.missing) { uncHave.at = 0; return; }
  // Try to delete straight away; restart the engine only if it really refuses.
  send({ type: 'status', text: `Deleting ${id}…` });
  let deleted = false, why = '';
  try { await setup.deleteModel(LLAMA, id); deleted = true; } catch (e) { why = e.message; }
  if (!deleted) {
    console.log(`[setup] direct delete refused (${why}); restarting the engine`);
    await restartEngine(send);
    const cur = (await llamaModels()).models.find(x => x.id === id);
    if (cur && !(hadSettings && m.missing)) await setup.deleteModel(LLAMA, id);   // only settings were left: gone with the section
  }
  // Its guess-ahead file goes with the last version that uses it.
  const a = setup.altOf(id), d = drafterOf(id);
  if (d && ![a.id, a.uncensored && a.uncensored.id].some(x => x && x !== id && modelBytes(x) > 0)) {
    try { drafters.remove(d); } catch (e) { console.log(`[setup] ${d.name}: ${e.message}`); }
  }
  uncHave.at = 0;
}

// ---------- routes ----------
async function api(req, res, url) {
  const p = url.pathname;
  const M = req.method;

  // 2.163: nothing comes or goes in the model folder while it is moved, and nothing is downloaded to a disk that is away.
  if (M === 'POST' && modelMove && MODEL_JOBS.test(p)) return sendJson(res, 409, { error: 'Oakbloom is moving its models to another folder. Try again when that is done.' });
  if (M === 'POST' && modelsAway() && /^\/api\/(setup\/model|(pictures|speech|music|voice|listen)\/install)$/.test(p)) return sendJson(res, 409, { error: awayText() });
  if (M === 'GET' && p === '/api/status') {
    const [sac, models] = await Promise.all([smartAppControl(), llamaModels()]);
    return sendJson(res, 200, {
      version: VERSION, node: process.version, platform: `${process.platform} ${os.release()}`,
      sqlite: store ? 'ok' : `failed: ${storeError}`, smartAppControl: sac, llama: { url: LLAMA, ...models },
      saved: store ? store.messageCount() : 0,
    });
  }
  // 2.37: connectors (MCP programs).
  if (p === '/api/connectors' && M === 'GET') {
    const st = connectors.status();
    return sendJson(res, 200, { partsDir: cadfiles.dir, connectors: (readSettings().connectors || []).map(c => ({ ...c, ...(st.find(x => x.id === c.id) || {}) })) });
  }
  if (p === '/api/connectors' && M === 'POST') {   // add or change one
    let b = {}; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    const name = String(b.name || '').trim(), command = String(b.command || '').trim();
    if (!name || !command) return sendJson(res, 400, { error: 'Give the connector a name and the program to start.' });
    const args = Array.isArray(b.args) ? b.args : require('./lib/mcp').splitArgs(b.args);
    // 2.101.1: a start folder that is not there would be skipped without a word, and the program would start somewhere else.
    if (typeof b.cwd === 'string' && b.cwd.trim()) { let ok = false; try { ok = fs.statSync(b.cwd.trim()).isDirectory(); } catch {} if (!ok) return sendJson(res, 400, { error: 'The "Start in" folder does not exist.' }); }
    const list = readSettings().connectors || [];
    const old = b.id ? list.find(c => c.id === b.id) : null;
    if (!old && list.length >= 20) return sendJson(res, 400, { error: 'At most 20 connectors can be added.' });
    if (list.some(c => c.id !== (old && old.id) && c.name.toLowerCase() === name.toLowerCase())) return sendJson(res, 400, { error: `There is already a connector called ${name}.` });
    const item = { ...(old || {}), name, command, args, cwd: typeof b.cwd === 'string' ? b.cwd.trim() : (old ? old.cwd : ''),
      env: b.env && typeof b.env === 'object' ? b.env : (old ? old.env : {}),
      notes: typeof b.notes === 'string' ? b.notes : (old ? old.notes : ''),
      enabled: typeof b.enabled === 'boolean' ? b.enabled : (old ? old.enabled : true), ask: b.ask || (old ? old.ask : 'changes') };
    const next = old ? list.map(c => (c.id === old.id ? item : c)) : [...list, item];
    const saved = writeSettings({ connectors: next }).connectors;
    connectors.sync();
    console.log(`[connector] ${old ? 'changed' : 'added'} ${name}: ${command} ${args.join(' ').slice(0, 200)}`);
    return sendJson(res, 200, { connector: old ? saved.find(c => c.id === old.id) : saved[saved.length - 1] });
  }
  // 2.40: the checked tool list.
  if (p === '/api/tools' && M === 'GET') {   // ?check=1: look up the newest versions first (Setup)
    if (new URL(req.url, 'http://x').searchParams.get('check')) await toolbox.check();
    // 2.41: what is left to do for a tool with an add-on (open Blender…) comes from its connector.
    const notes = Object.fromEntries((readSettings().connectors || []).filter(c => toolOf(c) && c.setupNote).map(c => [toolOf(c), c.setupNote]));
    return sendJson(res, 200, { smartAppControl: await smartAppControl(), tools: toolbox.list(addedTools(), { connect: true }).map(t => ({ ...t, setupNote: t.added ? notes[t.id] || '' : '',
      gone: t.offer === 'connect' && t.added && (readSettings().connectors || []).some(c => toolOf(c) === t.id && path.isAbsolute(c.command) && !fs.existsSync(c.command)) })) });
  }
  if (p === '/api/tools/install' && M === 'POST') {
    let b = {}; try { b = await readJson(req); } catch {}
    return await job(res, async (send, signal) => { const c = b.registry ? await addRegistryTool(String(b.registry), send, signal) : await addTool(String(b.id || ''), send, signal); send({ type: 'added', connector: c }); });
  }
  if (p === '/api/registry' && M === 'GET') {   // 2.42: Setup's "Find more in the MCP Registry"
    try {
      const list = await registry.search(new URL(req.url, 'http://x').searchParams.get('q'), regCatalog());
      const have = addedUnchecked();
      const added = addedTools();
      return sendJson(res, 200, { tools: list.map(t => ({ ...t, added: have.has(t.name) || !!(t.knownId && Object.prototype.hasOwnProperty.call(added, t.knownId)) })) });
    } catch (e) { return sendJson(res, 502, { error: e.message }); }
  }
  const tr = /^\/api\/tools\/([a-z0-9-]{1,30})$/.exec(p);
  if (tr && M === 'DELETE') {
    const t = toolbox.byId(tr[1]);
    // uv stays while a tool that needs it is added.
    const users = toolbox.list(addedTools()).filter(x => x.added && !x.helper && (toolbox.byId(x.id).needs || []).includes(tr[1])).map(x => x.name);
    if (users.length) return sendJson(res, 409, { error: `${t ? t.name : tr[1]} stays while ${users.join(' and ')} ${users.length > 1 ? 'are' : 'is'} added: ${users.length > 1 ? 'they run' : 'it runs'} with it.` });
    const gone = (readSettings().connectors || []).filter(c => toolOf(c) === (t && t.addon ? 'cadquery' : tr[1])).map(c => c.id);   // an add-on's files are used by the CAD program
    writeSettings({ connectors: (readSettings().connectors || []).filter(c => toolOf(c) !== tr[1]) });
    await connectors.stopHard(gone);   // its program (and anything it opened) ends first, so its files can go
    connectors.sync();
    if (t && t.addon) writeSettings({ scanToCad: 'no' });
    const left = t ? await toolbox.undo(t.id) : '';   // its add-on inside Blender/FreeCAD goes too, where it can
    try { if (t) toolbox.remove(t.id); } catch (e) { return sendJson(res, 200, { ok: true, warning: `${t.name} was removed. ${e.message}${left ? ' ' + left : ''}` }); }
    return sendJson(res, 200, { ok: true, ...(left ? { warning: `${t.name} was ${t.offer === 'connect' ? 'disconnected' : 'removed'}. ${left}` } : {}) });
  }
  if (p === '/api/connectors/pick-program' && M === 'POST') {
    try { return sendJson(res, 200, { path: await require('./lib/mcp').pickProgram() }); } catch (e) { return sendJson(res, 500, { error: e.message }); }
  }
  if (p === '/api/connectors/test' && M === 'POST') {
    let b = {}; try { b = await readJson(req); } catch {}
    const c = (readSettings().connectors || []).find(x => x.id === b.id);
    if (!c) return sendJson(res, 404, { error: 'That connector is not there any more.' });
    return sendJson(res, 200, await connectors.test(c));
  }
  const cd = /^\/api\/connectors\/([a-z0-9]{1,24})$/i.exec(p);
  if (cd && M === 'DELETE') {
    writeSettings({ connectors: (readSettings().connectors || []).filter(c => c.id !== cd[1]) });
    connectors.sync();
    return sendJson(res, 200, { ok: true });
  }
  // 2.162: where the Oakbloom folder is, and moving it.
  if (p === '/api/home' && M === 'GET') return sendJson(res, 200, homeStatus());
  if (p === '/api/home/open' && M === 'POST') { fs.mkdirSync(HOME.home, { recursive: true }); return sendJson(res, 200, { opened: await platform.openPath(HOME.home) }); }
  if ((p === '/api/home/pick' || p === '/api/home/standard') && M === 'POST') {
    const no = () => (process.env.OAK_PARTS ? 'The folder is set from outside (OAK_PARTS).' : running.size ? 'A chat is still answering. Try again when it is done.' : setupBusy || activeJobs > 0 || engineInstalling ? 'Setup is still doing something. Try again when it is done.' : null);
    let why = no(); if (why) return sendJson(res, 409, { error: why });
    let to;
    if (p === '/api/home/standard') to = homes.standard({ documents: documentsNow });
    else {
      let picked; try { picked = await folders.pickFolder('Pick where Oakbloom saves your files', true); } catch (e) { return sendJson(res, 500, { error: e.message }); }
      if (!picked) return sendJson(res, 200, { cancelled: true });
      to = homes.targetOf(picked);
      const bad = folders.refuseReason(to); if (bad) return sendJson(res, 400, { error: `Not there: ${bad}.` });
    }
    why = no(); if (why) return sendJson(res, 409, { error: why });      // the picker may have been open for a while
    moveHome(to, p === '/api/home/pick');
    return sendJson(res, 200, homeStatus());
  }
  // 2.163: where the models are, and moving them.
  if (p === '/api/model-folder' && M === 'GET') return sendJson(res, 200, await modelFolder());
  if (p === '/api/model-folder/open' && M === 'POST') return sendJson(res, 200, { opened: !modelsAway() && await platform.openPath(modelBase || modelPlaces().chat) });
  if (p === '/api/model-folder/stop' && M === 'POST') { if (modelMove && modelMove.phase !== 'switch') modelMove.ctl.abort(); return sendJson(res, 200, await modelFolder()); }
  if ((p === '/api/model-folder/pick' || p === '/api/model-folder/standard') && M === 'POST') {
    const no = () => (modelMove ? 'The models are being moved already.' : setupBusy || activeJobs > 0 || engineInstalling ? 'Setup or a download is still running. Try again when it is done.' : null);
    let why = no(); if (why) return sendJson(res, 409, { error: why });
    let to = '';
    if (p === '/api/model-folder/pick') {
      let picked; try { picked = await folders.pickFolder('Pick the disk or folder for the models', true); } catch (e) { return sendJson(res, 500, { error: e.message }); }
      if (!picked) return sendJson(res, 200, { cancelled: true });
      to = modelhome.targetOf(picked);
      if (modelBase && path.resolve(to) === path.resolve(modelBase)) return sendJson(res, 400, { error: 'The models are there already.' });
      const bad = folders.refuseReason(to);
      why = bad ? `Not there: ${bad}.` : homes.inOneDrive(to) ? 'Not in OneDrive: the models would be uploaded and fill it.' : modelhome.refuse(to, { keepOut: [
        [HOME.home, 'Not inside your Oakbloom folder: the models are very large, and a backup of your files would take them too. Pick another folder.'],
        [modelBase, 'That folder is inside the one used now. Pick another one.'], [modelhome.HUB, 'That folder belongs to Hugging Face. Pick another one.'], [ROOT, 'That folder belongs to Oakbloom itself. Pick another one.'], [DATA, 'That folder belongs to Oakbloom itself. Pick another one.']] });
      if (why) return sendJson(res, 400, { error: why });
    } else if (!modelBase) return sendJson(res, 400, { error: 'The models are in the standard folder already.' });
    why = no(); if (why) return sendJson(res, 409, { error: why });      // the picker may have been open for a while
    moveModels(to);
    return sendJson(res, 200, await modelFolder());
  }
  // 2.25: the user's own folders the model may read.
  if (p === '/api/folders' && M === 'GET') return sendJson(res, 200, { folders: (readSettings().folders || []).map(f => ({ ...f, exists: fs.existsSync(f.path) })) });
  if ((p === '/api/folders/pick' || p === '/api/folders/add') && M === 'POST') {
    let want;
    if (p === '/api/folders/add') { let b = {}; try { b = await readJson(req); } catch {} want = String(b.path || '').trim(); }
    else { try { want = await folders.pickFolder(); } catch (e) { return sendJson(res, 500, { error: e.message }); } }
    if (!want) return sendJson(res, 200, { cancelled: true });
    let st; try { st = fs.statSync(want); } catch { return sendJson(res, 400, { error: 'That folder does not exist.' }); }
    if (!st.isDirectory()) return sendJson(res, 400, { error: 'That is a file, not a folder.' });
    const why = folders.refuseReason(want);
    if (why) return sendJson(res, 400, { error: `Not added: ${why}.` });
    const list = readSettings().folders || [];
    if (list.some(f => platform.pathKey(path.resolve(f.path)) === platform.pathKey(path.resolve(want)))) return sendJson(res, 400, { error: 'That folder is already connected.' });
    if (list.length >= 20) return sendJson(res, 400, { error: 'At most 20 folders can be connected.' });
    const item = { name: folders.nameFor(want, list.map(f => f.name)), path: path.resolve(want), added: new Date().toISOString() };
    writeSettings({ folders: [...list, item] });
    console.log(`[folders] connected ${item.path} as ${item.name}`);
    return sendJson(res, 200, { added: item });
  }
  const fd = /^\/api\/folders\/(.+)$/.exec(p);
  if (fd && M === 'DELETE') {
    const name = decodeURIComponent(fd[1]);
    writeSettings({ folders: (readSettings().folders || []).filter(f => f.name !== name) });
    return sendJson(res, 200, { removed: name });
  }
  // 2.24: updating from a downloaded oakbloom-<version>.zip (Setup → About & updates → Version).
  if (p === '/api/update' && M === 'GET') return sendJson(res, 200, { ...updater.status(), github: ghUpdate.status() });
  // 2.27: updates from the public GitHub repo (see lib/ghupdate.js).
  if (p === '/api/update/github/auto' && M === 'POST') {
    let b; try { b = await readJson(req, 1_000); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    return sendJson(res, 200, ghUpdate.setAuto(!!b.on));
  }
  if (p === '/api/update/github/check' && M === 'POST') return sendJson(res, 200, await ghUpdate.check(true));
  if (p === '/api/update/github/download' && M === 'POST') {
    try { return sendJson(res, 200, await ghUpdate.download()); } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (p === '/api/update/stage' && M === 'POST') {
    let b; try { b = await readJson(req, 42_000_000); } catch { return sendJson(res, 400, { error: 'The file is too large to be an Oakbloom update.' }); }
    try { return sendJson(res, 200, updater.stage(Buffer.from(String(b.data || ''), 'base64'), b.name)); }
    catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (p === '/api/update/discard' && M === 'POST') { updater.discard(); return sendJson(res, 200, updater.status()); }
  if (p === '/api/update/apply' && M === 'POST') {
    try { return sendJson(res, 200, await updater.apply()); } catch (e) { return sendJson(res, 409, { error: e.message }); }
  }
  if (M === 'GET' && p === '/api/models') {
    const list = await llamaModels();
    // Loaded models whose thinking levels are not known yet: ask the engine (never loads anything).
    const ask = list.models.filter(m => m.state === 'loaded' && !thinking.info(m.id).known);
    if (ask.length) await Promise.all(ask.map(m => thinking.learn(llama, m.id).catch(() => false)));
    // 2.30.1: say when the engine is still starting (right after Oakbloom starts), so the window does not show
    // "Engine is off" while it comes up; and why the last start failed, if it did.
    // 2.103: the short name and first name the window shows for a chosen model other than Qwen 4 (null: Qwen 4).
    const altNow = setup.altOf(readSettings().model);
    return sendJson(res, 200, { ...list, model: readSettings().model, modelsAway: modelsAway() ? modelBase : undefined, label: altNow ? { name: readSettings().model === altNow.id ? altNow.name : `Uncensored ${altNow.short}`, ask: altNow.short } : null, thinking: thinking.all(), installing: engineInstalling,
      starting: !list.ok && !!engine.state.starting, startError: list.ok ? null : lastStartError, notInstalled: !list.ok && engineMissing });
  }
  if (M === 'POST' && p === '/api/llama/start') return sendJson(res, 200, await startLlama(() => {}));
  if (p === '/api/setup' || p.startsWith('/api/setup/')) return setupRoute(req, res, p, M);
  if (M === 'GET' && p === '/api/workspace') return sendJson(res, 200, await workspaceStatus(url.searchParams.get('fresh') === '1'));
  if (M === 'POST' && p === '/api/workspace/open') {
    const kind = url.searchParams.get('kind') || (await workspaceStatus()).kind;
    const file = url.searchParams.get('file');
    // 2.162: the file selected in its folder (any type: nothing is opened). One that is gone: the workspace folder, as before.
    // 2.178: a file made on the computer itself ("This computer"), by its whole path; only those Oakbloom made there.
    const pc = file && computer.mine(file);
    if (pc) {
      if (!fs.existsSync(pc)) return sendJson(res, 404, { opened: false, error: 'That file is not there any more.' });
      if (url.searchParams.get('show') === '1') return sendJson(res, 200, { opened: await platform.showInFolder(pc) });
      if (!VIEWABLE.test(pc)) return sendJson(res, 400, { error: 'Only pages, pictures, documents, sound and video can be opened from here.' });
      return sendJson(res, 200, { opened: await platform.openPath(pc) });
    }
    if (file && url.searchParams.get('show') === '1') {
      let full = null; try { full = kind === 'full' ? workspace.windowsPathOf(file) : lightws.wsPath(file); } catch { /* not in the workspace */ }
      if (full && fs.existsSync(full)) return sendJson(res, 200, { opened: await platform.showInFolder(full) });
    } else if (file) {
      // Open one file with its usual Windows program (a web page in the browser, a picture in Photos). Only
      // file types that show something: never programs or scripts, which Windows would run.
      if (!VIEWABLE.test(file)) return sendJson(res, 400, { error: 'Only pages, pictures, documents, sound and video can be opened from here.' });
      let full;
      try { full = kind === 'full' ? workspace.windowsPathOf(file) : lightws.wsPath(file); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      if ((kind !== 'full' || platform.LINUX) && !fs.existsSync(full)) return sendJson(res, 404, { error: 'That file is not in the workspace any more.' });
      return sendJson(res, 200, { opened: await platform.openPath(full) });
    }
    return sendJson(res, 200, { opened: kind === 'full' ? await workspace.openFolder() : await lightws.openFolder() });
  }
  // 2.59.2: a part file (STEP, STL, the .sc design ...) shown in Explorer, selected; the Parts folder when it is gone.
  if (M === 'POST' && p === '/api/parts/open') {
    const name = path.basename(String(url.searchParams.get('file') || ''));
    const full = name && path.join(PARTS_DIR, name);
    const there = !!(full && /\.(step|stp|stl|sc|py|3mf|obj|iges|igs)$/i.test(name) && fs.existsSync(full));
    if (!there && !fs.existsSync(PARTS_DIR)) return sendJson(res, 404, { opened: false, error: 'The Parts folder is not there yet.' });
    return sendJson(res, 200, { opened: await (there ? platform.showInFolder(full) : platform.openPath(PARTS_DIR)) });
  }
  // 2.143: a part to turn in the side panel: ?file= and the chat it is in; the scan it was built from comes with it.
  if (M === 'GET' && p === '/api/parts/view') {
    const chat = String(url.searchParams.get('chat') || ''), scan = url.searchParams.get('scan');
    let what;
    try { inFolder(chat && store.getChat(chat) ? folderOf(chat) : null, () => { what = partview.pick(chat ? store.messages(chat) : [], url.searchParams.get('file'), partFile); if (scan) what.scan = partFile(scan); }); }
    catch (e) { return sendJson(res, 404, { error: e.message }); }
    const abort = new AbortController(); res.on('close', () => abort.abort());
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return await partview.send(res, what, { python: connectors.cadPython(), signal: abort.signal });
  }
  // ---------- pictures (2.34) ----------
  if (M === 'GET' && p === '/api/pictures') return sendJson(res, 200, { ...pictures.status(), smartAppControl: await smartAppControl() });
  if (M === 'POST' && p.startsWith('/api/pictures/')) {
    let body = {}; try { body = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    const id = String(body.id || '');
    if (p === '/api/pictures/install') return await job(res, async (send, signal) => {
      await pictures.install(id, send, signal);
      if (!pictures.status().tuned && !(pictures.status().models.find(m => m.id === id) || {}).video) await withTurn(send, signal, () => pictures.tune(send, signal));
    });
    if (p === '/api/pictures/tune') return await job(res, (send, signal) => withTurn(send, signal, () => pictures.tune(send, signal)));
    if (p === '/api/pictures/use') {
      try { pictures.use(id); } catch (e) { return sendJson(res, 409, { error: e.message }); }
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/pictures/remove') {
      try { pictures.remove(id); } catch (e) { return sendJson(res, 409, { error: e.message }); }
      return sendJson(res, 200, { ok: true });
    }
  }
  // ---------- the natural voice (2.16) ----------
  if (M === 'GET' && p === '/api/look') return sendJson(res, 200, { accent: await platform.accentColor() });   // 2.108: Windows' accent colour
  if (M === 'POST' && p === '/api/alive') { res.writeHead(204); return res.end(); }
  // 2.39: an open window keeps this stream open. A window whose page the browser froze (screen off, minimized,
  // efficiency mode) stops its 30-second "still here" timer but keeps the connection, so the Core no longer quits under it.
  // 2.44: hidden tool pages (ScanRuler): which are open, a live picture stream, and the user's mouse and keys.
  if (M === 'GET' && p === '/api/live') return sendJson(res, 200, { pages: livepages.list() });
  // 2.69: the address other programs use (Setup → Tools & programs).
  if (M === 'GET' && p === '/api/share') { const st = readSettings(); return sendJson(res, 200, { on: !!st.shareModel, url: `http://127.0.0.1:${PORT}/v1`, key: st.shareModel ? st.shareKey : '', model: st.model || '', context: await roomOf(st.model), busy: shareBusy }); }
  {
    const lm = /^\/api\/live\/([a-z0-9]+)\/(stream|input)$/i.exec(p);
    if (lm) {
      const page = livepages.get(lm[1]);
      if (!page) return sendJson(res, 404, { error: 'That page is not open.' });
      if (lm[2] === 'input' && M === 'POST') { const ev = await readJson(req, 4000).catch(() => ({})); await page.input(ev || {}).catch(() => {}); res.writeHead(204); return res.end(); }
      if (lm[2] === 'stream' && M === 'GET') {
        openStream(res);
        res.write(': open\n\n');
        let busy = false, pending = null;
        const push = f => { if (res.writableEnded) return; if (busy) { pending = f; return; } busy = true; res.write(`data: ${JSON.stringify(f)}\n\n`, () => { busy = false; if (pending) { const n = pending; pending = null; push(n); } }); };
        const stop = page.watch(push);
        const ping = setInterval(() => { if (!res.writableEnded) res.write(': still\n\n'); }, 20000);
        const offPages = livepages.onChange(l => { if (!l.some(x => x.id === lm[1])) res.end(); });
        res.on('close', () => { stop(); clearInterval(ping); offPages(); });
        return;
      }
    }
  }
  // 2.110: the browser pane. Oakbloom's own window keeps this stream open; requests for the pane go out on it and come
  // back as posts (its answers, and what it shows now).
  if (M === 'GET' && p === '/api/browser/stream') {
    openStream(res);
    res.write(': open\n\n');
    browser.attach(res);
    const ping = setInterval(() => { if (!res.writableEnded) res.write(': still\n\n'); }, 25000);
    res.on('close', () => clearInterval(ping));
    return;
  }
  if (M === 'POST' && p === '/api/browser') {
    let b = {}; try { b = await readJson(req, 12_000_000); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    browser.fromPage(b); res.writeHead(204); return res.end();
  }
  if (M === 'GET' && p === '/api/presence') {
    openStream(res);
    res.write(': open\n\n');
    res.oakChat = String(new URL(req.url, 'http://x').searchParams.get('chat') || '').slice(0, 80);   // 2.101: the chat this window shows
    presence.add(res);
    const ping = setInterval(() => { if (!res.writableEnded) res.write(': still\n\n'); }, 25000);
    res.on('close', () => { clearInterval(ping); presence.delete(res); lastSeen = lastWindow = Date.now(); });
    return;
  }
  if (M === 'GET' && p === '/api/voice') {
    const r = await llamaModels();
    return sendJson(res, 200, { installed: await hasNaturalVoice(r), running: await engine.voiceUp(), voice: readSettings().voice, engine: r.ok, speech: speech.status() });
  }
  if (M === 'POST' && p === '/api/voice/install') {
    return await job(res, async (send, signal) => {
      if (!(await llamaUp())) { const r = await startLlama(text => send({ type: 'status', text })); if (!r.ok) throw new Error(r.error); }
      if ((await llamaModels()).voiceInstalled) send({ type: 'status', text: 'The natural voice is already downloaded.' });
      else {
        send({ type: 'status', text: 'Downloading the natural voice…' });
        let last = 0;
        installed.recordModel(engine.VOICE_MODEL);
        await downloadModel(engine.VOICE_MODEL, signal, pr => {
          if (Date.now() - last < 500) return; last = Date.now();
          send({ type: 'progress', done: pr.done, total: pr.total, text: 'Downloading the natural voice…' });
        }, undefined, text => send({ type: 'status', text }));
      }
      send({ type: 'status', text: 'Starting the voice for a short test…' });
      const v = await engine.startVoice();
      if (!v.ok) throw new Error(v.error);
      voiceUsed();
      send({ type: 'status', text: 'The natural voice is ready. The speaker button under an answer now uses it.' });
    });
  }
  if (M === 'POST' && p === '/api/voice/remove') {
    await engine.stopVoice();
    try { await setup.deleteModel(LLAMA, engine.VOICE_MODEL); } catch (e) { return sendJson(res, 500, { error: e.message }); }
    return sendJson(res, 200, { ok: true });
  }
  if (M === 'POST' && p === '/api/talk/ready') {
    let b = {}; try { b = await readJson(req); } catch { /* none */ }
    listen.start().catch(() => {});                                       // the listener too: 3 s of the first question
    warmUp(String(b.model || ''), b.webSearch, String(b.chat || '')).catch(e => console.log(`[talk] not ready early: ${e.message}`));
    return sendJson(res, 200, { ok: true });
  }
  if (M === 'POST' && p === '/api/voice/warm') {
    // Start the voice engine ahead of time (Setup → Voice, talk mode), so the first speech comes sooner.
    if (!(await llamaModels()).voiceInstalled) return sendJson(res, 200, { ok: false });
    const v = await engine.startVoice(); if (v.ok) voiceUsed();
    return sendJson(res, 200, { ok: v.ok });
  }
  // ---------- Chatterbox: speech files, voice-over, your own voice (2.120) ----------
  if (M === 'GET' && p === '/api/speech') return sendJson(res, 200, { ...speech.status(), smartAppControl: await smartAppControl() });
  if (M === 'POST' && p.startsWith('/api/speech/')) {
    if (p === '/api/speech/install') return await job(res, (send, signal) => speech.install(send, signal));
    let b = {}; try { b = await readJson(req, 4_000_000); } catch { return sendJson(res, 400, { error: 'The recording is too large.' }); }
    try {
      if (p === '/api/speech/remove') speech.remove();
      else if (p === '/api/speech/use') speech.use(String(b.id || ''));
      else if (p === '/api/speech/aloud') speech.setAloud(b.on === true);
      else if (p === '/api/speech/voice') return sendJson(res, 201, speech.addVoice(b.name, Buffer.from(String(b.wav || ''), 'base64'), b.allowed));
      else if (p === '/api/speech/voice/remove') speech.removeVoice(String(b.id || ''));
      else return sendJson(res, 404, { error: 'not found' });
    } catch (e) { return sendJson(res, 409, { error: e.message }); }
    return sendJson(res, 200, speech.status());
  }
  // ---------- music ----------
  if (M === 'GET' && p === '/api/music') return sendJson(res, 200, { ...music.status(), smartAppControl: await smartAppControl() });
  if (M === 'POST' && /^\/api\/music\/(install|use|remove)$/.test(p)) {
    let id; try { id = String((await readJson(req)).id || ''); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    if (p === '/api/music/install') return await job(res, (send, signal) => music.install(id, send, signal));
    try { if (p === '/api/music/use') music.use(id); else music.remove(id); } catch (e) { return sendJson(res, 409, { error: e.message }); }
    return sendJson(res, 200, { ok: true });
  }
  if (M === 'POST' && p === '/api/speak') {
    platform.fullSpeed();
    // One piece of an answer (a sentence or a few) turned into speech; the window plays the pieces in order.
    let b = {}; try { b = await readJson(req, 100_000); } catch { return sendJson(res, 400, { error: 'Too much text.' }); }
    const text = String(b.text || '').trim().slice(0, 600);
    if (!text) return sendJson(res, 400, { error: 'Nothing to read.' });
    if (b.with) {                                          // 2.120: a voice of the user's own (Chatterbox)
      const abort = new AbortController(); res.on('close', () => { if (!res.writableFinished) abort.abort(); });
      activeJobs++;
      try {
        // It may need the graphics card, so it waits for an answer that is being written.
        const r = await withTurn(() => {}, abort.signal, () => speech.speak({ text, lang: b.lang, voice: String(b.with) }, abort.signal));
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': r.wav.length, 'Cache-Control': 'no-store', 'X-Speech-Took': r.took.toFixed(1) });
        return res.end(r.wav);
      } catch (e) { if (!abort.signal.aborted) return sendJson(res, 502, { error: e.message }); return res.end(); }
      finally { activeJobs--; }
    }
    try {
      const wav = await naturalVoice({ text, lang: b.lang });
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
      return res.end(wav);
    } catch (e) { return sendJson(res, e.status || 502, { error: e.message }); }
  }

  if (M === 'POST' && p === '/api/transcribe') {
    platform.fullSpeed();
    // Dictation and talk mode: a short recording (16 kHz mono WAV, at most 30 s per piece) written down on the
    // processor by whisper.cpp (2.81, lib/listen.js): the language is picked by Whisper tiny, Swedish goes to
    // KB-Whisper small, other languages to Whisper small, and Silero leaves out silence. The text goes into the
    // message box; nothing reaches the chat model until the user sends it, so listening costs it no tokens.
    let b = {}; try { b = await readJson(req, 4_000_000); } catch { return sendJson(res, 400, { error: 'The recording is too large.' }); }
    const wav = String(b.wav || '');
    if (!wav || wav.length > 3_000_000) return sendJson(res, 400, { error: 'The recording is empty or too long (max 30 seconds per piece).' });
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });   // (the request itself is closed as soon as it has been read)
    try {
      const t0 = Date.now();
      const r = await listen.transcribe(wav, abort.signal, b.file === true);
      // The latest recording and what was heard, kept (overwritten each time) in the logs folder, so a bad
      // microphone or a mishearing can be checked afterwards. Only on this computer.
      if (b.file !== true) try {                 // 2.113: not for an attached recording: a whole meeting does not belong in the log
        fs.writeFileSync(path.join(ROOT, 'logs', 'last-recording.wav'), Buffer.from(wav, 'base64'));
        console.log(`[listen] ${r.lang || '?'} in ${r.seconds} s heard: ${r.text.slice(0, 200)}`);
      } catch {}
      return sendJson(res, 200, { text: r.text, lang: r.lang, where: 'cpu', seconds: +((Date.now() - t0) / 1000).toFixed(1) });
    } catch (e) {
      if (abort.signal.aborted) return;
      return sendJson(res, /listening files/.test(e.message) ? 400 : 500, { error: String(e.message || e).slice(0, 300) });
    }
  }
  if (M === 'GET' && p === '/api/listen') return sendJson(res, 200, listen.status());
  if (M === 'POST' && p === '/api/listen/install') {
    return await job(res, async (send, signal) => {
      await listen.install(send, signal);
      send({ type: 'status', text: 'Starting the listener for a short check…' });
      const s = await listen.start();
      if (!s.ok) throw new Error(s.error);
      send({ type: 'status', text: 'Listening is ready. The microphone and talk mode now use it.' });
    });
  }
  if (M === 'POST' && p === '/api/listen/remove') {
    try { await listen.remove(); } catch (e) { return sendJson(res, 500, { error: e.message }); }
    return sendJson(res, 200, { ok: true });
  }
  if (M === 'POST' && p === '/api/extract') {
    // A PDF, Word, Excel or PowerPoint file as text, to attach to a message (see lib/docs.js).
    let body = {}; try { body = await readJson(req, 56_000_000); } catch { return sendJson(res, 400, { error: 'The file is too large (max 40 MB).' }); }
    try {
      const r = await docs.extract(String(body.name || 'file'), Buffer.from(String(body.data || ''), 'base64'), { pictures: true });
      try { attached.keep(String(body.name || 'file').slice(0, 200), r.text, Buffer.from(String(body.data || ''), 'base64')); } catch (e) { console.log(`[attached] ${e.message}`); }
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  // 2.113: a picture of an attached presentation; the window makes the big ones smaller and sends them back.
  const sp = /^\/api\/slidepics\/([0-9a-f]{12})\/(\d{1,3})$/.exec(p);
  if (sp && (M === 'GET' || M === 'PUT')) {
    try {
      if (M === 'PUT') { docs.putPicture(sp[1], sp[2], await readRaw(req, 8 * 1024 * 1024)); return sendJson(res, 200, { ok: true }); }
      const buf = docs.picture(sp[1], sp[2]).buf;
      res.writeHead(200, { 'Content-Type': require('./lib/images').sniff(buf) || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
      return res.end(buf);
    } catch (e) { return sendJson(res, 404, { error: e.message }); }
  }
  if (M === 'POST' && p === '/api/cadfile') {
    // 2.37: a 3D or CAD file: saved in the Parts folder; the message gets a description with its path.
    // 2.81: the file's own bytes with its name in the address (?name=), up to 250 MB: real scans are often over 40 MB
    // (test round 280: a 74 MB and a 111 MB scan were refused). The base64 JSON form is still taken.
    const rawName = url.searchParams.get('name');
    let body = {};
    if (rawName !== null) {
      try { body = { name: rawName, raw: await readRaw(req, require('./lib/cadfiles').MAX_BYTES) }; } catch { return sendJson(res, 400, { error: `The file is too large (max ${Math.round(require('./lib/cadfiles').MAX_BYTES / 1048576)} MB).` }); }
    } else { try { body = await readJson(req, 56_000_000); } catch { return sendJson(res, 400, { error: 'The file is too large (max 40 MB).' }); } }
    try {
      const r = cadfiles.save(String(body.name || 'part'), body.raw || Buffer.from(String(body.data || ''), 'base64'));
      console.log(`[parts] saved ${r.name}`);
      // 2.214: a scan and no Scan to CAD: the window offers it beside the attached file (not again after "Not now").
      const scan = /\.(stl|obj)$/i.test(r.name) && !addons.dirOf('scan-to-cad'), coming = scan ? getScanAddon() : null;
      const offer = scan && !coming && !readSettings().scanOffered ? (scanCard(r.name) || {}).suggest : undefined;
      return sendJson(res, 200, { text: r.text, name: r.name, path: r.path, offer });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }
  if (p === '/api/library' || p.startsWith('/api/pages/')) return pagesRoute(req, res, p, M, url);
  if (M === 'POST' && p === '/api/preview') {
    // body: { file } (a page or picture in the workspace) or { html | svg } (a block from an answer)
    let body = {}; try { body = await readJson(req, 4_000_000); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    if (typeof body.html === 'string' || typeof body.svg === 'string') {
      const isSvg = typeof body.svg === 'string';
      const text = isSvg ? body.svg : body.html;
      if (text.length > 2_000_000) return sendJson(res, 400, { error: 'too large' });
      const name = isSvg ? 'drawing.svg' : 'page.html';
      const page = isSvg || !store.getChat(String(body.chat || '')) ? null : pagesLib.answerPage(String(body.chat), text);
      return sendJson(res, 200, { id: newPreview({ html: text, name, page }), name, page });
    }
    const file = String(body.file || '').replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!/\.(html?|svg|png|jpe?g|gif|webp|bmp)$/i.test(file)) return sendJson(res, 400, { error: 'Only pages and pictures can be shown.' });
    const kind = body.kind || (await workspaceStatus()).kind;
    try {
      const full = kind === 'full' ? workspace.windowsPathOf(file) : lightws.wsPath(file);
      if (!fs.existsSync(full)) return sendJson(res, 404, { error: 'That file is not in the workspace any more.' });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
    // version: an earlier one, only looked at: what it saves is not kept.
    const page = pagesLib.PAGE.test(file) ? pageOf(kind, file) : null, version = page && body.version ? store.pages.files(page, Number(body.version)) : null;
    if (body.version && !version) return sendJson(res, 404, { error: 'That version is not there any more.' });
    return sendJson(res, 200, { id: newPreview({ kind, file, page, version }), name: path.posix.basename(file), page: version ? null : page, versions: page ? store.pages.versions(page).length : 0 });
  }
  if (M === 'POST' && p === '/api/workspace/setup-light') {
    return job(res, async send => {
      await setupLight(text => send({ type: 'status', text }));
      send({ type: 'status', text: 'The workspace is ready.' });
    });
  }
  if (M === 'POST' && p === '/api/workspace/create') {
    if (setupBusy) return sendJson(res, 409, { error: 'Setup is already doing something.' });
    setupBusy = true;
    try {
      return await job(res, async send => {
        let st;
        const hadDistro = ((await workspace.status().catch(() => ({}))) || {}).distro;
        try { st = await workspace.create(workspace.defaultLocation(), text => send({ type: 'status', text })); installed.record('distro', !!hadDistro); }
        catch (e) {
          // Windows' "The requested operation succeeded. Changes will not take effect until the system is
          // rebooted" (error 3010, in the language of Windows): WSL is installed but needs a restart first.
          if ((await workspace.virtualization()) === false) {
            wsCache = { at: 0, st: null };
            throw new Error('Virtualization is switched off in this computer\'s BIOS/UEFI settings, so WSL cannot run. Turn on "Virtualization Technology" (Intel VT-x or AMD SVM) there, then click "Create workspace" again.');
          }
          if (/3010|0x80070bc2|reboot|restart|startats om|neu gestartet|redémarr|riavvi|reinicie/i.test(String(e.message))) {
            fs.writeFileSync(WSL_PENDING, JSON.stringify({ at: Date.now() }));
            wsCache = { at: 0, st: null };
            throw new Error('Windows must restart to finish installing WSL (sometimes this takes two restarts). Restart the computer, then open Setup again and click "Create workspace".');
          }
          throw e;
        }
        try { fs.rmSync(WSL_PENDING, { force: true }); } catch {}
        wsCache = { at: Date.now(), st };
        send({ type: 'status', text: 'The workspace is ready and sealed.' });
      });
    } finally { setupBusy = false; }
  }
  if (M === 'POST' && p === '/api/workspace/install-wsl') {
    // WSL itself needs administrator rights once; Windows shows its own permission prompt. Waits for the
    // installer, then says what happens next (usually: restart Windows).
    if (process.platform !== 'win32') return sendJson(res, 400, { error: 'needs Windows' });
    return job(res, async send => {
      send({ type: 'status', text: 'Windows asks for administrator permission, then installs WSL in its own window…' });
      const hadWsl = await workspace.wslInstalled().catch(() => false);
      const r = await workspace.installWsl();
      if (await workspace.wslInstalled().catch(() => false)) installed.record('wsl', !!hadWsl); else installed.record('wsl', !!hadWsl, 'installed; needs a restart');
      console.log(`[workspace] WSL installer finished with code ${r.code}: ${r.text}`);
      if (await workspace.wslInstalled()) {
        try { fs.rmSync(WSL_PENDING, { force: true }); } catch {}
        wsCache = { at: 0, st: null };
        send({ type: 'status', text: 'WSL is installed. Next: click "Create workspace".' });
      } else {
        fs.writeFileSync(WSL_PENDING, JSON.stringify({ at: Date.now() }));
        wsCache = { at: 0, st: null };
        send({ type: 'status', text: 'WSL is installed. Restart Windows to finish, then open Setup again and click "Create workspace".' });
      }
    });
  }
  if (p === '/api/memory' || p.startsWith('/api/memory/')) {
    // The saved facts, for the Memory card in Setup: list, change, delete one, or delete all.
    const id = p.slice('/api/memory/'.length);
    if (M === 'GET' && p === '/api/memory') return sendJson(res, 200, { on: readSettings().memory !== false, items: memory.list() });
    // Import from a backup (Export in Setup → Memory): facts already there are skipped, nothing is replaced.
    if (M === 'POST' && p === '/api/memory/import') {
      let b = {}; try { b = await readJson(req, 2_000_000); } catch { return sendJson(res, 400, { error: 'That is not an Oakbloom memory file.' }); }
      const items = Array.isArray(b.items) ? b.items : Array.isArray(b) ? b : null;
      if (!items) return sendJson(res, 400, { error: 'That is not an Oakbloom memory file.' });
      let added = 0, existed = 0, full = 0;
      for (const it of items.slice(0, 500)) {
        const text = typeof it === 'string' ? it : it && it.text;
        if (!text) continue;
        try { const r = memory.add(String(text)); if (r.existed) existed++; else added++; } catch { full++; }
      }
      return sendJson(res, 200, { added, existed, full });
    }
    if (M === 'DELETE' && p === '/api/memory') { memory.clear(); return sendJson(res, 200, { ok: true }); }
    if (M === 'DELETE' && id) return sendJson(res, memory.remove(id) ? 200 : 404, { ok: true });
    if (M === 'PUT' && id) { try { const b = await readJson(req); return sendJson(res, 200, memory.update(id, b.text)); } catch (e) { return sendJson(res, 400, { error: e.message }); } }
    if (M === 'POST' && p === '/api/memory') { try { const b = await readJson(req); return sendJson(res, 200, memory.add(b.text).item); } catch (e) { return sendJson(res, 400, { error: e.message }); } }
    return sendJson(res, 404, { error: 'not found' });
  }
  if (p === '/api/settings') {
    if (M === 'GET') return sendJson(res, 200, readSettings());
    if (M === 'PUT') { try { return sendJson(res, 200, writeSettings(await readJson(req))); } catch { return sendJson(res, 400, { error: 'bad request' }); } }
  }

  const im = /^\/api\/images\/([0-9a-f-]{36}\.(?:png|jpg|webp|gif|mp4|wav|mp3))$/.exec(p);
  if (im && M === 'GET') {
    const f = images.read(im[1]);
    if (!f) return sendJson(res, 404, { error: 'image not found' });
    res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': /x-/.test(f.type) ? 'no-store' : 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    return res.end(f.buf);
  }

  // 2.162: a picture, video or sound file of the chat in the user's own folder: shown there, or opened in its usual program.
  const mo = /^\/api\/made\/([0-9a-f-]{36}\.(?:png|jpg|webp|gif|mp4|wav|mp3))\/(show|open)$/.exec(p);
  if (mo && M === 'POST') {
    try {
      const f = await made.find(mo[1], String(url.searchParams.get('name') || '').slice(0, 200));
      if (!f) return sendJson(res, 404, { opened: false, error: 'This file is no longer available.' });
      return sendJson(res, 200, { opened: await (mo[2] === 'show' ? platform.showInFolder(f) : platform.openPath(f)), path: f });
    } catch (e) { return sendJson(res, 500, { opened: false, error: `The file could not be saved in your folder: ${e.message}` }); }
  }

  // 2.115: the window turned a new clip into MP4.
  if (im && M === 'PUT') {
    try { const ok = images.putClip(im[1], await readRaw(req, 64 * 1024 * 1024)); if (ok) await made.ready(im[1]); return sendJson(res, 200, { ok }); }
    catch (e) { return sendJson(res, 400, { error: e.message }); }
  }

  if (!store) return sendJson(res, 500, { error: `storage failed: ${storeError}` });

  // ---------- projects ----------
  if (p === '/api/projects') {
    if (M === 'GET') return sendJson(res, 200, store.listProjects());
    if (M === 'POST') {
      let b = {}; try { b = await readJson(req); } catch {}
      const name = String(b.name || '').replace(/\s+/g, ' ').trim() || 'New project';
      return sendJson(res, 201, store.createProject(name));
    }
  }
  const po = /^\/api\/projects\/([0-9a-f-]{36})\/open$/.exec(p);        // 2.195: the project's own folder
  if (po && M === 'POST') { const d = store.getProject(po[1]) && projectDirs.there(po[1]); return d ? sendJson(res, 200, { opened: await platform.openPath(d) }) : sendJson(res, 404, { error: 'That folder is not there any more.' }); }
  const pj = /^\/api\/projects\/([0-9a-f-]{36})(\/files(?:\/(\d+))?)?$/.exec(p);
  if (pj) {
    const [, pid, filesPart, fileIdx] = pj;
    const proj = store.getProject(pid);
    if (!proj) return sendJson(res, 404, { error: 'no such project' });
    if (!filesPart) {
      if (M === 'GET') return sendJson(res, 200, { ...proj, folder: projectDirs.there(pid), files: proj.files.map(f => ({ name: f.name, chars: f.chars, doc: f.doc || null })) });
      if (M === 'PATCH') {
        let b = {}; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
        const patch = {};
        if (b.name !== undefined) { const n = String(b.name).replace(/\s+/g, ' ').trim(); if (!n) return sendJson(res, 400, { error: 'The project needs a name.' }); patch.name = n; }
        if (b.instructions !== undefined) patch.instructions = String(b.instructions);
        store.saveProject(pid, patch);
        return sendJson(res, 200, { ok: true });
      }
      if (M === 'DELETE') {
        // Its chats are kept (they move back to the list) unless asked for: ?chats=delete, and &files=trash for the files made in them.
        const withChats = url.searchParams.get('chats') === 'delete';
        return sendJson(res, 200, { ok: true, ...await deleteChats(withChats ? store.chatsIn(pid) : [], { pid, withFiles: withChats && url.searchParams.get('files') === 'trash' }) });
      }
    } else if (M === 'POST' && !fileIdx) {
      // A file for the whole project: read like an attachment (PDF, Office, text), kept with the project.
      let b = {}; try { b = await readJson(req, 56_000_000); } catch { return sendJson(res, 400, { error: 'The file is too large (max 40 MB).' }); }
      const name = String(b.name || 'file').slice(0, 200);
      let text, pics;
      try {
        if (typeof b.text === 'string') text = b.text.slice(0, 4_000_000);            // a text file, read in the window
        else ({ text, pics } = await docs.extract(name, Buffer.from(String(b.data || ''), 'base64'), { full: true, pictures: true }));   // PDF / Office
      } catch (e) { return sendJson(res, 400, { error: e.message }); }
      const now = store.getProject(pid);   // reading may have taken a while: another file may have come in, or the project is gone
      if (!now) return sendJson(res, 404, { error: 'no such project' });
      if (now.files.length >= 20) return sendJson(res, 400, { error: 'A project can have at most 20 files.' });
      const r = docs.keep(name, text);
      store.saveProject(pid, { files: [...now.files, { name, text: r.text, chars: r.text.length, doc: r.doc || null }] });
      return sendJson(res, 200, { ok: true, note: r.doc ? 'large: the model searches it' : '', pics });
    } else if (M === 'DELETE' && fileIdx) {
      const files = proj.files.slice(); files.splice(+fileIdx, 1); sweepSoon();
      store.saveProject(pid, { files });
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 405, { error: 'not allowed' });
  }
  const rt = /^\/api\/chats\/([0-9a-f-]{36})\/retitle$/.exec(p);
  if (rt && M === 'POST') {
    // A short title written by the model for an older chat (Select → Short titles).
    const chat = store.getChat(rt[1]);
    if (!chat) return sendJson(res, 404, { error: 'no such chat' });
    let b = {}; try { b = await readJson(req); } catch {}
    const model = String(b.model || readSettings().model || chat.model || '');
    store.setAutoTitle(chat.id, chat.title, true);
    let title = null;
    try {
      if (engineTurn.busy) await engineTurn.wait(new AbortController().signal); else engineTurn.busy = true;
      try { await nameChat(chat.id, model, ev => { if (ev.type === 'title') title = ev.title; }); } finally { engineTurn.release(); }
    } catch {}
    if (!title) store.setAutoTitle(chat.id, chat.title, false);
    return sendJson(res, 200, { title: title || chat.title, changed: !!title });
  }

  if (p === '/api/chats/delete' && M === 'POST') {
    // Several chats at once (Select in the chat list).
    let b = {}; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 1000) : [];
    return sendJson(res, 200, await deleteChats(ids, { withFiles: b.files === 'trash' }));
  }
  // 2.184: the files made in these chats (or in a project's chats), for the question before they are deleted.
  if (p === '/api/chats/files' && M === 'POST') {
    let b = {}; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    const ids = b.project ? store.chatsIn(String(b.project)) : Array.isArray(b.ids) ? b.ids.map(String).slice(0, 1000).filter(id => store.getChat(id)) : [];
    return sendJson(res, 200, { chats: ids.length, files: chatFilesOf(ids).map(f => (f.startsWith(HOME.home + path.sep) ? path.relative(HOME.home, f) : f)) });
  }
  if (p === '/api/chats') {
    if (M === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
      const list = q ? store.search(q) : store.listChats();
      return sendJson(res, 200, list.map(c => ({ ...c, running: running.has(c.id) })));
    }
    if (M === 'POST') {
      let b = {}; try { b = await readJson(req); } catch { /* empty is fine */ }
      return sendJson(res, 201, store.createChat(b.title ? String(b.title).slice(0, 120) : 'New chat', b.model ? String(b.model) : null, b.project ? String(b.project) : null));
    }
  }

  const e = /^\/api\/chats\/([0-9a-f-]{36})\/messages\/(\d+)\/edit$/.exec(p);
  if (e && M === 'POST') return handleAnswer(req, res, e[1], 'edit', e[2]);

  // Follow an answer that is being written: replays what has happened so far, then streams the rest.
  const lv = /^\/api\/chats\/([0-9a-f-]{36})\/live$/.exec(p);
  if (lv && M === 'GET') {
    const run = live.get(lv[1]);
    openStream(res);
    if (!run) { res.end(`data: ${JSON.stringify({ type: 'gone' })}\n\n`); return; }
    for (const line of run.events) res.write(line);
    run.listeners.add(res);
    res.on('close', () => run.listeners.delete(res));
    return;
  }

  // 2.27.1: the full text of a file or pasted text attached to a message (the chip in the message opens it).
  const ft = /^\/api\/chats\/([0-9a-f-]{36})\/messages\/(\d+)\/files\/(\d+)$/.exec(p);
  if (ft && M === 'GET') {
    const msg = store.getMessage(ft[1], Number(ft[2]));
    const f = msg && msg.data && (msg.data.files || [])[Number(ft[3])];
    if (!f) return sendJson(res, 404, { error: 'That file is not in this chat any more.' });
    const ref = /^\[doc:([0-9a-f]{12})\]/.exec(String(f.text || ''));
    let text = String(f.text || '');
    if (ref) { try { text = docs.textOf(ref[1]); } catch { return sendJson(res, 404, { error: 'The full text is no longer stored.' }); } }
    return sendJson(res, 200, { name: f.name, text });
  }
  // 2.37: the user's answer to "Allow <connector> to …?" in the chat.
  const ap = /^\/api\/chats\/([0-9a-f-]{36})\/approve$/.exec(p);
  if (ap && M === 'POST') {
    let b = {}; try { b = await readJson(req); } catch {}
    return sendJson(res, 200, { ok: connectors.answer(ap[1], String(b.call || ''), String(b.choice || '')) });
  }
  const ex = /^\/api\/chats\/([0-9a-f-]{36})\/exec$/.exec(p);
  if (ex && M === 'POST') {
    let b = {}; try { b = await readJson(req, 8_000_000); } catch { return sendJson(res, 400, { error: 'bad request' }); }
    const t = terminals.get(ex[1]);
    return sendJson(res, 200, { ok: !!t && t.result(b) });
  }
  // What was changed on this computer, and the copies made before (Setup → Files & folders, and "oakbloom log").
  if (p === '/api/computer' && M === 'GET') return sendJson(res, 200, { supported: computerLib.supported(), log: computer.LOG, copies: computer.COPIES, changes: fs.existsSync(computer.LOG) });
  if (p === '/api/computer/open' && M === 'POST') {
    computer.prepare();
    const what = url.searchParams.get('what') === 'copies' ? computer.COPIES : computer.LOG;
    return sendJson(res, 200, { opened: fs.existsSync(what) && await platform.openPath(what) });
  }
  const m = /^\/api\/chats\/([0-9a-f-]{36})(\/messages|\/stop|\/regenerate|\/continue|\/version|\/branch)?$/.exec(p);
  if (m) {
    const id = m[1];
    if (m[2] === '/messages' && M === 'POST') return handleAnswer(req, res, id, 'send');
    if (m[2] === '/regenerate' && M === 'POST') return handleAnswer(req, res, id, 'regenerate');
    if (m[2] === '/continue' && M === 'POST') return handleAnswer(req, res, id, 'continue');
    if (m[2] === '/stop' && M === 'POST') { const a = running.get(id); if (a) a.abort(); return sendJson(res, 200, { stopped: !!a }); }
    // 2.129: show an earlier version of a message or an answer, or go on from an answer in a new chat.
    if ((m[2] === '/version' || m[2] === '/branch') && M === 'POST') {
      let b = {}; try { b = await readJson(req); } catch { /* checked below */ }
      if (m[2] === '/branch') { const c = store.branch(id, Number(b.user)); return c ? sendJson(res, 201, c) : sendJson(res, 404, { error: 'message not found' }); }
      if (running.has(id)) return sendJson(res, 409, { error: 'this chat is already answering' });
      const r = store.showVersion(id, Number(b.version));
      if (!r) return sendJson(res, 404, { error: 'version not found' });
      removeImagesOf(r.removed);
      return sendJson(res, 200, { ok: true });
    }
    if (!m[2]) {
      const chat = store.getChat(id);
      if (!chat) return sendJson(res, 404, { error: 'chat not found' });
      if (M === 'GET') return sendJson(res, 200, { ...chat, versions: store.versions(id), running: running.has(id), liveFrom: live.has(id) ? live.get(id).userId : null, messages: store.messages(id).map(m => (m.role === 'tool' && m.content && m.content.length > 4000 ? { ...m, content: m.content.slice(0, 4000) } : m)) });   // 2.46: tool results can be long; the window does not show them
      if (M === 'PATCH') {
        let b; try { b = await readJson(req); } catch { return sendJson(res, 400, { error: 'bad request' }); }
        if (typeof b.pinned === 'boolean') store.pinChat(id, b.pinned);
        if (typeof b.thinking === 'string') store.setChatThinking(id, b.thinking);
        if (typeof b.computer === 'boolean') store.setChatPlace(id, b.computer ? 'computer' : '');
        if (b.project !== undefined) store.setChatProject(id, b.project && store.getProject(String(b.project)) ? String(b.project) : null);
        if (b.title !== undefined) {
          const title = String(b.title || '').replace(/\s+/g, ' ').trim();
          if (!title) return sendJson(res, 400, { error: 'title is required' });
          store.renameChat(id, title);
        }
        return sendJson(res, 200, store.getChat(id));
      }
      if (M === 'DELETE') {
        return sendJson(res, 200, await deleteChats([id], { withFiles: url.searchParams.get('files') === 'trash' }));
      }
    }
  }
  return sendJson(res, 404, { error: 'not found' });
}

// ---------- previews: pages and pictures shown inside the chat ----------
// A page the model made runs in a sandboxed frame (its own throwaway origin: it cannot reach the key, the
// chats or the API). The frame loads /preview/<id>/<name>; the id is random and only lives until Oakbloom
// stops. Files are read fresh on every load, so a fixed page shows its newest version.
const previews = new Map();
const PREVIEW_MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
// 2.210: allow-forms: without it a form's own submit event never comes, and a list with "Add" in a form did nothing. form-action keeps it from sending anything.
const PREVIEW_CSP = "sandbox allow-scripts allow-forms allow-pointer-lock; default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; " +
  "connect-src 'self'; worker-src blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
// 2.210: which page this is, for what it saves and its versions (lib/pages.js). On Linux both workspaces are the same folder.
const pagesLib = require('./lib/pages');
const pageOf = (kind, file) => `${kind === 'full' && !platform.LINUX ? 'wsl' : 'ws'}:${file}`;
const wsFile = (kind, file) => (kind === 'full' ? workspace.windowsPathOf(file) : lightws.wsPath(file));
const pageName = f => String(f || '').replace(/\\/g, '/').replace(/^\.?\//, '');
// A page as it is now, with what it loads from its own folder (never by a link out of it).
function readAt(full) {
  const dir = path.dirname(full); let root; try { root = fs.realpathSync(dir) + path.sep; } catch { return null; }
  return pagesLib.read(path.basename(full), n => { try { const f = fs.realpathSync(path.join(dir, n)); return f.startsWith(root) && fs.statSync(f).size <= 4e6 ? fs.readFileSync(f) : null; } catch { return null; } });
}
const readPage = (kind, file) => inFolder(null, () => { try { return readAt(wsFile(kind, file)); } catch { return null; } });
// Around the steps of an answer: how a page was before a step that writes it, and how it is after.
function withVersions(tools, kind, chatId) {
  if (!kind) return tools;
  const run = crypto.randomUUID(), execute = tools.execute, quietly = fn => { try { return fn(); } catch (e) { console.log(`[pages] ${e.message}`); return null; } };
  tools.execute = async function (name, args, ...rest) {
    const writes = /^(write_file|edit_file|create_document)$/.test(name) && args && pagesLib.PAGE.test(String(args.path || '').trim());
    let was = null;
    if (writes) try { was = readAt(wsFile(kind, args.path)); } catch { /* a new page */ }
    const r = await execute.call(this, name, args, ...rest);
    if (r && r.ok && !r.notWritten && /^(write_file|edit_file|create_document|run_\w+)$/.test(name)) quietly(() => {
      const said = String((store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.hidden)).pop() || {}).content || '').replace(/\s+/g, ' ').trim(), from = { chat: chatId, run, said };
      const made = [...new Set([r.file, ...(r.files || [])])].filter(f => typeof f === 'string' && f && !path.isAbsolute(f) && !/^[a-z]:/i.test(f)).map(pageName), todo = new Set();
      for (const f of made) if (pagesLib.PAGE.test(f)) todo.add(pageOf(kind, f)); else for (const p of store.pages.loading(f)) todo.add(p);
      for (const page of todo) {
        const file = pagesLib.nameOf(page), now = readPage(kind, file); if (!now) continue;
        if (writes && r.file && pageName(r.file) === file) {
          // A new page under a name that an earlier one had, in another chat: nothing of that one's.
          if (!was && !store.pages.versions(page).some(v => v.chat === chatId)) store.pages.forget(page);
          if (was) store.pages.keep(page, was, { chat: chatId }, true);
        }
        store.pages.keep(page, now, from);
      }
    });
    return r;
  };
  return tools;
}
const pageThere = new Map();   // full path -> { mtime, title }
// Everything made in the chats (lib/library.js).
async function libraryNow() {
  const kind = (await workspaceStatus()).kind, far = kind === 'full' && !platform.LINUX, saved = store.pages.withData();
  const there = file => {
    const pc = path.isAbsolute(file) || /^[a-z]:/i.test(file);
    if (pc) { const f = VIEWABLE.test(file) && computer.mine(file); return f && fs.existsSync(f) ? {} : null; }
    if (far) return {};                                                    // asking for each file would start Linux
    let full; try { full = wsFile(kind, file); } catch { return null; }
    let st; try { st = fs.statSync(full); } catch { return null; }
    if (!st.isFile()) return null;
    if (!/\.html?$/i.test(file)) return {};
    const had = pageThere.get(full); if (had && had.mtime === st.mtimeMs) return had;
    let title = ''; try { const h = fs.openSync(full, 'r'), b = Buffer.alloc(8192), n = fs.readSync(h, b, 0, 8192, 0); fs.closeSync(h); title = (/<title[^>]*>([^<]{1,200})<\/title>/i.exec(b.toString('utf8', 0, n)) || ['', ''])[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&(?:quot|#39|nbsp);/g, m => ({ '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }[m])).replace(/\s+/g, ' ').trim(); } catch { /* without */ }
    const now = { mtime: st.mtimeMs, title }; pageThere.set(full, now); return now;
  };
  return require('./lib/library').make(store.makers(), { there, part: n => fs.existsSync(path.join(PARTS_DIR, n)), image: id => !!images.source(id) })
    .map(({ page, ...i }) => ({ ...i, saves: i.kind === 'page' && saved.has(page || pageOf(kind, i.file)) || undefined }));
}
async function pagesRoute(req, res, p, M, url) {
  if (M === 'GET' && p === '/api/library') return sendJson(res, 200, { items: await libraryNow() });
  if (M !== 'POST' && p !== '/api/pages/versions') return sendJson(res, 404, { error: 'not found' });
  let b = {}; if (M === 'POST') try { b = await readJson(req, 24_000_000); } catch { return sendJson(res, 400, { error: 'bad request' }); }
  // What a page saves: named by the preview it runs in, which only the window knows.
  if (p === '/api/pages/save') {
    const id = String(b.id || ''), e = previews.get(id);
    if (!e || !e.page || e.version) return sendJson(res, 404, { error: 'That page is not shown any more.' });
    previews.delete(id); previews.set(id, e);                              // in use: not the next one to go
    let ok = false; try { ok = store.pages.save(e.page, b.ops); } catch { return sendJson(res, 413, { error: 'The page has no room left to save in.' }); }
    return ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 400, { error: 'bad request' });
  }
  if (p === '/api/pages/erase' && typeof b.html === 'string') { store.pages.erase(pagesLib.answerPage(String(b.chat || ''), b.html)); return sendJson(res, 200, { ok: true }); }
  const file = pageName(M === 'GET' ? url.searchParams.get('file') : b.file), kind = (await workspaceStatus()).kind, page = pageOf(kind, file);
  if (!pagesLib.PAGE.test(file)) return sendJson(res, 400, { error: 'bad request' });
  if (p === '/api/pages/erase') { store.pages.erase(page); return sendJson(res, 200, { ok: true }); }
  const now = store.pages.versions(page).length ? readPage(kind, file) : null;
  if (p === '/api/pages/versions') {
    if (now) store.pages.keep(page, now, {}, true);                        // changed by hand since: that is a version too
    const list = now ? store.pages.versions(page) : [], hash = now && store.pages.hashOf(now.files);
    let at = -1; list.forEach((v, i) => { if (v.hash === hash) at = i; });
    return sendJson(res, 200, { versions: list.map((v, i) => ({ id: v.id, said: v.said, at: v.at, now: i === at })) });
  }
  if (p === '/api/pages/back') {
    const id = Number(b.version), old = store.pages.files(page, id);
    if (!old || !now) return sendJson(res, 404, { error: 'That version is not there any more.' });
    if ([...running.keys()].some(c => store.pages.versions(page).some(v => v.chat === c))) return sendJson(res, 409, { error: 'Wait until the answer is done.' });
    store.pages.keep(page, now, {}, true);
    const dir = path.posix.dirname(file);
    try { inFolder(null, () => { for (const [n, bytes] of Object.entries(old)) { const f = wsFile(kind, dir === '.' ? n : `${dir}/${n}`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); } }); }
    catch (e) { return sendJson(res, 500, { error: `The page could not be written: ${e.message}` }); }
    store.pages.wentBack(page, id);
    return sendJson(res, 200, { ok: true });
  }
  return sendJson(res, 404, { error: 'not found' });
}
function newPreview(entry) {
  const id = crypto.randomBytes(16).toString('hex');
  previews.set(id, entry);
  if (previews.size > 500) previews.delete(previews.keys().next().value);
  return id;
}
async function servePreview(req, res, url) {
  const m = /^\/preview\/([0-9a-f]{32})\/(.+)$/.exec(url.pathname);
  const entry = m && previews.get(m[1]);
  if (!entry || req.method !== 'GET') { res.writeHead(404); return res.end('not found'); }
  const name = decodeURIComponent(m[2]);
  let body;
  try {
    if (entry.html != null) {
      if (name !== entry.name) throw new Error('not found');
      body = Buffer.from(entry.html, 'utf8');
    } else if (entry.version && Object.hasOwn(entry.version, path.posix.normalize(name))) body = entry.version[path.posix.normalize(name)];
    else {
      // A page may load files next to it (a picture, a sound): only inside the same workspace.
      const its = splitName(entry.file);                      // 2.195: inside the same project's folder
      let rel = path.posix.normalize(path.posix.join(path.posix.dirname(its ? its.rel : entry.file), name));
      if (rel.startsWith('..') || path.posix.isAbsolute(rel)) throw new Error('outside');
      if (its) rel = markName(its.folder, rel);
      const full = entry.kind === 'full' ? workspace.windowsPathOf(rel) : lightws.wsPath(rel);
      if (fs.statSync(full).size > 50 * 1024 * 1024) throw new Error('too large');
      body = fs.readFileSync(full);
    }
  } catch { res.writeHead(404); return res.end('not found'); }
  // A sandboxed page has no storage: localStorage throws, and a game that saves its best score stops at that line. It gets one that
  // starts with what it saved before (lib/pages.js).
  if (/\.html?$/i.test(name)) {
    if (entry.shown) await new Promise(r => setTimeout(r, 150));          // the page loaded itself again: what it saved just before is on its way
    entry.shown = true;
    body = pagesLib.serve(body, entry.page ? store.pages.data(entry.page) : [], !entry.version);
  }
  res.writeHead(200, { 'Content-Type': PREVIEW_MIME[path.extname(name).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store', 'Content-Security-Policy': PREVIEW_CSP, 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; " +
            "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// 2.69: "Let other programs use Oakbloom's model" (Setup → Tools & programs). Programs on this computer (SolidCraft's Assistant,
// editors…) talk to Oakbloom as an OpenAI-compatible server at http://127.0.0.1:<port>/v1 with their own key, never the
// engine's (2.66). They always get the model Oakbloom has chosen, so they never make the engine swap models under a chat.
// The engine answers one request at a time: a chat and another program take turns.
const SHARE_PATHS = new Set(['/v1/models', '/v1/chat/completions', '/v1/completions']);
let shareBusy = 0, lastShared = 0;
// 2.216: how many tokens the model has room for, for the programs that use it and "How to connect" in Setup: what the running engine says, else what the
// engine's settings say, else what the engine said last time. 0: not known yet.
async function roomOf(model) {
  if (!model) return 0;
  if (await Promise.race([ctx.learnProps(llama, model), new Promise(r => setTimeout(r, 1500))])) return ctx.told(model);
  return Number((setup.iniSections(setup.readIni())[model] || {})['ctx-size']) || ctx.told(model);
}
// 2.68.1: with the Oakbloom window closed, the Core stays this long after another program last used the model (a
// SolidCraft chat lost its model 3 minutes after the window was closed).
const SHARE_IDLE_MS = Number(process.env.OAK_SHARE_IDLE_MS) || 30 * 60 * 1000;
// 2.77.1: programs whose closing Oakbloom can see. When the last program that used the model was one of these and it has
// been closed (seen twice in a row, half a minute apart), the Core stops with no window open instead of waiting.
const HOLDERS = [{ name: 'SolidCraft', agent: /solidcraft/i, exe: 'solidcraft.exe' }];
let shareHolder = null, holderMisses = 0, holderChecking = false;
function checkHolder() {
  if (!shareHolder || holderChecking) return;
  holderChecking = true;
  const done = up => { holderChecking = false; holderMisses = up ? 0 : holderMisses + 1; };
  if (process.env.OAK_TEST_HOLDER_FILE) return done(fs.existsSync(process.env.OAK_TEST_HOLDER_FILE));   // tests: the file stands for the program
  if (process.platform !== 'win32') return done(true);
  require('node:child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/FI', `IMAGENAME eq ${shareHolder.exe}`, '/NH', '/FO', 'CSV'],
    { windowsHide: true, timeout: 10000 }, (err, out) => done(err ? true : String(out).toLowerCase().includes(`"${shareHolder.exe}"`)));
}
const holderClosed = () => { checkHolder(); return holderMisses >= 2; };
function sameKey(a, b) { a = String(a || ''); b = String(b || ''); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
async function shareProxy(req, res, url) {
  const st = readSettings();
  if (!st.shareModel || !st.shareKey) return sendJson(res, 404, { error: { message: 'Oakbloom does not share its model. Turn it on in Oakbloom: Setup → Tools & programs → Let other programs use Oakbloom\'s model.' } });
  const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!sameKey(auth, st.shareKey)) return sendJson(res, 401, { error: { message: 'Wrong or missing key. Copy the key from Oakbloom: Setup → Tools & programs.' } });
  // Pages in a browser may not use it: only programs (a browser sends Origin on such requests).
  if (req.headers.origin) return sendJson(res, 403, { error: { message: 'Not from a web page.' } });
  if (!SHARE_PATHS.has(url.pathname)) return sendJson(res, 404, { error: { message: 'Oakbloom offers /v1/models and /v1/chat/completions.' } });
  lastSeen = lastShared = Date.now();
  const model = st.model;
  if (!model) return sendJson(res, 503, { error: { message: 'No model is chosen in Oakbloom yet.' } });
  if (url.pathname === '/v1/models' && req.method === 'GET') { const room = await roomOf(model); return sendJson(res, 200, { object: 'list', data: [{ id: model, object: 'model', owned_by: 'oakbloom', ...(room ? { context_length: room } : {}) }] }); }   // 2.216: an agent guessed 131,072 and ran over the end
  if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'POST only.' } });
  let body; try { body = JSON.parse(await readBody(req, 8_000_000)); } catch { return sendJson(res, 400, { error: { message: 'The request is not JSON.' } }); }
  if (!body || typeof body !== 'object') return sendJson(res, 400, { error: { message: 'The request is not JSON.' } });
  body.model = model;
  if (!(await engine.isUp())) { const r = await startLlama(() => {}); if (!r || !r.ok) return sendJson(res, 503, { error: { message: `Oakbloom's engine is not running: ${(r && r.error) || 'unknown'}` } }); }
  const ctl = new AbortController(); res.on('close', () => { if (!res.writableFinished) ctl.abort(); });
  shareBusy++; activeJobs++;
  const who = String(req.headers['user-agent'] || 'a program').slice(0, 60);
  const known = HOLDERS.find(h => h.agent.test(who));
  if (known && (!shareHolder || shareHolder.exe !== known.exe)) { shareHolder = known; holderMisses = 0; checkHolder(); }
  console.log(`[share] ${who}: ${url.pathname}${body.stream ? ' (streamed)' : ''}`);
  try {
    const r = await fetch(`${LLAMA}${url.pathname}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Oak-Strict': '1' }, body: JSON.stringify(body), signal: ctl.signal });
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' });
    if (r.body) for await (const chunk of r.body) { if (!res.write(chunk)) await new Promise(ok => { res.once('drain', ok); res.once('close', ok); }); if (res.destroyed) break; }   // 2.180.1: the program may be gone
    res.end();
  } catch (e) {
    if (!res.headersSent) sendJson(res, 502, { error: { message: `The engine did not answer: ${e.message}` } }); else res.end();
  } finally { shareBusy--; activeJobs--; lastSeen = lastShared = Date.now(); }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!isLoopbackHost(req.headers.host)) return sendJson(res, 403, { error: 'loopback only' });
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (url.pathname.startsWith('/api/')) {
      if (!authorized(req)) return sendJson(res, 401, { error: 'unauthorized' });
      lastSeen = lastWindow = Date.now();
      return await platform.withFront(req.headers['x-oak-front'], () => api(req, res, url));
    }

    if (url.pathname.startsWith('/preview/')) return await servePreview(req, res, url);
    if (url.pathname.startsWith('/v1/')) return await shareProxy(req, res, url);

    // Static files for the chat window (no secrets in them).
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const file = path.normalize(path.join(UI, rel));
    if (!file.startsWith(UI + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); return res.end('not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store',
      'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal error' }); else res.end();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Oakbloom Core ${VERSION} on ${process.version} listening on http://127.0.0.1:${PORT} (engine: ${LLAMA}, data: ${DATA})`);
  setTimeout(() => {   // documents, pictures, videos and sounds left by chats deleted earlier (until 2.121 a deleted project left its chats' pictures)
    sweepDocs();
    try { const r = images.sweep(store.imageRefs()); made.tidy(store.imageRefs()); if (r.removed) console.log(`[images] removed ${r.removed} unused file(s), ${Math.round(r.bytes / 1048576)} MB`); } catch (e) { console.log(`[images] sweep failed: ${e.message}`); }
    try { store.pages.tidy(page => page.startsWith('ws:') && fs.existsSync(HOME.workspace) && (() => { try { return !fs.existsSync(lightws.wsPath(pagesLib.nameOf(page))); } catch { return fs.existsSync(HOME.home); } })()); } catch (e) { console.log(`[pages] ${e.message}`); }
  }, SWEEP_MS);
  // 2.40: tool files Windows would not let go of earlier (old versions, removed tools); helpers such as uv stay.
  setTimeout(() => { try { const keep = new Set([...Object.keys(addedTools()), ...toolbox.list({}).filter(t => t.helper || t.addon).map(t => t.id)]); toolbox.cleanup(keep); } catch (e) { console.log(`[tools] clean-up: ${e.message}`); } }, 20 * 1000);
  setTimeout(() => { getScanAddon(); updateScanAddon(); }, 3000);   // 2.214: Scan to CAD for who had it before it was an add-on
  // An answer that was cut off because Oakbloom stopped (or was updated) leaves a question without a reply:
  // say so in the chat instead of leaving it silent.
  try {
    let n = 0;
    for (const id of store.unanswered()) {
      const h = halfway.take(id);   // 2.215: what was written stays, and Continue goes on from it
      if (h) store.addMessage(id, 'assistant', String(h.content || ''), { ...(h.thinking ? { thinking: h.thinking } : {}), stopped: true, model: h.model });
      else store.addMessage(id, 'error', 'This message got no complete answer because Oakbloom was stopped or updated while it was answering. Send it again (or press Regenerate).', {});
      n++;
    }
    if (n) console.log(`[store] marked ${n} unfinished answer(s)`);
    halfway.clear();
  } catch (e) { console.log(`[store] could not check for unfinished answers: ${e.message}`); }
  // 2.45: connectors added from the tool list get the current steps for the model, unless the user wrote their own
  // (steps that still start with the preset's first line are the preset).
  try {
    const presets = { cadquery: toolboxLib.CADQUERY_STEPS };
    const head = t => t.split('\n')[0];
    let changed = 0;
    let scanOff = 0, scGone = 0;
    // 2.76: SolidCraft is no longer built in. The connector the tool list added goes, and so do the files Oakbloom
    // downloaded for it (tools\solidcraft, about 570 MB). One the user added by hand stays theirs. Old .sc files stay.
    const all = readSettings().connectors || [];
    const kept = all.filter(c => !(c.tool === 'solidcraft' && !c.unchecked));
    if (kept.length !== all.length) { scGone = all.length - kept.length; changed++; }
    try { const d = path.join(ROOT, 'tools', 'solidcraft'); if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); console.log('[connector] SolidCraft files removed (no longer part of Oakbloom)'); } } catch (e) { console.log(`[connector] SolidCraft files not removed yet: ${e.message}`); }
    const list = kept.map(c => {
      const cur = String(c.notes || '');
      // 2.51: ScanRuler is no longer one of Oakbloom's tools (it measures scans itself). One that came from the tool list
      // or the "Fill in" button becomes a plain connector, switched off, without the old scan steps; the user can switch
      // it on again in Setup. One added by hand with other steps is left alone.
      if (/scanruler-mcp/i.test(`${c.command} ${Array.isArray(c.args) ? c.args.join(' ') : c.args || ''}`) && (c.tool === 'scanruler' || head(cur) === 'Turning a scan into a CAD part, in small steps:')) {
        const { tool, toolVersion, ...rest } = c; changed++; scanOff++;
        return { ...rest, notes: '', enabled: false };
      }
      const want = presets[toolOf(c)]; if (!want) return c;
      if (cur === want || (cur && head(cur) !== head(want))) return c;
      changed++; return { ...c, notes: want };
    });
    if (changed) { writeSettings({ connectors: list }); connectors.sync(); console.log(scGone ? '[connector] SolidCraft is no longer part of Oakbloom: its connector was removed (CadQuery builds the parts)' : scanOff ? '[connector] ScanRuler is no longer built in: its connector was switched off (Setup → Tools & programs switches it on again)' : `[connector] steps for the model updated for ${changed} tool(s)`); }
  } catch (e) { console.log(`[connector] could not update the steps: ${e.message}`); }
  // Start the engine in the background so the first message does not wait for it.
  try { if (setup.migrateFromLlama()) console.log('[setup] model settings copied from the Llama app'); } catch (e) { console.log(`[setup] could not copy Llama settings: ${e.message}`); }
  startLlama(() => {}).then(r => { if (!r.ok) console.log(`[engine] not started: ${r.error}`); else fetchFailedDrafters(); });
  // The light workspace sets itself up (about 6.5 MB, no administrator rights), so coding works from the start.
  // 2.175: not where only the terminal part is installed: nothing there uses a workspace.
  if (!process.env.OAK_TERMINAL_ONLY) (async () => {
    await fullOnLinux();
    if (lightws.status().ready) setTimeout(getPackages, 15000);   // after the window and the engine have started
    else {
      console.log('[workspace] setting up the light workspace');
      await setupLight(t => console.log(`[workspace] ${t}`)).then(() => console.log('[workspace] light workspace ready'), e => console.log(`[workspace] light setup failed: ${e.message}`));
    }
  })();
});

async function fullOnLinux() {
  // 2.75: on Linux the Full workspace (a sealed Podman container, see lib/podman.js) is the standard one. It uses the
  // same folder, and is set up by itself once, in the background, when Podman is there (it comes with Fedora).
  if (platform.LINUX) {
    workspace.configure({ workspace: HOME.workspace, projects: projectDirs.root(), parts: PARTS_DIR });
    const st = await fullStatus(true).catch(() => null);
    const fresh = st && st.wsl && !st.distro && !readSettings().fullAutoTried && readSettings().workspaceKind !== 'light';
    if ((fresh || (st && st.distro && st.stale)) && !process.env.OAK_NO_AUTO_FULL) {
      if (fresh) writeSettings({ fullAutoTried: true });
      setupBusy = true;
      console.log('[workspace] setting up the Full workspace (Podman)');
      await workspace.create(null, t => console.log(`[workspace] ${t}`)).then(() => { installed.record('distro', false); console.log('[workspace] Full workspace ready'); },
        e => console.log(`[workspace] Full workspace setup failed: ${e.message}`)).finally(() => { setupBusy = false; wsCache = { at: 0, st: null }; });
    }
  }
}

// ---------- another place for the Oakbloom folder (2.162): Setup → Files & folders ----------
let homeMove = null;     // { done, total } while files are moved
let homeNote = null;     // how the last move ended
let homeBox = false;     // the Full workspace is being given the new folder
async function moveHome(to, chosen) {
  homeMove = { done: 0, total: 0 }; homeNote = null; setupBusy = true;
  try {
    connectors.stopAll();                                          // their folder is in use; the next chat starts them again
    const old = { ...HOME, workspace: HOME.workspace, parts: PARTS_DIR };
    const r = await homes.relocate(old, to, { onProgress: (done, total) => { homeMove = { done, total }; } });
    homes.settle(HOME_FILE, r, chosen);
    try { store.moved(r.moves); await made.moved(r.moves); homes.told(HOME_FILE); } catch (e) { console.log(`[folders] chats still name the old folders: ${e.message}`); }
    HOME = { home: r.home, workspace: r.workspace, parts: r.parts, chosen, moves: [] };
    PARTS_DIR = r.parts; cadfiles = require('./lib/cadfiles').make(PARTS_DIR);
    connectors.setPartsDir(PARTS_DIR); connectors.sync();
    fs.mkdirSync(HOME.workspace, { recursive: true });
    lightws.configure({ root: path.join(ROOT, 'light'), folder: HOME.workspace, projects: projectDirs.root() }); lightws.setParts(PARTS_DIR);
    if (platform.LINUX) workspace.configure({ workspace: HOME.workspace, projects: projectDirs.root(), parts: PARTS_DIR });
    wsCache = { at: 0, st: null };
    await r.finish().catch(e => { homeNote = { text: `Files are saved in the new folder now. Some of the old copies could not be removed from ${old.home}: ${e.message}` }; });
    console.log(`[folders] the Oakbloom folder is now ${HOME.home}`);
    homeNote = homeNote || { text: 'Done. Your files are in the new folder.' };
  } catch (e) { console.log(`[folders] not moved: ${e.message}`); homeNote = { bad: true, text: `Nothing was moved. ${e.code === 'EACCES' || e.code === 'EROFS' ? 'Oakbloom may not write there. Pick another folder.' : e.message}` }; }
  finally { homeMove = null; setupBusy = false; }
  if (!homeNote.bad) { homeBox = true; fullOnLinux().catch(() => {}).finally(() => { homeBox = false; }); }   // the container sees the new folder
}
const homeStatus = () => ({ home: HOME.home, chosen: !!HOME.chosen, missing: HOME.missing || null, moving: homeMove, settling: homeBox, note: homeNote });

// ---------- another place for the models (2.163): Setup → Model ----------
const MODEL_JOBS = /^\/api\/(setup\/(?!upgrade)[\w-]+|(pictures|speech|music|voice|listen)\/(install|remove|tune))$/;
let modelMove = null;    // { phase: copy (chats go on), wait (for a running answer), switch; done, total, ctl } while models are moved
let modelNote = null;    // how the last move ended
const awayText = () => `The folder with the models is not there (${modelBase}). Connect its disk, or choose another folder under "Setup" → Model.`;
// The free room where models are saved, when the user chose that place.
function modelDisk() { try { if (!modelBase || modelsAway()) return {}; const st = fs.statfsSync(modelBase); return { freeDisk: st.bavail * st.bsize, modelDisk: modelBase }; } catch { return {}; } }
// The chat models Oakbloom uses, and those it downloaded itself: only these leave the folder shared with other programs.
const modelRepos = () => { const own = installed.load().models; return { own, repos: [...own, engine.VOICE_MODEL, ...[...setup.MODELS, ...setup.ALTS].flatMap(m => [m.id, m.uncensored && m.uncensored.id])].filter(Boolean) }; };
const planModels = async (from, to) => modelhome.plan(modelPlaces(from), modelPlaces(to), from ? { links: await modelhome.canLink(modelPlaces(to).chat) } : { ...modelRepos(), links: await modelhome.canLink(modelPlaces(to).chat) });
// The settings of the engine and the record of checked files name the files: they get the new paths.
function renameModels(from, to, steps) {
  const A = modelPlaces(from), B = modelPlaces(to);
  for (const [id, sec] of Object.entries(setup.iniSections(setup.readIni()))) for (const [k, v] of Object.entries(sec)) {
    const at = Object.keys(A).find(x => path.isAbsolute(v) && modelhome.within(v, A[x]));
    if (at) setup.setPresetKey(id, k, path.join(B[at], path.relative(A[at], v)));
  }
  pins.moved(steps.map(s => [s.also || s.src, s.dst]));
}
async function clearModels(from, to, steps) { return modelhome.clear(steps, modelhome.emptied(modelPlaces(from), from, steps)); }
async function moveModels(to) {
  const from = modelBase, ctl = new AbortController(), chat = modelPlaces(to).chat;
  modelMove = { phase: 'copy', done: 0, total: 0, ctl }; modelNote = null; setupBusy = true; activeJobs++;
  const made = []; let steps = [], stopped = false;
  const pass = async () => {
    steps = modelsAway() ? [] : await planModels(from, to);
    made.push(...await modelhome.copy(steps, modelhome.emptied(modelPlaces(to), to, steps), { signal: ctl.signal, onProgress: (done, total) => { if (total) Object.assign(modelMove, { done, total }); } }));
  };
  try {
    await fs.promises.mkdir(chat, { recursive: true });
    await pass();
    modelMove.phase = 'wait';
    while (running.size || activeJobs > 1 || pictures.isBusy() || music.isBusy()) { if (ctl.signal.aborted) throw Object.assign(new Error('Stopped.'), { stopped: true }); await new Promise(r => setTimeout(r, 500)); }
    modelMove.phase = 'switch'; stopped = true;
    await listen.stop(); await engine.stop();
    await pass();                                                    // what came or changed in the meantime
    writeSettings({ modelsFolder: to, modelsFrom: from });
    modelBase = to; made.length = 0;
    engine.setModels(chat, modelsAway);
    renameModels(from, to, steps);
    const left = await clearModels(from, to, steps);
    if (!left) writeSettings({ modelsFrom: null });
    const others = new Set(steps.filter(s => !s.own).map(s => path.relative(modelPlaces(from).chat, s.also || s.src).split(path.sep)[0])).size;
    modelNote = { text: `Done. Your models are ${to ? 'in the new folder' : 'back in the standard places'}.${others ? ` ${others === 1 ? 'One model was' : `${others} models were`} on this computer before Oakbloom, so the old files stay for other programs.` : ''}${left ? ' Some old files are still in use; Oakbloom removes them the next time it starts.' : ''}` };
    console.log(`[models] the models are now in ${to || 'the standard folders'} (${steps.length} files${left ? `, ${left} old ones not removed yet` : ''})`);
  } catch (e) {
    if (made.length) await modelhome.undo(made, modelhome.emptied(modelPlaces(to), to, steps)).catch(() => {});
    else if (to && modelBase !== to) await modelhome.undo([], [chat, to]);
    console.log(`[models] not moved: ${e.message}`);
    modelNote = e.stopped ? { text: 'Stopped. The models are where they were.' } : { bad: true, text: modelBase === to ? `The models are in the new folder, but something went wrong at the end: ${e.message}` : `Nothing was moved. ${['EACCES', 'EPERM', 'EROFS'].includes(e.code) ? 'Oakbloom may not write there. Pick another folder.' : e.code === 'ENOSPC' ? 'The disk is full.' : e.message}` };
  }
  uncHave.at = 0;
  if (stopped) await startLlama(() => {}).then(r => { if (!r.ok) console.log(`[engine] not started: ${r.error}`); });
  modelMove = null; setupBusy = false; activeJobs--;
}
async function modelFolder() {
  const std = modelPlaces(''), m = modelMove;
  let bytes = null;
  if (!m && !modelsAway()) try { bytes = (await modelhome.plan(modelPlaces(), modelPlaces(), modelBase ? {} : modelRepos())).reduce((n, s) => n + s.size, 0); } catch { /* not shown */ }
  return { folder: modelBase, chosen: !!modelBase, away: modelsAway(), bytes, standard: { chat: std.chat, other: ROOT }, moving: m && { phase: m.phase, done: m.done, total: m.total }, note: m ? null : modelNote };
}
// The disk with the models is back: the engine looks again. And old files a move could not remove go now.
let modelsWereAway = modelsAway();
async function watchModels() {
  if (modelMove || setupBusy) return;
  const away = modelsAway();
  if (away || running.size) { modelsWereAway = modelsWereAway || away; return; }
  if (modelsWereAway) { modelsWereAway = false; uncHave.at = 0; console.log(`[models] ${modelBase} is there again`); if (!engine.EXTERNAL) await engine.stop(); await startLlama(() => {}); }
  const from = readSettings().modelsFrom;
  if (from === undefined) return;
  writeSettings({ modelsFrom: null });                                // tried once: a file that comes there later is not Oakbloom's to delete
  const steps = await planModels(from, modelBase);
  renameModels(from, modelBase, steps);
  if (await engine.isUp()) await setup.reloadPresets(LLAMA);
  console.log(`[models] old files removed (${await clearModels(from, modelBase, steps)} left)`);
}
setInterval(() => watchModels().catch(e => console.log(`[models] ${e.message}`)), 5000).unref();

setTimeout(() => require('./lib/preview').sweepProfiles(DATA), 30000).unref();

// Stops everything Oakbloom started, then itself.
let closing = false;
function shutDown() {
  closing = true;
  if (modelMove && modelMove.phase !== 'switch') modelMove.ctl.abort();   // what was copied so far goes again
  pictures.stop(); speech.stop(); music.stop(); connectors.stopAll(); livepages.closeAll(); listen.stop();
  arc.quit().then(() => engine.stop()).finally(() => process.exit(0));
}

// Closing the window ends Oakbloom (2.17): the window says "still here" every 30 seconds (POST /api/alive, and
// any other request counts too). When no window has been heard from for 3 minutes, and no answer or download
// is still running, the Core stops the engines and exits, freeing the graphics card. The Start menu shortcut
// starts everything again. 3 minutes, because a minimized window may only be allowed one timer a minute.
let lastSeen = 0, lastWindow = 0, lastTick = Date.now();   // lastWindow (2.77.1): the window only, not other programs
const presence = new Set();   // open windows (2.39), see /api/presence
const IDLE_MS = Number(process.env.OAK_IDLE_MS) || 3 * 60 * 1000;
const TICK_MS = Math.min(30 * 1000, IDLE_MS / 3);
setInterval(() => {
  // The computer slept (the timer was late by much more than a tick): the window slept too, so give it a
  // fresh 3 minutes to say it is still there, instead of quitting the moment the computer wakes up.
  const now = Date.now();
  if (now - lastTick > TICK_MS * 3) { lastSeen = lastSeen && now; console.log('[core] woke up after sleep'); }
  lastTick = now;
  if (presence.size) lastSeen = lastWindow = now;   // a window is open, even if its timers are frozen
  if (!lastSeen || readSettings().keepRunning) return;
  if (running.size || activeJobs > 0 || engineInstalling || arc.building()) return;
  // 2.77.1: the program that used the model (SolidCraft) was closed: with no window either, stop now, not after 30 minutes.
  const holderGone = !!(shareHolder && readSettings().shareModel && Date.now() - lastWindow >= IDLE_MS && holderClosed());
  if (!holderGone) {
    if (Date.now() - lastSeen < IDLE_MS) return;
    if (lastShared && Date.now() - lastShared < SHARE_IDLE_MS && readSettings().shareModel) { if (shareHolder) checkHolder(); return; }   // 2.68.1: another program is using the model
  }
  console.log(holderGone ? `[core] no window, and ${shareHolder.name} was closed: stopping the engines and exiting` : lastShared && readSettings().shareModel ? `[core] no window, and no other program used the model for ${Math.round(SHARE_IDLE_MS / 60000)} minutes: stopping the engines and exiting` : '[core] no window for 3 minutes: stopping the engines and exiting');
  shutDown();
}, TICK_MS).unref();

// Stop the engine with the Core (stop.ps1 also ends it by its process id).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, shutDown);
// 2.180.1: a job in the background that failed without anyone waiting for it is written down; it does not end Oakbloom.
process.on('unhandledRejection', e => console.log(`[core] a background job failed: ${(e && e.stack) || e}`));
