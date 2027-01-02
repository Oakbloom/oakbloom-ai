// Oakbloom window - Setup (milestone 2.2). Uses helpers from app.js.
'use strict';

const GB = 1024 ** 3;   // the way Windows counts gigabytes
const fmtGB = b => (b ? (b < 0.1 * GB ? `${Math.max(1, Math.round(b / 1048576))} MB` : `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB`) : '?');   // 2.40: small downloads (uv) in MB
// The computer's graphics card. A chip built into the processor (2.217) uses the computer's memory, so there is no size to name.
const cardText = g => (!g ? 'No separate graphics card' : g.builtIn && !g.vram ? `${g.name} (built in)` : g.vram ? `${g.name} (${fmtGB(g.vram)})` : /^nvidia graphics \(/.test(g.name) ? 'Nvidia card' : g.name.replace(/^.*\[(.+)\]$/, '$1'));
// 2.218: an Nvidia card whose driver is missing or not running (lib/nvidia.js): what to do, step by step. again(button): look once more.
function gpuHelp(box, w, again, folded) {
  box.textContent = ''; box.hidden = !w;
  if (!w) return;
  box.append(el('p', null, null), el('p', 'quiet', w.text)); box.firstChild.append(el('b', null, w.title));
  const list = el('ol');
  if (folded) { const f = el('details'); f.open = !!gpuHelp.open; f.append(el('summary', null, 'Show how'), list); f.addEventListener('toggle', () => { gpuHelp.open = f.open; }); box.append(f); } else box.append(list);   // in Setup it stays for as long as the card waits
  for (const s of w.steps) {
    const li = el('li', null, s.text); list.append(li);
    if (s.copy) { const c = el('div', 'cmd'), code = el('code', null, s.copy); c.append(code, button('Copy', 'btn-quiet', e => copyFrom(e.currentTarget, code))); li.append(c); }
  }
  const act = el('div', 'actions-row'), b = button('Check again', 'btn-quiet', async () => { b.disabled = true; b.textContent = 'Checking…'; const same = await again(); if (same && b.isConnected) { b.textContent = 'No change yet'; setTimeout(() => { b.textContent = 'Check again'; b.disabled = false; }, 2500); } });
  act.append(b); box.append(act);
}
let setupInfo = null;
let jobAbort = null;

// 2.202: Setup's sections stand in the side list, in the chats' place. openSetup('voice') opens a given one, openSetup()
// the first one, or Model while there is no engine or model to chat with.
const setupTabs = [...document.querySelectorAll('#setup-tabs [data-tab]')];
function showSetupTab(tab) {
  let on = setupTabs.find(b => b.dataset.tab === tab);
  if (!on) on = setupTabs.find(b => b.dataset.tab === (tab === 'engine' || (setupInfo && !(setupInfo.models || []).some(m => !m.missing)) ? 'models' : 'general'));
  tab = on.dataset.tab;
  for (const b of setupTabs) { b.setAttribute('aria-selected', String(b === on)); b.tabIndex = b === on ? 0 : -1; }
  for (const c of document.querySelectorAll('#setup .set')) c.classList.toggle('tab-hidden', c.dataset.tab !== tab);
  $('setup-title').textContent = on.textContent;
  document.querySelector('#setup .setup-body').scrollTop = 0;
  if (tab === 'voice' && voiceState.installed && !voiceState.running) api('/api/voice/warm', { method: 'POST' }).then(() => { voiceState.running = true; }).catch(() => {});
}
for (const b of setupTabs) b.addEventListener('click', () => showSetupTab(b.dataset.tab));
$('setup-tabs').addEventListener('keydown', e => {   // up and down, Home and End, as in any list of sections
  const i = setupTabs.indexOf(document.activeElement), last = setupTabs.length - 1;
  const to = { ArrowDown: i === last ? 0 : i + 1, ArrowUp: i <= 0 ? last : i - 1, Home: 0, End: last }[e.key];
  if (to === undefined) return;
  e.preventDefault(); showSetupTab(setupTabs[to].dataset.tab); setupTabs[to].focus();
});
// 2.205: what has scrolled up fades out under the section's name, instead of being cut in the middle of a line.
document.querySelector('#setup .setup-body').addEventListener('scroll', e => e.target.classList.toggle('scrolled', e.target.scrollTop > 4), { passive: true });
// The side list shows the chats, or Setup's sections.
function setupShown(on) {
  if (on) Library.close();
  $('setup').hidden = !on; $('side-setup').hidden = !on; $('side-chats').hidden = on;
  document.body.classList.toggle('in-setup', on);
  if (on) document.querySelector('#setup-tabs [aria-selected="true"]').focus({ preventScroll: true, focusVisible: false });   // the row is marked already; the ring comes with the arrow keys
  if (GNOMEWIN) sayToWindow('title:' + (on ? 'Setup' : $('title').textContent));   // its header bar names what is open
}
function openSetup(tab) {
  // 2.127: a download or test that is still running keeps its cards as they are, with their progress.
  if (jobAbort) { showSetupTab(typeof tab === 'string' ? tab : jobTab); setupShown(true); return Promise.resolve(); }
  showSetupTab(tab);
  showTheme();
  $('keep-running').checked = !!state.settings.keepRunning;
  $('web-card').hidden = !OWNWIN;
  $('win-card').hidden = !OAKWIN;   // 2.109: only Oakbloom's own window has a background to choose
  for (const b of $('win-backdrop').children) b.classList.toggle('on', b.dataset.backdrop === (state.settings.windowBackdrop || 'mica'));
  cardShows = {};
  setupShown(true); const drawn = refreshSetup(); refreshMemory(); refreshVoiceCard(); refreshSpeech(); refreshUpdate(); refreshHome(); refreshFolders(); refreshPictures(); refreshMusic(); if (!setupInfo) Promise.resolve(drawn).then(() => { refreshPictures(); refreshMusic(); }, () => {}); refreshConnectors(); refreshLinks(); refreshTools(false).then(() => refreshTools());
  return drawn;
}
// 2.127: Setup can be left while something downloads (a video model is 30 GB, and the chat was locked out until it was
// here). The Setup button shows how far it is.
let jobTab = 'models';
const jobStarts = () => { jobTab = (document.querySelector('#setup-tabs [aria-selected="true"]') || { dataset: { tab: 'models' } }).dataset.tab; markSetup(null); };
function markSetup(frac) {
  const b = $('open-setup');
  b.textContent = !jobAbort ? 'Setup' : frac == null ? 'Setup…' : `Setup ${Math.round(frac * 100)}%`;
  b.title = jobAbort ? 'Something is still being set up: click to see it' : 'Setup';
}
function jobEnds(text) { markSetup(null); if ($('setup').hidden) flashHint(text, 8000); }
function closeSetup() { if (newVoice.rec) stopNewVoice(); setupShown(false); loadModels(); input.focus(); }
$('open-setup').addEventListener('click', () => openSetup());
$('close-setup').addEventListener('click', closeSetup);

function kv(box, rows) {
  box.textContent = '';
  for (const [k, v, cls] of rows) { box.append(el('div', 'k', k), el('div', 'v' + (cls ? ' ' + cls : ''), v)); }
}
// Two-click Remove, used on the model card and the list of model files.
const BIN = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function removeButton(id, bytes, iconOnly) {
  const del = el('button', iconOnly ? 'remove icon' : 'remove'); del.type = 'button'; del.title = 'Delete this model from the disk';
  const idle = () => { del.classList.remove('confirm'); del.innerHTML = BIN; if (iconOnly) del.setAttribute('aria-label', 'Remove'); else del.append(el('span', null, 'Remove')); };   // BIN is a fixed icon
  idle();
  del.addEventListener('click', () => {
    if (!del.classList.contains('confirm')) {
      del.classList.add('confirm'); del.textContent = bytes ? `Delete ${fmtGB(bytes)}?` : 'Delete from disk?';
      setTimeout(() => { if (del.isConnected && del.classList.contains('confirm')) idle(); }, 4000);
      return;
    }
    runJob('/api/setup/remove', { id }, `Removing ${id}`, () => loadModels(), del);
  });
  return del;
}
// 2.205: one way to remove things all over Setup: a small bin that asks once more. run() may redraw the page; without a redraw it is back.
function binButton(ask, title, run, name = 'Remove', busy = 'Removing\u2026') {
  const b = el('button', 'remove icon'); b.type = 'button'; b.title = title;
  const idle = () => { b.classList.remove('confirm'); b.disabled = false; b.innerHTML = BIN; b.setAttribute('aria-label', name); }; idle();   // BIN is a fixed icon
  b.addEventListener('click', async () => {
    if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.removeAttribute('aria-label'); b.textContent = ask; setTimeout(() => { if (b.isConnected && b.classList.contains('confirm') && !b.disabled) idle(); }, 4000); return; }
    b.disabled = true; b.textContent = busy;
    try { await run(b); } catch (e) { flashHint(e.message); }
    if (b.isConnected) idle();
  });
  return b;
}
// What stands at the right of a card or row: chosen among several, or simply there.
const inUseMark = () => el('span', 'in-use', '\u2713 In use'), readyMark = () => el('span', 'in-use ready', '\u2713 Ready');
// For the calls that answer { error } when something went wrong.
async function ask(url, body) { const r = await api(url, { method: 'POST', body: JSON.stringify(body || {}) }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'That did not work.'); }

// 2.205: a model that makes pictures, video or music, as the chat models' cards: its name, bars, what it is good at, and at the foot
// its state and one action. kind: { url, choice (several do the same job, so one is in use), first (the next step on this computer) }.
function mediaCard(m, fastest, kind, redraw) {
  const hw = setupInfo && setupInfo.hardware, vram = hw && hw.gpu ? hw.gpu.vram : 0, on = kind.choice && m.installed && m.inUse, short = !m.installed && m.needs ? tooSmallFor(m.needs, hw) : '';
  const c = el('div', `m-card media${on ? ' on' : ''}${short ? ' off' : ''}`), bars = el('div', 'm-bars'), pace = paceOf(m);
  const bar = (label, pct, text, tip) => { const b = el('div', 'm-bar'), f = el('div'); f.style.width = `${pct ? Math.min(100, Math.max(3, Math.round(pct))) : 0}%`; b.append(f); b.title = tip; bars.append(el('span', 'quiet', label), b, el('span', null, text)); };
  bar('Speed', pace ? fastest / pace.seconds * 100 : 0, pace ? picTime(pace.seconds) : 'Not tested', !pace ? 'Not measured yet on a graphics card like this' : pace.here ? 'Measured on this computer' : 'Measured on an Intel Arc B580 with 12 GB');
  bar('Memory', vram ? m.cardBytes / vram * 100 : 0, fmtGB(m.cardBytes), `Of the graphics card's own memory, while it works${vram ? ` (this one has ${fmtGB(vram)})` : ''}`);
  const long = (m.longSeconds || []).map(([n, t]) => ` One of ${n} seconds takes about ${picTime(t)} here.`).join('');
  const terms = el('div', 'quiet small m-terms', `Licence: ${m.license}. ${m.terms || ''} `);
  if (m.licenseUrl) { const a = el('a', '', 'Read the licence'); a.href = m.licenseUrl; a.target = '_blank'; a.rel = 'noreferrer'; terms.append(a); }
  const name = el('div', 'm-name', m.name); name.append(el('span', 'quiet small m-maker', m.maker));
  c.append(name, bars, el('div', 'quiet small m-text', m.does + long), terms, button('How to use it', 'link-btn gd-how', () => Guides.how(m.id)));   // 2.213: guides.js
  if (short) { c.append(el('div', 'small m-lack', short)); return c; }
  const foot = el('div', 'm-foot'), state = el('div', 'quiet small m-state'), act = el('div', 'm-act');
  const say = (a, b) => state.append(el('div', null, a), el('div', null, b));
  if (!m.installed) {
    if (m.filesHere) say('Almost ready', `${fmtGB(m.toDownload)} left to download`); else say('Not downloaded', fmtGB(m.toDownload));
    act.append(button(m.filesHere ? 'Finish setup' : 'Download', kind.first ? 'btn-main' : 'btn-quiet', e => runJob(`${kind.url}/install`, { id: m.id }, `${m.filesHere ? 'Finishing' : 'Downloading'} ${m.name}`, redraw, e.currentTarget)));
  } else {
    say('Downloaded', fmtGB(m.bytes));
    act.append(!kind.choice ? readyMark() : on ? inUseMark() : button('Use', 'btn-main', async e => {
      const b = e.currentTarget; b.disabled = true;
      try { await ask(`${kind.url}/use`, { id: m.id }); } catch (x) { flashHint(x.message); }
      redraw();
    }), binButton(`Delete ${fmtGB(m.bytes)}?`, `Delete ${m.name} from the disk`, async () => { try { await ask(`${kind.url}/remove`, { id: m.id }); } finally { redraw(); } }));
  }
  foot.append(state, act); c.append(foot);
  return c;
}
// How long one picture, one clip or one minute of music takes: measured here, or else on the test computer when this card is as large.
function paceOf(m) {
  const hw = setupInfo && setupInfo.hardware, vram = hw && hw.gpu ? hw.gpu.vram : 0;
  const here = m.seconds || m.editSeconds || (m.speed && m.speed.ratio && m.speed.ratio * 60);
  if (here) return { seconds: here, here: true };
  return m.typical && vram > 11e9 ? { seconds: m.typical } : null;
}
const fastestOf = list => Math.min(...list.map(m => (paceOf(m) || { seconds: Infinity }).seconds));
function canRemove(id) {
  const m = setupInfo && setupInfo.models.find(x => x.id === id);
  return !!m && (m.canRemove !== false || !!(setupInfo.presets && setupInfo.presets[id]));
}
function button(text, cls, onClick) { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; }

let autoInstalled = false;
const setupBusy = () => !!document.querySelector('#setup-job:not([hidden])') && typeof jobAbort !== 'undefined' && !!jobAbort;
async function refreshSetup(again) {
  let s;
  try { s = await getJson(again === true ? '/api/setup?again' : '/api/setup'); } catch (e) { kv($('engine'), [['Error', e.message, 'bad']]); return; }
  setupInfo = s;
  // 2.75: "win" means this computer can run the setup steps: Windows, and Linux (Fedora GNOME) since 2.75.
  const linux = s.platform === 'linux';
  const win = s.platform === 'win32' || linux;

  // 1. engine
  const eng = s.engine || {};
  const installing = !!(eng.installing || engineBox);
  const rows = installing ? [['Engine', 'Installing…', 'warn']] : [
    ['Engine', eng.external ? `External, at ${eng.path}` : eng.installed ? (eng.verified ? `Installed${eng.version ? `, version ${eng.version}` : ''}` : `Installed, but not trusted: ${eng.problem}`) : 'Not installed', eng.installed && eng.verified ? 'good' : 'bad'],
  ];
  if (eng.installed && !eng.external && linux) rows.push(['Checked', eng.verified ? `Official llama.app build ${eng.pinned || ''} (its SHA-256 is checked before every start)` : (eng.problem || 'not checked'), eng.verified ? 'good' : 'bad']);
  else if (eng.installed && !eng.external) rows.push(['Signed by', eng.verified ? 'Hugging Face (checked before every start)' : (eng.signer || 'nobody'), eng.verified ? 'good' : 'bad']);
  const nvidia = !!((s.hardware && (s.hardware.gpus || []).concat(s.hardware.gpu ? [s.hardware.gpu] : [])) || []).some(g => g && g.vendor === 'nvidia');
  const waits = (s.hardware || {}).waits || null;   // 2.218: the card's driver is not there: no faster engine before that
  gpuHelp($('gpu-help'), waits, async () => { const was = JSON.stringify(waits); await refreshSetup(true); return JSON.stringify(((setupInfo || {}).hardware || {}).waits || null) === was; }, true);
  const slowNvidia = nvidia && !waits && eng.installed && eng.verified && !eng.external && (linux ? eng.cudaBuild === false : eng.backend && eng.backend !== 'CUDA');
  if (eng.backend) rows.push(['Runs on', eng.backend === 'CUDA' ? 'Nvidia CUDA (fastest)' : eng.backend === 'Vulkan' ? (nvidia ? 'Vulkan (works, but reads text much more slowly than CUDA)' : 'Vulkan') : eng.backend, slowNvidia ? 'warn' : 'good']);
  if (!installing) rows.push(['Running', s.llamaRunning ? 'Yes' : 'No', s.llamaRunning ? 'good' : 'bad']);
  if (s.arcangel && rows[0]) rows[0][0] = 'llama.cpp';   // 2.170: two engines
  kv($('engine'), rows);
  const ea = $('engine-actions'); ea.textContent = '';
  if (installing) { if (engineBox) ea.append(engineBox); else ea.append(el('span', 'quiet small', 'Installing in the background…')); }
  else if (!win && !eng.external) ea.append(el('span', 'quiet', 'Setup steps need Windows or Linux.'));
  else if (!eng.installed || !eng.verified) {
    const b = button(eng.installed ? 'Install again' : 'Install the engine', 'btn-main', e => installEngine({}, 'Installing the engine', e.currentTarget));
    ea.append(b);
    // A new computer: install the engine straight away instead of waiting for a click (once per window).
    if (!eng.installed && !autoInstalled && !setupBusy()) { autoInstalled = true; setTimeout(() => b.click(), 300); }
  }
  else if (!s.llamaRunning) ea.append(button('Start the engine', 'btn-main', () => runJob('/api/setup/start-engine', {}, 'Starting the engine')));
  else {
    if (slowNvidia) ea.append(button('Install the faster Nvidia engine', 'btn-main', e => installEngine({ force: true }, 'Installing the faster Nvidia engine', e.currentTarget)));
    ea.append(button('Restart the engine', 'btn-quiet', () => runJob('/api/setup/start-engine', { restart: true }, 'Restarting the engine')));
  }
  // Why the last try did not give the fast engine (2.20.5): stays on the card until CUDA is there.
  if (slowNvidia && !linux && !installing && eng.cudaNote && $('setup-job').hidden) ea.append(el('span', 'small warn-text', `Last try: Nvidia CUDA was not installed: ${String(eng.cudaNote).replace(/\.$/, '')}.`));
  if (slowNvidia && linux && !installing) ea.append(el('span', 'quiet small', 'This engine was chosen before Nvidia\u2019s driver was there. The one for Nvidia cards is many times faster.'));
  if (slowNvidia && !linux && !installing) ea.append(el('span', 'quiet small', 'Installs Nvidia CUDA (about 3 GB, Windows asks for permission once) and the CUDA engine. Reading long texts gets many times faster.'));
  if (eng.llamaApp) ea.append(el('span', 'quiet small', 'The Llama app is also running. It can keep a model in memory next to Oakbloom’s; close it from the tray if Oakbloom feels slow.'));

  drawArc(s);
  refreshModelFolder();
  // 2. hardware
  const h = s.hardware || {};
  if (h.error) kv($('hw'), [['Error', h.error, 'bad']]);
  else kv($('hw'), [
    ['Processor', h.cpu || '?'],
    ['Memory', fmtGB(h.ram)],
    ['Graphics', cardText(h.gpu)],
    ['Free disk', `${fmtGB(h.freeDisk)} ${diskWhere(h)}`],
  ]);

  // 3. the models (2.105, side by side with bars): one card each, built the same way.
  refreshUpgrade();
  const m = s.model;
  const testable = !!m && (s.models || []).some(x => x.id === s.defaultModel && !x.missing);
  drawModels(s, win, installing);
  // 2.100: the other size, when its files are here: in use until the right size is downloaded, otherwise removable.
  // 2.107: the same for the other size of Gemma 4 (downloaded before 2.107.2, or with another graphics card): it can still be used.
  const ob = $('other-model'); ob.textContent = ''; ob.hidden = true;
  for (const own of [m, ...(s.alts || [])].filter(x => x && x.other)) {
    const other = own.other, alt = own !== m;
    for (const o of [other, other.uncensored].filter(x => x && x.installed)) {
      const row = el('div', 'pick-act');
      row.append(el('span', 'quiet small', `Also on this computer: ${other.name} ${o.quant}${o === other ? '' : ' (uncensored)'}, ${alt ? (other.speed && other.speed.text === 'Slow' ? 'slow on this graphics card' : 'the other size') : o.id === s.defaultModel ? 'used until the right size above is downloaded' : 'no longer needed'} · ${fmtGB(o.bytes)}`));
      if (o.id === s.defaultModel) row.append(el('span', 'in-use', alt ? '\u2713 In use' : '\u2713 In use for now'));
      else {
        if (alt && other.fits && (o === other || o.pin === 'ok')) row.append(button('Use', 'btn-quiet', () => useModel(o.id, other, o === other ? 'std' : 'unc')));
        if (win && canRemove(o.id)) row.append(removeButton(o.id, o.bytes));
      }
      ob.append(row);
    }
    ob.hidden = !ob.childNodes.length;
  }

  // self-test: the model Oakbloom runs (the select stays hidden)
  const tm = $('test-model'); tm.textContent = '';
  if (testable) { tm.append(new Option(s.defaultModel, s.defaultModel)); tm.value = s.defaultModel; }
  $('run-test').disabled = !testable;
  $('run-test').hidden = !testable;
  let none = $('test-none');
  if (!none) { none = el('span', 'quiet small'); none.id = 'test-none'; $('run-test').after(none); }
  none.textContent = testable ? '' : 'Download the model first.';

  // 2.71.1: models from before Oakbloom ran one model: one line while any are left, instead of a list
  const om = $('old-models'), olds = s.oldModels || [];
  om.textContent = ''; om.hidden = !olds.length || !s.llamaRunning;
  if (olds.length && s.llamaRunning) {
    const gb = olds.reduce((n, x) => n + (x.bytes || 0), 0);
    const info = el('div', 'inst-info');
    info.append(el('div', 'inst-name', gb ? `Old model files · ${fmtGB(gb)}` : 'Old model settings'),
      el('div', 'quiet small', `${olds.length} model${olds.length === 1 ? '' : 's'} from earlier versions of Oakbloom, not used any more.`));
    om.append(info);
    if (win) {
      const del = binButton(gb ? `Delete ${fmtGB(gb)}?` : 'Remove them?', 'Remove them', b => runJob('/api/setup/remove-old', {}, 'Removing old models', () => flashHint('The old models are removed.'), b));
      om.append(del);
    }
  }
  // Engine page: the settings every model gets, and where they live
  $('ini-path').textContent = `Model settings${s.global ? ` (${Object.entries(s.global).map(([k, v]) => `${k} = ${v}`).join(' · ')})` : ''} are saved in ${s.ini}`;
  refreshListenCard(s);
  refreshWorkspace(win, true, linux);
}

// 2.36: the computer got other hardware. A bar in the chat says so once; the card above the models has the details.
const gbRound = b => `${Math.round(b / GB)} GB`;
function upgradeText(n) {
  const parts = [];
  if (n.ram) parts.push(`${gbRound(n.now.ram)} of memory (it was ${gbRound(n.was.ram)})`);
  if (n.gpu) parts.push(n.now.gpu && !n.now.gpu.builtIn ? `the graphics card ${n.now.gpu.name} with ${gbRound(n.now.gpu.vram)}` : 'no separate graphics card');
  return `This computer now has ${parts.join(' and ')}.`;
}
let upgradeSeen = false;
async function refreshUpgrade() {
  let n = null; try { n = (await getJson('/api/setup/upgrade')).notice; } catch { return; }
  const c = $('hw-card'); c.textContent = ''; c.hidden = !n; $('hw-bar').hidden = !n || upgradeSeen;
  if (!n) return;
  $('hw-bar-text').textContent = `${upgradeText(n)} There is something to set up.`;
  c.append(el('p', null, upgradeText(n)));
  const act = el('div', 'actions-row'), s = setupInfo || {};
  if (n.pinned.length) {
    c.append(el('p', null, `${n.pinned.map(modelName).join(', ')} ${n.pinned.length === 1 ? 'has' : 'have'} a fixed split between the graphics card and the memory, made for the old hardware. Oakbloom can work it out again.`));
    act.append(button('Work it out again', 'btn-main', () => upgradeDo('unpin', 'Done. It is used the next time the model loads.')));
  }
  const big = (s.alts || []).find(a => a.auto) || s.model;   // 2.218: the card's driver came after the set-up, which had picked the small model
  if (n.gpu && big && big.fits && !big.installed && /gemma-4-E4B/i.test(s.defaultModel || '')) c.append(el('p', null, `${big.name} fits this computer now and gives better answers. Download it below (${fmtGB(big.bytes)}). Until then ${modelName(s.defaultModel)} goes on answering.`));
  if (n.nvidia && s.engine && (LINUX ? s.engine.cudaBuild === false : s.engine.backend !== 'CUDA')) {
    c.append(el('p', null, 'The engine has a faster version for Nvidia cards.'));
    act.append(button('Install the faster engine', 'btn-main', e => installEngine({ force: true }, 'Installing the faster Nvidia engine', e.currentTarget)));   // 2.218: it led to a page that is this one
  }
  // 2.54.1: while a model downloads, the card's own Download and "Work it out again" are greyed like the model cards
  // below (there was a green Download here while the same model was downloading); "Not now" only hides the card.
  act.append(button('Not now', 'btn-quiet hw-not-now', () => upgradeDo('dismiss')));
  c.append(act);
}
async function upgradeDo(action, done) {
  try { const r = await api('/api/setup/upgrade', { method: 'POST', body: JSON.stringify({ action }) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); if (done) flashHint(done); }
  catch (e) { flashHint(`Could not save that: ${e.message}`); }
  await refreshUpgrade();
}
$('hw-bar-show').addEventListener('click', () => { upgradeSeen = true; $('hw-bar').hidden = true; openSetup('models'); });
$('hw-bar-no').addEventListener('click', () => upgradeDo('dismiss'));
setTimeout(refreshUpgrade, 3000);

// ---------- the model cards (2.105) ----------
// Each card has a Standard / Uncensored switch, which only chooses what the card shows, and one button for that
// version: Download, Use, or "In use". Nothing changes which model runs except Use (and the first download).
let cardShows = {};   // model name -> 'std' or 'unc', what the user looked at since Setup was opened
const shortName = m => m.name.replace(/ \d+B-A\d+B$/, '');   // "Qwen 4 35B-A3B" -> "Qwen 4"
function drawModels(s, win, installing) {
  const box = $('picks'), note = $('model-note'), eng = s.engine || {};
  box.textContent = ''; note.textContent = '';
  if (!s.llamaRunning) {   // without the engine nobody knows what is downloaded: one line for both cards
    note.append(el('span', 'quiet small', installing ? 'You can download a model as soon as the engine is installed.' : eng.installed ? 'The engine is off. Start it to see what is downloaded.' : 'You can download a model once the engine is installed.'));
    if (eng.installed && !installing && win) note.append(button('Start the engine', 'btn-main', e => runJob('/api/setup/start-engine', {}, 'Starting the engine', null, e.currentTarget)));
  }
  note.hidden = !note.childNodes.length;
  const total = (s.model && s.model.totalBytes) || 0;
  // 2.107: this computer's own model comes first (Qwen 4, or Gemma 4 E4B on a graphics card below 8 GB).
  const all = [s.model, ...(s.alts || [])].filter(Boolean).sort((a, b) => !!b.auto - !!a.auto), first = all.find(m => m.fits !== false);
  for (const m of all) box.append(modelCard(s, m, total, win, m === first));
  $('swap-about').hidden = !all.some(m => m.best);
  $('ctx-about').hidden = !box.querySelector('.m-ctx');
}
function modelCard(s, m, total, win, first) {
  const u = m.uncensored, name = shortName(m), o = m === s.model ? m.other : null;   // Qwen 4's sizes are one card; Gemma's other size is another model
  const using = s.defaultModel === m.id || (o && s.defaultModel === o.id) ? 'std' : (u && s.defaultModel === u.id) || (o && o.uncensored && s.defaultModel === o.uncensored.id) ? 'unc' : '';
  const ready = s.llamaRunning && (s.models || []).some(x => x.id === s.defaultModel && !x.missing);   // is there a model to use at all
  const on = using && ready;
  const none = m.fits === false && !m.installed && !(u && u.installed);   // does not fit and nothing to remove: only the reason
  const card = el('div', `m-card${on ? ' on' : ''}${none ? ' off' : ''}`);
  const shows = u && (cardShows[m.name] || (on ? using : u.installed && !m.installed ? 'unc' : 'std')) === 'unc' ? 'unc' : 'std';
  const v = shows === 'unc' ? u : m;

  card.append(el('div', 'm-name', name));
  const bars = el('div', 'm-bars');
  const bar = (label, pct, text, tip) => { const b = el('div', 'm-bar'), f = el('div'); f.style.width = `${pct ? Math.min(100, Math.max(3, Math.round(pct))) : 0}%`; b.append(f); b.title = tip; bars.append(el('span', 'quiet', label), b, el('span', null, text)); };
  if (m.speed) bar('Speed', m.speed.pct, m.speed.text, m.speed.pct ? 'How soon an answer is ready, compared with the other models' : 'Not measured in Oakbloom yet on a graphics card like this');
  bar('Memory', total ? v.bytes / total * 100 : 50, fmtGB(v.bytes), total ? `Of the ${fmtGB(total)} this computer has (memory and graphics card)` : 'Memory it needs');
  const about = m === s.model && m.size === 'smaller' && m.fits !== false ? `${m.blurb} Uses most of this computer's memory: slow with a big program open next to it.` : m.blurb;   // 2.100.1
  const does = el('div', 'quiet small m-text');
  if (m.best) does.append(el('div', 'm-best', m.best));
  does.append(about); card.append(bars, does);
  if (none) { card.append(el('div', 'small m-lack', m.lack || `Needs ${m.needs}.`)); return card; }

  if (u) {
    const seg = el('div', 'm-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', `Version of ${name}`);
    for (const [k, label] of [['std', 'Standard'], ['unc', 'Uncensored']]) {
      const b = button(on && using === k ? `\u2713 ${label}` : label, k === shows ? 'on' : '', () => { cardShows[m.name] = k; refreshCards(name, k); });
      b.dataset.version = k; b.setAttribute('aria-pressed', String(k === shows)); if (on && using === k) b.title = 'In use';
      seg.append(b);
    }
    card.append(seg);
  }

  if (v.installed && v.context && s.llamaRunning) card.append(contextRow(v, name));

  const foot = el('div', 'm-foot'), state = el('div', 'quiet small m-state'), act = el('div', 'm-act');
  const size = shows === 'unc' ? `by ${u.by.replace('-', '\u2011')}` : fmtGB(v.bytes);   // the bar above has the size too
  const say = (text, cls) => { state.append(el('div', cls || null, text), el('div', null, size)); state.title = v.quant; };
  const full = shows === 'unc' ? `${name} uncensored` : name;
  if (!s.llamaRunning) say('Engine is off');
  else if (v.installed) {
    const pin = shows === 'unc' ? u.pin : 'ok';
    if (v.id === s.defaultModel) { say('Downloaded'); act.append(el('span', 'in-use', '\u2713 In use')); }
    else if (pin === 'bad') say('Not the exact files Oakbloom checked. Remove them and download again.', 'warn-text');
    else if (pin === 'unchecked') say('Checking the files\u2026');
    else if (m.fits === false) say(m.lack || `Needs ${m.needs}.`);
    else if (m.engineOk === false) { say(`Needs a newer engine (${m.engine})`); if (win) act.append(button('Update the engine', 'btn-quiet', e => downloadModel(v.id, 0, e.currentTarget, full))); }
    else { say('Downloaded'); act.append(button('Use', 'btn-main', () => useModel(v.id, m, shows))); }
    if (win && canRemove(v.id)) act.append(removeButton(v.id, v.bytes, true));
  } else if (m.fits === false) say(m.lack || `Needs ${m.needs}.`);
  else {
    say('Not downloaded');
    if (win) {
      // The green button is the next step on a computer without a model: the first one that fits (Qwen 4, or Gemma).
      const b = button('Download', !ready && first && shows === 'std' ? 'btn-main' : 'btn-quiet', () => {
        const go = () => downloadModel(v.id, v.bytes, b, full);
        if (shows === 'unc') askUncensored(m, go); else go();
      });
      b.dataset.download = v.id; act.append(b);
    }
  }
  foot.append(state, act); card.append(foot);
  return card;
}
// 2.225: how much of a chat the model has in mind at once. A size typed into the settings file by hand is shown as it is.
function contextRow(v, name) {
  const c = v.context, row = el('div', 'm-ctx'), pick = el('select', 'voice-pick'), id = `ctx-${v.id.replace(/\W/g, '-')}`, label = el('label', 'small', 'Context size');
  const say = n => `${n.toLocaleString('en-GB')} tokens`;
  pick.id = id; label.htmlFor = id;
  for (const [n, text] of [[c.standard, 'Standard'], [c.large, 'Large']]) pick.append(new Option(text, n));
  if (![c.standard, c.large].includes(c.size)) pick.append(new Option('Set by hand', c.size));
  pick.value = String(c.size);
  const note = el('div', 'quiet small', say(c.size));
  pick.addEventListener('change', async () => {
    const size = Number(pick.value), before = c.size; pick.disabled = true; note.textContent = 'Saving\u2026';
    try {
      await ask('/api/setup/context', { id: v.id, size });
      await refreshSetup();
      flashHint(`${name} is loaded with the ${size === c.large ? 'large' : 'standard'} context at your next question.`);
      const again = $(id); if (again) again.focus();
    } catch (e) { pick.value = String(before); pick.disabled = false; note.textContent = e.message; note.className = 'small warn-text'; }
  });
  row.append(label, pick, note);
  return row;
}
// Redraws only the cards from what is already known; the keyboard focus stays on the switch.
function refreshCards(name, k) {
  if (!setupInfo) return;
  const s = setupInfo;
  drawModels(s, s.platform === 'win32' || s.platform === 'linux', !!((s.engine || {}).installing || engineBox));
  const b = document.querySelector(`#picks .m-seg[aria-label="Version of ${name}"] [data-version="${k}"]`); if (b) b.focus();
}
async function useModel(id, m, version) {
  if (version === 'unc' && !setupInfo.uncensoredOk) return askUncensored(m, () => useModel(id, m, 'accepted'));
  try { const r = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ use: id }) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); }
  catch (e) { flashHint(`Could not save that: ${e.message}`); }
  cardShows = {};
  await refreshSetup();
  loadModels();
}
// The warning before an uncensored version (2.35): at every download, and before the first use of files already here.
let uncThen = null, uncBack = null;
function askUncensored(m, then) {
  $('unc-name').textContent = shortName(m); $('unc-by').textContent = m.uncensored.by; $('unc-orig').textContent = m.maker;
  uncThen = then; uncBack = document.activeElement;
  $('unc-dialog').hidden = false; $('unc-no').focus();
}
const closeUncensored = () => { $('unc-dialog').hidden = true; uncThen = null; if (uncBack && uncBack.isConnected) uncBack.focus(); };
$('unc-yes').addEventListener('click', async () => {
  const then = uncThen; closeUncensored();
  try { const r = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ uncensoredOk: true }) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); }
  catch (e) { flashHint(`Could not save that: ${e.message}`); return; }
  if (then) then();
});
$('unc-no').addEventListener('click', closeUncensored);
$('unc-dialog').addEventListener('click', e => { if (e.target === $('unc-dialog')) closeUncensored(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('unc-dialog').hidden) closeUncensored(); });

// The disk that downloads go to: the one with the chosen model folder (2.163), or the standard one.
function diskWhere(h) { return h.modelDisk ? 'on the disk with your models' : LINUX ? 'in your home folder' : `on ${h.diskName || 'C'}:`; }
function downloadModel(id, bytes, anchor, name) {
  const h = setupInfo && setupInfo.hardware;
  if (h && h.freeDisk && bytes && bytes > h.freeDisk - 2 * GB) { showJob('Not enough disk space', `This model needs ${fmtGB(bytes)}; ${fmtGB(h.freeDisk)} is free.`, null, true); return; }
  runJob('/api/setup/model', { id }, bytes ? `Downloading ${name}` : `Setting up ${name}`, () => { flashHint(`${name} is ready.`); loadModels(); }, anchor);
}

// ---------- streamed jobs ----------
function showJob(title, sub, frac, error) {
  $('setup-job').hidden = false;
  $('setup-job').classList.toggle('bad', !!error);
  $('job-text').textContent = title;
  $('job-sub').textContent = sub || '';
  // While a job runs the bar is always there: a real percentage when known, otherwise a sliding bar.
  const bar = $('job-bar').parentElement;
  bar.hidden = !jobAbort && frac == null;
  bar.classList.toggle('busy', frac == null && !!jobAbort);
  $('job-bar').style.width = frac != null ? `${Math.max(2, Math.round(frac * 100))}%` : '';
  $('job-cancel').hidden = !jobAbort;
}
$('job-cancel').addEventListener('click', () => { if (jobAbort) jobAbort.abort(); });

async function stream(url, body, onEvent, signal) {
  const r = await api(url, { method: 'POST', body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      if (chunk.startsWith('data: ')) { try { onEvent(JSON.parse(chunk.slice(6))); } catch { /* skip */ } }
    }
  }
}

// Inline progress that takes the place of the clicked button, so the response is right where you clicked.
function inlineJob(anchor) {
  if (!anchor || !anchor.isConnected) return { set() {}, done() {}, back() {} };
  const box = el('div', 'inline-job');
  const txt = el('span', 'ij-text', 'Starting…');
  const bar = el('div', 'ij-bar'); const fill = el('div'); bar.append(fill);
  box.append(txt, bar);
  anchor.replaceWith(box);
  return {
    box,
    // No percentage known: a sliding bar, so it is clear that something is still happening.
    set(text, frac) { txt.textContent = text; txt.title = text; bar.hidden = false; bar.classList.toggle('busy', frac == null); if (frac != null) fill.style.width = `${Math.max(3, Math.round(frac * 100))}%`; },
    done(text, bad) { txt.textContent = text; bar.hidden = true; box.classList.toggle('bad', !!bad); box.classList.toggle('ok', !bad); },
    // 2.204: the button again after a job that was stopped or failed (Download for music and pictures stayed away until Setup was opened anew).
    back() { if (box.isConnected) { anchor.disabled = false; box.replaceWith(anchor); } },
  };
}

// 2.135: " · about 3 min left", from the speed of the download itself. (It counted from the click, so after a minute of
// setting up Python the first guess was "about 1769 min left".)
function timeLeft() {
  let t0 = 0, from = 0, total = 0;
  return ev => {
    if (!ev.total) return '';
    if (!t0 || ev.total !== total || ev.done < from) { t0 = Date.now(); from = ev.done; total = ev.total; }
    const secs = (Date.now() - t0) / 1000, rate = secs > 3 ? (ev.done - from) / secs : 0;
    if (!rate) return '';
    const n = Math.max(0, (ev.total - ev.done) / rate);
    return ` · about ${n > 90 ? Math.round(n / 60) + ' min' : Math.round(n) + ' s'} left`;
  };
}
async function runJob(url, body, title, onDone, anchor, opts = {}) {
  if (jobAbort) return;
  // 2.40: opts.quiet keeps the job in its own row only (the tool list): no card at the top, no redraw of Setup.
  const show = opts.quiet ? () => {} : showJob;
  jobAbort = new AbortController();
  document.body.classList.add('setup-busy'); jobStarts();
  const here = inlineJob(anchor);
  here.set('Starting…', null);
  show(title, 'Starting…', null);
  let failed = null;
  const left = timeLeft();
  // Long steps without a percentage (Windows installing CUDA) show the time so far, so it never looks stuck.
  let lastText = 'Starting…', lastFrac = null, lastAt = Date.now();
  const since = () => { const t = Math.round((Date.now() - lastAt) / 1000); return t < 10 ? '' : ` (${t >= 60 ? `${Math.floor(t / 60)} min ${t % 60} s` : `${t} s`})`; };
  const short = t => { const f = t.split(/(?<=[A-Za-z)])\. /)[0].replace(/…$/, ''); return (f.length > 48 ? f.slice(0, 47) + '…' : f); };
  const tick = setInterval(() => { if (lastFrac == null) { show(title, lastText + since(), null); here.set(short(lastText) + since(), null); } }, 1000);
  try {
    await stream(url, body, ev => {
      if (ev.type === 'status' || (ev.type === 'progress' && !ev.done && !ev.total)) { lastText = ev.text; lastFrac = null; lastAt = Date.now(); markSetup(null); show(title, ev.text, null); here.set(short(ev.text), null); }
      else if (ev.type === 'progress') {
        const frac = ev.total ? ev.done / ev.total : null;
        const leftText = left(ev);
        lastFrac = frac; markSetup(frac);
        show(title, `${ev.text} ${fmtGB(ev.done)} of ${fmtGB(ev.total)}${leftText}`, frac);
        here.set(frac != null ? `${Math.round(frac * 100)}% · ${fmtGB(ev.done)} of ${fmtGB(ev.total)}${leftText}` : `${fmtGB(ev.done)}…`, frac);
      }
      if (ev.type === 'error') failed = ev.message;
    }, jobAbort.signal);
  } catch (e) { failed = jobAbort.signal.aborted ? 'Cancelled.' : e.message; }
  clearInterval(tick);
  jobAbort = null; jobEnds(failed ? `${title}: not finished. ${failed}` : `${title}: done.`);
  if (here.box && here.box === engineBox) { engineBox = null; if (failed) kv($('engine'), [['Engine', 'Not finished (see below)', 'warn']]); }
  document.body.classList.remove('setup-busy');
  if (failed) { show(`${title}: not finished`, failed, null, true); here.done(`Not finished: ${failed}`, true); }
  else { show(`${title}: done`, '', 1); here.done('Done', false); if (onDone) onDone(); if (!opts.quiet) setTimeout(() => { if (!jobAbort) $('setup-job').hidden = true; }, 4000); }
  if (failed && opts.onFail) opts.onFail(failed); else if (failed) setTimeout(here.back, 4000);
  // Let the inline result show for a moment before the lists are redrawn.
  if (!opts.quiet) setTimeout(() => { if (!jobAbort) refreshSetup(); }, failed ? 4000 : 1200);
  // 2.100.1: a freshly started engine lists its models a few seconds later; look again so the Model card shows them
  // (one had to leave Setup and come back to see "Installed · In use").
  if (!opts.quiet && !failed && /start-engine|install-engine/.test(url)) for (const ms of [5000, 12000]) setTimeout(() => { if (!jobAbort) refreshSetup(); }, ms);
}

// 2.170: two engines to choose from (Linux with an Intel Arc card only; the Core sends s.arcangel for no other computer).
// The bars are what the test PC measured with Qwen 4 on an Arc B580 (2026-12-26).
let arcBox = null;
function drawArc(s) {
  const a = s.arcangel, box = $('engine-cards');
  box.hidden = $('engine-two').hidden = !a; $('engine-one').hidden = !!a;
  if (!a || (arcBox && arcBox.isConnected && jobAbort)) return;
  arcBox = null; box.textContent = '';
  const chosen = a.installed && a.on && a.supported, works = chosen && !a.failed, post = body => getJson('/api/setup/arcangel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const use = (label, cls, on) => button(label, cls, async e => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'One moment\u2026';
    try { await post({ action: 'use', on }); } catch (x) { flashHint(x.message); }
    refreshSetup();
  });
  const card = (id, name, on, write, read, about) => {
    const c = el('div', `m-card${on ? ' on' : ''}`), bars = el('div', 'm-bars'); c.dataset.engine = id;
    for (const [label, n, most] of [['Writes', write, 75], ['Reads', read, 970]]) { const b = el('div', 'm-bar'), f = el('div'); f.style.width = `${Math.round(n / most * 100)}%`; b.append(f); b.title = 'Words (tokens) a second, measured with Qwen 4 on an Arc B580'; bars.append(el('span', 'quiet', label), b, el('span', null, `${n} tok/s`)); }
    const foot = el('div', 'm-foot'), state = el('div', 'quiet small m-state'), act = el('div', 'm-act');
    foot.append(state, act); c.append(el('div', 'm-name', name), bars, el('div', 'quiet small m-text', about), foot); box.append(c);
    return { card: c, act, say: (...lines) => { for (const [t, cls] of lines) state.append(el('div', cls || null, t)); } };
  };
  const inUse = () => el('span', 'in-use', '\u2713 In use');

  const l = card('llama', 'llama.cpp', !works, 30, 200, 'The normal engine. Steady, and runs every model.');
  l.say([chosen && a.failed ? 'Stands in for ArcAngel' : works ? 'Ready if ArcAngel stops' : 'Installed with Oakbloom']);
  if (chosen) l.act.append(use('Use', 'btn-quiet', false)); else l.act.append(inUse());

  const r = card('arc', 'ArcAngel', works, 75, 970, 'New, and made only for Intel Arc cards. Runs Qwen 4. If it stops, llama.cpp finishes the answer.');
  if (!a.installed) {
    r.say(['Not installed'], [(a.missing || []).length ? 'About 6 GB, 10 minutes' : 'About 5 minutes']);
    const b = button('Add', 'btn-main', () => { runJob('/api/setup/arcangel', { action: 'add' }, 'Adding ArcAngel', null, b); arcBox = r.act.firstElementChild; });
    b.title = (a.missing || []).length ? 'Installs Intel\u2019s packages (Fedora asks for your password) and builds ArcAngel for your card' : 'Downloads ArcAngel and builds it for your card'; r.act.append(b);
    return;
  }
  if (!a.supported) r.say(['This computer cannot run it now', 'warn-text']);
  else if (chosen && a.failed) { r.say([/^ArcAngel/.test(a.failed) ? a.failed : `Stopped: ${a.failed}`, 'bad-text']); r.act.append(use('Try again', 'btn-main', true)); }
  else if (!chosen) { r.say(['Installed']); r.act.append(use('Use', 'btn-main', true)); }
  else { r.say([a.model ? (a.starting ? 'Starting\u2026' : a.running ? 'Running' : 'Starts with your next question') : 'Waits until you choose Qwen 4']); r.act.append(inUse()); }
  // 2.171: a newer version is made ready while this one stays in use.
  const n = works ? a.news : null;
  if (n) {
    const row = el('div', 'e-news small'); r.card.append(row);
    const add = label => { const b = button(label, 'btn-quiet', () => { runJob('/api/setup/arcangel', { action: 'add' }, 'Changing ArcAngel version', null, b); arcBox = row.querySelector('.inline-job'); }); row.append(b); };
    if (n.state === 'building') {
      const bar = el('div', 'ij-bar busy'); bar.append(el('div')); const box = el('div', 'inline-job'); box.append(el('span', 'ij-text', `New version: ${n.text || 'getting ready\u2026'}`), bar); row.append(box);
    } else {
      row.append(el('span', n.state === 'failed' || n.why ? 'warn-text' : 'quiet', n.state === 'ready' ? 'A new version is ready. It starts by itself the next time ArcAngel starts.'
        : n.state === 'failed' ? `The new version failed, so the earlier one is used again. ${n.why}` : n.why ? `The new version could not be made ready. ${n.why}` : n.password ? 'A new version needs more of Intel\u2019s packages, so Fedora asks for your password.' : 'A new version will be made ready soon.'));
      if (n.state === 'failed') add('Try the new one'); else if (n.why || n.password) add('Get it');
    }
    clearTimeout(drawArc.t);
    if (n.state === 'building') drawArc.t = setTimeout(async () => { if ($('setup').hidden || !setupInfo || jobAbort) return; try { setupInfo.arcangel = (await getJson('/api/setup/arcangel')).arcangel; drawArc(setupInfo); } catch { /* the next look at Setup */ } }, 2000);
  }
  const del = el('button', 'remove icon'); del.type = 'button'; del.title = 'Remove ArcAngel. Intel\u2019s packages stay, other programs may use them.';
  const idle = () => { del.classList.remove('confirm'); del.innerHTML = BIN; del.setAttribute('aria-label', 'Remove ArcAngel'); }; idle();   // BIN is a fixed icon
  del.addEventListener('click', async () => {
    if (!del.classList.contains('confirm')) { del.classList.add('confirm'); del.textContent = 'Remove ArcAngel?'; setTimeout(() => { if (del.isConnected && del.classList.contains('confirm') && !del.disabled) idle(); }, 4000); return; }
    del.disabled = true; del.textContent = 'Removing\u2026';
    try { await post({ action: 'remove' }); } catch (x) { flashHint(x.message); }
    refreshSetup();
  });
  r.act.append(del);
}

// The engine install keeps its progress in the engine card, even when the card is redrawn.
let engineBox = null;
function installEngine(body, title, anchor) {
  if (jobAbort) return;   // 2.180.1: the card said "Installing…" for good
  runJob('/api/setup/install-engine', body, title, null, anchor);
  // runJob put its progress box where the button was (synchronously), keep a handle on it.
  engineBox = document.querySelector('#engine-actions .inline-job');
  kv($('engine'), [['Engine', 'Installing…', 'warn']]);
  const foot = $('foot'); if (foot) { foot.className = 'foot'; foot.textContent = 'Installing the engine…'; }
}

// ---------- self-test ----------
const TEST_NAMES = { load: 'Loads and answers', tools: 'Uses tools (needed for web search)', long: 'Reads a long text (about 8,000 tokens)' };
$('run-test').addEventListener('click', async () => {
  const model = $('test-model').value;
  if (!model || jobAbort) return;
  const box = $('tests'); box.textContent = '';
  const rows = {};
  for (const k of Object.keys(TEST_NAMES)) {
    const r = el('div', 'test'); r.append(el('span', 'tick', '·'), el('span', 'tname', TEST_NAMES[k]), el('span', 'tres quiet', 'waiting'));
    rows[k] = r; box.append(r);
  }
  jobAbort = new AbortController();
  document.body.classList.add('setup-busy'); jobStarts();
  showJob(`Self-test of ${model}`, 'The first step also loads the model, which can take a while.', null);
  let failed = null;
  try {
    await stream('/api/setup/selftest', { model }, ev => {
      if (ev.type === 'status') showJob(`Self-test of ${model}`, ev.text, null);
      if (ev.type === 'error') failed = ev.message;
      if (ev.type !== 'test') return;
      const r = rows[ev.step]; if (!r) return;
      r.className = 'test ' + ev.status;
      r.querySelector('.tick').textContent = ev.status === 'done' ? '✓' : ev.status === 'failed' ? '✕' : '…';
      const extra = [ev.detail, ev.readSpeed ? `reading ${ev.readSpeed} tok/s` : '', ev.writeSpeed ? `writing ${ev.writeSpeed} tok/s` : ''].filter(Boolean).join(' · ');
      r.querySelector('.tres').textContent = ev.status === 'running' ? 'running…' : ev.status === 'failed' ? ev.error : extra;
    }, jobAbort.signal);
  } catch (e) { failed = jobAbort.signal.aborted ? 'Cancelled.' : e.message; }
  jobAbort = null;
  document.body.classList.remove('setup-busy');
  const bad = box.querySelectorAll('.test.failed').length;
  jobEnds(failed ? `The self-test stopped: ${failed}` : bad ? 'The self-test found a problem: see Setup → Model.' : 'Self-test passed.');
  if (failed) showJob('Self-test stopped', failed, null, true);
  else if (bad) showJob('Self-test finished with problems', 'See the steps below. A crash on the long text usually means the graphics driver needs safer settings.', null, true);
  else { showJob('Self-test passed', `${model} is ready to use.`, 1); setTimeout(() => { if (!jobAbort) $('setup-job').hidden = true; }, 5000); }
});

// First run: a welcome screen with one button that sets everything up (engine, the model that suits this
// computer, and if wanted the natural voice and a small listening model), instead of the Setup page.
// Shown once for a new Oakbloom (no chats yet), even when the engine and models are already on the computer
// (from the Llama app or an earlier install): then the guide only does what is missing.
// 2.30.1: also shown, with chats or not, whenever the engine is not installed (a fresh install that kept its chats,
// or after the engine was removed), so the first start leads straight into installing it.
window.oakbloomFirstRun = async () => {
  const fresh = !state.settings.welcomed && !(state.chats && state.chats.length);
  try {
    const s = await getJson('/api/setup');
    const eng = s.engine || {};
    if ((s.platform === 'win32' || s.platform === 'linux') && (fresh || eng.installed === false)) { wl.pics = await getJson('/api/pictures').catch(() => null); showWelcome(s); }
  } catch { /* stay in chat */ }
};
if (GNOMEWIN) {   // 2.145.1: the window's header bar leaves out its buttons while the guide covers the page
  const tell = () => sayToWindow('welcome:' + ($('welcome').hidden ? 'off' : 'on'));
  new MutationObserver(tell).observe($('welcome'), { attributes: true, attributeFilter: ['hidden'] }); tell();
}
const markWelcomed = () => { state.settings.welcomed = true; api('/api/settings', { method: 'PUT', body: JSON.stringify({ welcomed: true }) }).catch(() => {}); };

const wl = { s: null, pics: null, pick: null, tiny: null, abort: null, running: false };
// 2.34.1: pictures are offered (not ticked) only where they work well: a graphics card with 6 GB or more, 16 GB memory,
// no Smart App Control (it blocks the unsigned picture engine), and room on the disk next to the chat model.
// Everyone else finds them under Setup → Pictures, video & music. Returns the bytes to download, or 0 for "do not offer".
function welcomePicturesBytes() {
  const h = (wl.s && wl.s.hardware) || {}, p = wl.pics, m = p && p.models.find(x => x.id === 'zimage');
  if (!m || m.installed || !p.supported || p.smartAppControl === 'on') return 0;
  if (!h.gpu || h.gpu.vram < 5.5 * GB || h.ram < 15 * GB) return 0;         // sold as 6 and 16 GB
  if (h.freeDisk && h.freeDisk < m.toDownload + (wl.pick && !wl.pick.installed ? wl.pick.bytes || 0 : 0) + 5 * GB) return 0;
  return m.toDownload;
}
function showWelcome(s) {
  wl.s = s; setupInfo = s;
  const h = s.hardware || {};
  wl.pick = (s.alts || []).find(a => a.auto) || s.model || null;   // this computer's own model (setup.autoFor)
  wl.tiny = s.listener || null;   // listening (whisper.cpp, 2.81)
  // 2.218: an Nvidia card without its driver: say so before the small model is downloaded, and how to get the card going.
  const waits = !h.error && h.waits;
  gpuHelp($('wl-card'), waits, async () => {
    const was = JSON.stringify(waits); let n; try { n = await getJson('/api/setup?again'); } catch { return true; }
    if (wl.running) return false;
    const same = JSON.stringify((n.hardware || {}).waits || null) === was; if (!same) showWelcome(n); return same;
  });
  $('wl-go').hidden = false; $('wl-voice-row').hidden = false;
  $('wl-go').textContent = waits ? 'Go on without the card' : wl.pick && wl.pick.kept ? 'Continue' : 'Get started';
  $('wl-go').className = waits ? 'btn-quiet wl-go' : 'btn-main wl-go';
  if (voiceChoice() === '0') $('wl-voice').checked = false;
  const nvidia = ((h.gpus || []).concat(h.gpu ? [h.gpu] : [])).some(g => g && g.vendor === 'nvidia');
  const plan = $('wl-plan'); plan.textContent = '';
  const row = (k, v) => { const r = el('div', 'row'); r.append(el('span', 'k', k), el('span', 'v', v)); plan.append(r); return r; };
  if (!h.error && wl.pick && wl.pick.fits === false) {
    // 2.71: Oakbloom runs one model; on a computer without room for it, say so instead of offering a smaller one.
    row('This computer', `${cardText(h.gpu)} · ${fmtGB(h.ram)} memory`);
    row('AI model', `${wl.pick.name} ${wl.pick.quant} needs ${wl.pick.needs}.`);
    $('wl-voice-row').hidden = true; $('wl-pics-row').hidden = true; $('wl-go').hidden = true;
    $('wl-foot').textContent = 'This computer is too small for Oakbloom\'s model.';
  } else if (h.error || !wl.pick) {
    row('This computer', h.error ? `Could not be checked (${h.error})` : 'Could not be checked');
    $('wl-voice-row').hidden = true; $('wl-pics-row').hidden = true; $('wl-go').hidden = true;
    $('wl-foot').textContent = 'Use "I\'ll set it up myself" to set it up under Setup.';
  } else {
    row('This computer', `${cardText(h.gpu)} · ${fmtGB(h.ram)} memory`);
    row('AI model', `${wl.pick.name.replace(/ E?\d+B\S*$/, '')}${wl.pick.vision ? ', sees images' : ''} · ${wl.pick.installed ? 'downloaded' : fmtGB(wl.pick.bytes)}`).title = `${wl.pick.name} ${wl.pick.quant}`;
    row('Engine', LINUX ? 'llama.cpp, the official build from llama.app' : `llama.cpp, signed by Hugging Face${nvidia ? ' + Nvidia CUDA (about 3 GB; Windows asks once)' : ''}`);
    updateWelcomeSizes();
  }
  $('welcome').hidden = false;
  if (waits) $('welcome').scrollTop = 0; else $('wl-go').focus();   // the steps are read from the top
}
const voiceChoice = v => { try { if (v !== undefined) localStorage.setItem('oak-welcome-voice', v); return localStorage.getItem('oak-welcome-voice'); } catch { return null; } };   // 2.218: a guide that goes on asks for what was chosen
function welcomeVoiceBytes() {
  let b = voiceState.installed ? 0 : 1.6 * GB;                         // the natural voice (LFM3-Audio)
  if (wl.tiny && !wl.tiny.installed) b += wl.tiny.bytes || 0;   // listening
  return b;
}
function updateWelcomeSizes() {
  const extra = welcomeVoiceBytes();
  $('wl-voice-text').textContent = `Speak instead of typing, and hear answers read aloud with a natural voice. ${extra ? `About ${fmtGB(extra)} more.` : 'Already downloaded.'}`;
  const pics = welcomePicturesBytes();
  $('wl-pics-row').hidden = !pics;
  if (!pics) $('wl-pics').checked = false;
  $('wl-pics-text').textContent = `Ask for a picture in a chat, and it is drawn on this computer. About ${fmtGB(pics)} more. You can also add this later.`;
  const kept = wl.pick.installed ? 0 : wl.pick.kept || 0, eng = wl.s.engine || {}, hw = wl.s.hardware || {};
  // 2.218: Nvidia CUDA (Windows) counts too: 3 GB to download, and about as much again twice while it is unpacked.
  const cuda = !LINUX && !eng.external && !eng.cuda && (hw.gpus || []).concat(hw.gpu || []).some(g => g && g.vendor === 'nvidia') ? 3 * GB : 0;
  const total = (wl.pick.installed ? 0 : (wl.pick.bytes || 0) - kept) + ($('wl-voice').checked ? extra : 0) + ($('wl-pics').checked ? pics : 0) + cuda;
  const free = hw.freeDisk;
  // Time at a typical 100 Mbit/s connection, so a 35 GB download does not come as a surprise.
  const mins = Math.max(1, Math.round(total * 8 / 100e6 / 60));
  if (!total) $('wl-foot').textContent = 'Everything is already downloaded.';
  else $('wl-foot').textContent = `${kept ? `Goes on where it stopped: ${fmtGB(kept)} is already here, about ${fmtGB(total)} left` : `Downloads about ${fmtGB(total)}`}` + (free ? ` (${fmtGB(free)} free ${diskWhere(wl.s.hardware)})` : '') +
    ` · about ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`} at 100 Mbit/s`;
  $('wl-disk').hidden = !total || wl.running;
  const room = total + 2 * GB + (hw.modelDisk ? -cuda : 2 * cuda);   // with the models on another disk, CUDA is not on that one
  $('wl-go').disabled = !!(free && room > free);
  if ($('wl-go').disabled) $('wl-foot').textContent = `Not enough room on the disk: Oakbloom needs about ${fmtGB(room)}, and ${fmtGB(free)} is free ${diskWhere(hw)}. Make room there, or save the models on another disk.`;
}
$('wl-voice').addEventListener('change', () => { voiceChoice($('wl-voice').checked ? '1' : '0'); if (wl.pick) updateWelcomeSizes(); });
$('wl-pics').addEventListener('change', () => { if (wl.pick) updateWelcomeSizes(); });
$('wl-self').addEventListener('click', () => {
  if (wl.running) { if (wl.abort) wl.abort.abort(); return; }
  markWelcomed(); $('welcome').hidden = true; openSetup('models');
});
$('wl-go').addEventListener('click', () => { if (wl.done) return closeWelcome(); if (!wl.running) runWelcome(); });
function closeWelcome() {
  markWelcomed(); $('welcome').hidden = true;
  getJson('/api/settings').then(st => { state.settings = st; }).catch(() => {}).finally(() => { loadModels(); refreshVoiceState(); input.focus(); });
}

async function runWelcome() {
  wl.running = true; wl.abort = new AbortController(); $('wl-disk').hidden = $('wl-card').hidden = true;
  const signal = wl.abort.signal;
  $('wl-voice').disabled = true; $('wl-pics').disabled = true; $('wl-go').disabled = true; $('wl-go').textContent = 'Setting up…';
  $('wl-self').textContent = 'Cancel'; $('wl-msg').hidden = true;
  const box = $('wl-steps'); box.hidden = false; box.textContent = '';
  // Fresh state, so a retry skips what is already done.
  let s = wl.s;
  try { s = await getJson('/api/setup'); wl.s = s; wl.pick = (s.alts || []).find(a => a.auto) || s.model || wl.pick; wl.tiny = s.listener || wl.tiny; } catch {}
  const eng = s.engine || {};
  const steps = [];
  const h = s.hardware || {}, slow = LINUX && !h.waits && h.gpu && h.gpu.vendor === 'nvidia' && eng.cudaBuild === false;   // 2.218: chosen before the driver was there
  $('wl-foot').textContent = 'Keep this window open and the computer awake. If you close it, the download waits and goes on the next time you open Oakbloom.';
  if (eng.installing) steps.push({ title: 'Install the engine', wait: true });   // the window was closed and opened again in the middle of it
  else if (!eng.installed || !eng.verified || slow) steps.push({ title: 'Install the engine', url: '/api/setup/install-engine', body: {} });
  else if (!s.llamaRunning) steps.push({ title: 'Start the engine', url: '/api/setup/start-engine', body: {} });
  if (!wl.pick.installed) steps.push({ title: `Download ${wl.pick.name} (${wl.pick.quant})`, url: '/api/setup/model', body: { id: wl.pick.id } });
  if ($('wl-voice').checked) {
    if (wl.tiny && !wl.tiny.installed) steps.push({ title: 'Set up listening (whisper.cpp)', url: '/api/listen/install', body: {} });
    steps.push({ title: 'Download the natural voice', url: '/api/voice/install', body: {} });
  }
  // Last, and optional: if it fails (a blocked engine, for example), the chat is ready all the same.
  if ($('wl-pics').checked) steps.push({ title: 'Download the picture model (Z-Image Turbo)', url: '/api/pictures/install', body: { id: 'zimage' }, optional: true });
  for (const st of steps) {
    const r = el('div', 'wl-step'); const ic = el('span', 'ic'); const t = el('div');
    st.sub = el('div', 'sub', 'Waiting'); st.bar = el('div', 'bar'); st.bar.append(el('div')); st.bar.hidden = true;
    t.append(el('div', null, st.title), st.sub, st.bar); r.append(ic, t); box.append(r); st.row = r; st.ic = ic;
  }
  let failed = null, noPics = false;
  for (const st of steps) {
    st.row.className = 'wl-step run'; st.sub.textContent = 'Starting…';
    const left = timeLeft(); let lastText = 'Starting…', lastFrac = null, lastAt = Date.now();
    const tick = setInterval(() => {
      if (lastFrac != null) return;
      const t = Math.round((Date.now() - lastAt) / 1000);
      st.sub.textContent = lastText + (t >= 10 ? ` (${t >= 60 ? `${Math.floor(t / 60)} min ${t % 60} s` : `${t} s`})` : '');
    }, 1000);
    let err = null;
    try {
      if (st.wait) {
        lastText = 'Installing in the background…';
        while (((await getJson('/api/setup')).engine || {}).installing) { if (signal.aborted) throw new Error('Cancelled.'); await new Promise(r => setTimeout(r, 1500)); }
      } else await stream(st.url, st.body, ev => {
        if (ev.type === 'status') { lastText = ev.text; lastFrac = null; lastAt = Date.now(); st.sub.textContent = ev.text; st.bar.hidden = true; }
        if (ev.type === 'progress' && ev.total) {
          lastFrac = ev.done / ev.total;
          st.sub.textContent = `${Math.round(lastFrac * 100)}% · ${fmtGB(ev.done)} of ${fmtGB(ev.total)}${left(ev)}`;
          st.bar.hidden = false; st.bar.firstChild.style.width = `${Math.max(2, Math.round(lastFrac * 100))}%`;
        }
        if (ev.type === 'error') err = ev.message;
      }, signal);
    } catch (e) { err = signal.aborted ? 'Cancelled.' : e.message; }
    clearInterval(tick);
    if (err) { st.row.className = 'wl-step fail'; st.ic.textContent = '!'; st.sub.textContent = err; st.bar.hidden = true; if (st.optional && !signal.aborted) { noPics = true; continue; } failed = err; break; }
    st.row.className = 'wl-step done'; st.ic.textContent = '✓'; st.sub.textContent = 'Done'; st.bar.hidden = true;
  }
  wl.running = false; wl.abort = null;
  $('wl-self').textContent = "I'll set it up myself"; $('wl-go').disabled = false;
  const msg = $('wl-msg'); msg.hidden = false;
  if (failed) {
    msg.className = 'wl-msg'; msg.textContent = failed === 'Cancelled.' ? 'Stopped. Click "Try again" to continue where it stopped.' : `Something went wrong: ${failed} Click "Try again" to continue where it stopped, or set it up yourself.`;
    $('wl-go').textContent = 'Try again'; $('wl-voice').disabled = false; $('wl-pics').disabled = false;
    return;
  }
  wl.done = true;
  state.settings.model = wl.pick.id;
  msg.className = 'wl-msg ok';
  msg.textContent = $('wl-voice').checked ? 'All set! Type a question, or click the microphone (or the talk button next to it) and just talk.' : 'All set! Ask your first question.';
  if (noPics) msg.textContent += ' The picture model was not installed; you can try again under "Setup" → Pictures, video & music.';
  else if ($('wl-pics').checked) msg.textContent += ' For a picture, just ask for one in a chat.';
  $('wl-go').textContent = 'Start chatting'; $('wl-self').hidden = true; $('wl-foot').textContent = 'You can change the voice, pictures and more later under "Setup" (bottom left).';
  $('wl-go').focus();
}

// ---------- coding workspace ----------
let wsLinux = false;
async function refreshWorkspace(win, fresh = true, linux = wsLinux) {
  wsLinux = linux;
  const box = $('wsinfo'), act = $('ws-actions'), lbox = $('lightinfo'), lact = $('light-actions'), choice = $('ws-choice');
  box.textContent = ''; act.textContent = ''; lbox.textContent = ''; lact.textContent = ''; choice.hidden = true; choice.textContent = '';
  if (!win) { lact.append(el('span', 'quiet', 'The workspace needs Windows or Linux.')); return; }
  // 2.75: on Linux the Full workspace is the standard one (a Podman container, nothing to install on Fedora).
  document.body.classList.toggle('ws-linux', linux);
  if (linux && !$('full-ws').dataset.moved) {
    // Full first (it is the one the model uses), then the light workspace as the fallback without Podman.
    const card = $('full-ws').closest('.card'), intro = card.querySelector('p');
    card.insertBefore($('full-ws'), intro);
    $('full-ws').dataset.moved = '1';
    intro.textContent = 'Without the Full workspace (no Podman), the model uses this lighter one: Python and JavaScript in the same folder, without a terminal.';
    const fold = document.getElementById('folders-about'); if (fold) fold.textContent = fold.textContent.replace('Documents\\Projects', 'Documents/Projects');
  }
  if (linux) {
    $('full-ws-title').textContent = 'Full workspace (standard on Linux)';
    $('full-ws-about').textContent = 'A sealed Linux container (Podman) with a terminal, git, npm and pip. It sees only the workspace folder and, read-only, your Parts folder: none of your other files, and no administrator rights inside. Set up by itself, no restart.';
  }
  kv(lbox, [['Workspace', 'Checking…']]);
  kv(box, [['Status', linux ? 'Checking…' : 'Checking… (this starts the Linux computer, a few seconds)']]);
  loadPcCard();                                          // 2.174
  const all = await loadWorkspace(fresh);
  if (!all) { kv(lbox, [['Workspace', 'Could not check', 'bad']]); box.textContent = ''; return; }
  renderLight(all);
  renderChoice(all);
  const st = all.full;
  renderFull(st, box, act);
  if (st && (st.distro || linux)) $('full-ws').open = true;       // show it to people who already have it (and always on Linux)
}

// The light workspace: ready by itself; shows the folder and what runs there.
function renderLight(all) {
  const l = all.light, lbox = $('lightinfo'), lact = $('light-actions');
  lbox.textContent = ''; lact.textContent = '';
  const inUse = all.kind === 'light';
  if (l.ready) {
    kv(lbox, [
      ['Workspace', `Ready${inUse ? ' · in use' : ''} (${l.files} file${l.files === 1 ? '' : 's'})`, 'good'],
      ['Folder', l.folder || ''],
      ['Runs', `Python ${l.python} (numpy, pandas, matplotlib and more) and JavaScript`],
      ...(l.packages ? [['Without internet', l.packages.have === l.packages.of ? 'numpy, pandas, matplotlib, scipy, sympy and Pillow are ready'
        : l.packages.busy ? `Fetching the usual Python packages (${l.packages.have} of ${l.packages.of})…` : 'The usual Python packages are fetched at the next start']] : []),
    ]);
    lact.append(button('Open workspace folder', 'btn-quiet', e => openWorkspace(e.currentTarget, 'light')));
  } else {
    kv(lbox, [['Workspace', l.settingUp ? 'Setting up…' : 'Not set up yet', l.settingUp ? '' : 'bad']]);
    lact.append(button('Set up the workspace', 'btn-main', e => runJob('/api/workspace/setup-light', {}, 'Setting up the coding workspace', () => refreshWorkspace(true), e.currentTarget)));
    lact.append(el('span', 'quiet small', 'Downloads Python (about 6.5 MB, once). No administrator rights needed.'));
  }
}

// When both are ready, the user picks which one the model uses.
function renderChoice(all) {
  const choice = $('ws-choice');
  choice.textContent = '';
  if (!(all.light.ready && all.full && all.full.distro && all.full.sealed)) { choice.hidden = true; return; }
  choice.hidden = false;
  choice.append(el('span', 'quiet small', 'The model uses:'));
  const seg = el('div', 'm-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Workspace the model uses'); choice.append(seg);
  for (const [kind, text] of [['light', 'Workspace'], ['full', 'Full workspace']]) {
    const b = button(all.kind === kind ? `\u2713 ${text}` : text, all.kind === kind ? 'on' : '', async () => {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ workspaceKind: kind }) });
      refreshWorkspace(true, false);
    });
    b.setAttribute('aria-pressed', String(all.kind === kind));
    seg.append(b);
  }
}

function renderFull(st, box, act) {
  box.textContent = ''; act.textContent = '';
  if (!st) { kv(box, [['Status', 'Could not check', 'bad']]); return; }
  if (st.runtime === 'podman' && !st.wsl) {
    kv(box, [['Podman', 'Not installed', 'bad']]);
    act.append(el('span', 'quiet small', 'Fedora Workstation comes with Podman. On other systems install it (for example: sudo dnf install podman), then click Check again.'));
    act.append(button('Check again', 'btn-quiet', () => refreshWorkspace(true)));
    return;
  }
  if (st.runtime === 'podman' && !st.distro) {
    kv(box, [['Podman', 'Installed', 'good'], ['Workspace', 'Not created yet', 'bad']]);
    act.append(button('Create workspace', 'btn-main', e => runJob('/api/workspace/create', {}, 'Creating the coding workspace', () => refreshWorkspace(true), e.currentTarget)));
    act.append(el('span', 'quiet small', 'Downloads a small Linux system (about 150 MB, once) and seals it. No administrator rights needed.'));
    return;
  }
  if (st.virtualizationOff) {
    kv(box, [['WSL', st.wsl ? 'Installed' : 'Not installed', st.wsl ? 'good' : 'bad'], ['Virtualization', 'Switched off in this computer\u2019s BIOS/UEFI', 'bad']]);
    act.append(el('span', 'quiet small', 'WSL needs it. Restart, open the BIOS/UEFI settings (often F10, F2 or Del right after switching on) and turn on "Virtualization Technology" (Intel VT-x or AMD SVM). Then come back here.'));
    act.append(button('Check again', 'btn-quiet', () => refreshWorkspace(true)));
    return;
  }
  if (st.restartPending && !st.distro) {
    kv(box, [['WSL', 'Installed. Restart Windows to finish.', 'warn']]);
    act.append(el('span', 'quiet small', 'After the restart, open Setup again and click "Create workspace".'));
    act.append(button(st.wsl ? 'Try anyway' : 'Install WSL again', 'btn-quiet', e => runJob(st.wsl ? '/api/workspace/create' : '/api/workspace/install-wsl', {}, st.wsl ? 'Creating the coding workspace' : 'Installing WSL', () => refreshWorkspace(true), e.currentTarget)));
    return;
  }
  if (!st.wsl) {
    kv(box, [['WSL', 'Not installed', 'bad']]);
    act.append(button('Install WSL', 'btn-main', e => runJob('/api/workspace/install-wsl', {}, 'Installing WSL', () => refreshWorkspace(true), e.currentTarget)));
    act.append(el('span', 'quiet small', 'Needs administrator permission once. Some PCs also need a restart.'));
    return;
  }
  if (!st.distro) {
    kv(box, [['WSL', 'Installed', 'good'], ['Workspace', 'Not created yet', 'bad']]);
    act.append(button('Create workspace', 'btn-main', e => runJob('/api/workspace/create', {}, 'Creating the coding workspace', () => refreshWorkspace(true), e.currentTarget)));
    act.append(el('span', 'quiet small', 'Downloads a small Linux system (about 400 MB, once) and seals it.'));
    return;
  }
  const seal = st.sealed ? (st.runtime === 'podman' ? 'Sealed: only the workspace folder, no admin rights' : 'Sealed: no Windows drives, no Windows programs, no admin rights')
    : `Not fully sealed (drives ${st.drives}, programs ${st.programs}, admin ${st.admin}). Oakbloom will not use it.`;
  kv(box, [
    ['Workspace', st.ok ? `Ready (${st.files} file${st.files === 1 ? '' : 's'} in ~/Workspace)` : `Problem: ${st.error || 'unknown'}`, st.ok ? 'good' : 'bad'],
    ...(st.runtime === 'podman' && st.windowsPath ? [['Folder', st.windowsPath]] : []),
    ['Seal', seal, st.sealed ? 'good' : 'bad'],
    ['Tools', [`Python ${st.python || '?'}`, st.uv ? 'uv' : 'uv missing', st.git ? `git ${st.git}` : 'git missing', st.node ? `Node.js ${st.node}` : st.internet ? 'Node.js is being installed' : 'Node.js missing'].join(', ')],
    ['Internet', st.internet ? 'Yes (for installing packages)' : 'No', st.internet ? '' : 'bad'],
  ]);
  act.append(button('Open workspace folder', 'btn-quiet', e => openWorkspace(e.currentTarget, 'full')));
  if (!st.sealed) act.append(button('Seal it again', 'btn-main', e => runJob('/api/workspace/create', {}, 'Sealing the workspace', () => refreshWorkspace(true), e.currentTarget)));
}

// ---------- 6. memory ----------
async function refreshMemory() {
  let m;
  try { m = await getJson('/api/memory'); } catch (e) { $('mem-list').textContent = e.message; return; }
  $('mem-on').checked = m.on;
  getJson('/api/settings').then(st => { $('chat-search').checked = st.chatSearch !== false; $('build-pictures').checked = st.buildPictures !== false; showOwnInstr(st.instructions || ''); }).catch(() => {});
  const box = $('mem-list'); box.textContent = '';
  box.classList.toggle('off', !m.on);
  if (!m.items.length) box.append(el('p', 'quiet small', m.on ? 'Nothing saved yet. Tell the model something about yourself, or say "remember that…".' : 'Memory is off: the model neither reads nor saves facts.'));
  for (const it of m.items) {
    const row = el('div', 'mem-row');
    const text = el('div', 'mem-text', it.text);
    const when = el('span', 'quiet small', new Date(it.updated || it.created).toLocaleDateString());
    const edit = el('button', 'btn-quiet small-btn', 'Edit'); edit.type = 'button';
    const del = el('button', 'btn-quiet small-btn', 'Delete'); del.type = 'button';
    edit.addEventListener('click', () => {
      const input = el('input', 'mem-edit'); input.value = it.text; input.maxLength = 300;
      const save = el('button', 'btn-main small-btn', 'Save'); save.type = 'button';
      const done = async () => {
        const v = input.value.trim();
        if (v && v !== it.text) await getJson(`/api/memory/${it.id}`, { method: 'PUT', body: JSON.stringify({ text: v }) }).catch(e => flashHint(e.message));
        refreshMemory();
      };
      save.addEventListener('click', done);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') done(); if (e.key === 'Escape') refreshMemory(); });
      text.replaceWith(input); edit.replaceWith(save); input.focus();
    });
    del.addEventListener('click', async () => {
      if (!del.classList.contains('confirm')) { del.classList.add('confirm'); del.textContent = 'Delete?'; setTimeout(() => { del.classList.remove('confirm'); del.textContent = 'Delete'; }, 3000); return; }
      await api(`/api/memory/${it.id}`, { method: 'DELETE' }); refreshMemory();
    });
    row.append(text, when, edit, del);
    box.append(row);
  }
  // 2.127: a fact can be written here too, not only said in a chat.
  if (m.on) {
    const row = el('form', 'mem-row mem-add'), inp = el('input', 'mem-edit'), add = el('button', 'btn-quiet small-btn', 'Add'); add.type = 'submit';
    inp.maxLength = 300; inp.placeholder = 'Add a fact, for example: Works as an electrician in Östersund'; inp.setAttribute('aria-label', 'Add a fact');
    row.addEventListener('submit', async e => {
      e.preventDefault(); const v = inp.value.trim(); if (!v) return inp.focus();
      try { await getJson('/api/memory', { method: 'POST', body: JSON.stringify({ text: v }) }); await refreshMemory(); document.querySelector('.mem-add input').focus(); } catch (x) { flashHint(x.message); }
    });
    row.append(inp, add); box.append(row);
  }
  const acts = $('mem-actions'); acts.textContent = '';
  // Backup: Export saves the facts as a file you keep; Import adds the facts from such a file (skips ones already there).
  if (m.items.length) acts.append(button('Export…', 'btn-quiet', () => {
    const blob = new Blob([JSON.stringify({ app: 'Oakbloom AI', kind: 'memory', exported: new Date().toISOString(), items: m.items.map(i => ({ text: i.text, created: i.created })) }, null, 2)], { type: 'application/json' });
    const a = el('a'); a.href = URL.createObjectURL(blob); a.download = `Oakbloom memory ${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    flashHint(`Saved ${m.items.length} facts to your Downloads folder.`);
  }));
  const pickFile = el('input'); pickFile.type = 'file'; pickFile.accept = '.json,application/json'; pickFile.hidden = true;
  pickFile.addEventListener('change', async () => {
    const f = pickFile.files[0]; if (!f) return;
    let data; try { data = JSON.parse(await f.text()); } catch { flashHint('That file is not an Oakbloom memory file.'); return; }
    try {
      const r = await getJson('/api/memory/import', { method: 'POST', body: JSON.stringify(data) });
      flashHint(`Imported ${r.added} fact${r.added === 1 ? '' : 's'}` + (r.existed ? `; ${r.existed} were already there` : '') + (r.full ? `; ${r.full} did not fit (memory is full)` : '') + '.');
    } catch (e) { flashHint(e.message); }
    refreshMemory();
  });
  acts.append(button('Import…', 'btn-quiet', () => pickFile.click()), pickFile);
  if (m.items.length) {
    const all = el('button', 'btn-quiet', 'Forget everything'); all.type = 'button';
    all.addEventListener('click', async () => {
      if (!all.classList.contains('confirm')) { all.classList.add('confirm'); all.textContent = `Delete all ${m.items.length} facts?`; setTimeout(() => { all.classList.remove('confirm'); all.textContent = 'Forget everything'; }, 4000); return; }
      await api('/api/memory', { method: 'DELETE' }); refreshMemory();
    });
    acts.append(all);
  }
}
// Your instructions (2.33): the Save button is live only when there is something to save; text not saved yet is kept.
let ownSaved = null;
function showOwnInstr(text) {
  const box = $('own-instr');
  if (ownSaved === null || box.value === ownSaved) box.value = text;
  ownSaved = text; ownInstrState();
}
function ownInstrState() { const changed = $('own-instr').value.trim() !== (ownSaved || ''); $('own-instr-save').disabled = !changed; if (changed) $('own-instr-note').textContent = ''; }
$('own-instr').addEventListener('input', ownInstrState);
$('own-instr-save').addEventListener('click', async () => {
  const b = $('own-instr-save'), note = $('own-instr-note');
  b.disabled = true; b.textContent = 'Saving…'; note.textContent = '';
  try {
    const st = await getJson('/api/settings', { method: 'PUT', body: JSON.stringify({ instructions: $('own-instr').value }) });
    ownSaved = st.instructions || ''; note.textContent = ownSaved ? 'Saved. Used from your next message on.' : 'Saved. No instructions are used.';
  } catch (e) { note.textContent = `Not saved: ${e.message}`; }
  b.textContent = 'Save'; $('own-instr-save').disabled = $('own-instr').value.trim() === ownSaved;
});
$('build-pictures').addEventListener('change', () => api('/api/settings', { method: 'PUT', body: JSON.stringify({ buildPictures: $('build-pictures').checked }) }));
$('chat-search').addEventListener('change', () => api('/api/settings', { method: 'PUT', body: JSON.stringify({ chatSearch: $('chat-search').checked }) }));
$('mem-on').addEventListener('change', async () => {
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ memory: $('mem-on').checked }) });
  refreshMemory();
});

// ---------- pictures (2.34) ----------
async function refreshPictures() {
  const box = $('pic-models'), films = $('video-models'), notes = $('pic-notes');
  let p; try { p = await getJson('/api/pictures'); } catch (e) { box.textContent = films.textContent = ''; $('video-card').hidden = true; notes.textContent = e.message; return; }
  notes.textContent = ''; box.textContent = films.textContent = '';
  const note = (t, cls) => notes.append(el('p', 'small pic-note' + (cls ? ' ' + cls : ''), t));
  const any = p.models.some(m => m.installed), anyPic = p.models.some(m => m.installed && !m.video);
  $('pic-engine-card').hidden = !anyPic; $('video-card').hidden = !p.supported;
  if (!p.supported) { note('Making pictures needs Windows or Linux on an ordinary (x64) computer for now.', 'warn-text'); return; }
  if (p.smartAppControl === 'on') note('Smart App Control is on and blocks the picture engine, because it is not signed. To make pictures, ' + SAC_OFF + (any ? '' : ' Oakbloom tries the engine first and downloads the large models only if it runs.'), 'warn-text');
  const hw = setupInfo && setupInfo.hardware;
  if (!any && hw && !hw.error && (!hw.gpu || hw.gpu.builtIn)) note('This computer has no separate graphics card. Pictures may take several minutes each.', 'warn-text');
  if (!any && hw && hw.ram && hw.ram < 12 * GB) note('This computer has little memory for picture models (16 GB or more is best).', 'warn-text');
  for (const [list, to] of [[p.models.filter(m => !m.video), box], [p.models.filter(m => m.video), films]]) for (const m of list)
    to.append(mediaCard(m, fastestOf(list), { url: '/api/pictures', choice: m.video, first: m.id === 'zimage' && !anyPic }, () => refreshPictures()));
  if (!anyPic) return;
  const t = p.tuned;
  kv($('pic-engine'), t ? [
    ['Runs on', t.device === 'cpu' ? 'The processor (slow)' : t.name, t.device === 'cpu' ? 'warn' : 'good'],
    ['Settings', `Fastest ones found on ${new Date(t.at).toLocaleDateString('sv-SE')}`],
  ] : [['Settings', 'Not tested yet', 'warn']]);
  if (t && t.note) $('pic-engine').append(el('div', 'k', ''), el('div', 'v small', t.note));
  const acts = $('pic-actions'); acts.textContent = '';
  acts.append(button(t ? 'Test again' : 'Test now', 'btn-quiet', e => runJob('/api/pictures/tune', {}, 'Finding the best picture settings', () => refreshPictures(), e.currentTarget)),
    el('span', 'quiet small', 'Finds the fastest settings for this computer. Useful after a new graphics card or driver.'));
}
// Video needs much more of the computer than pictures: says what is missing, or '' when it is enough (or not known).
function tooSmallFor(needs, hw) {
  if (!hw || hw.error) return '';
  const card = hw.gpu ? hw.gpu.vram : 0, less = [];
  if (hw.ram && hw.ram < needs.ram) less.push(`${Math.round(hw.ram / GB)} GB of memory`);
  if (!hw.gpu || (card || hw.gpu.builtIn) && card < needs.vram) less.push(hw.gpu && !hw.gpu.builtIn ? `a graphics card with ${Math.round(card / GB)} GB` : 'no separate graphics card');
  return less.length ? `Needs ${needs.say} of memory and a graphics card with 12 GB. This computer has ${less.join(' and ')}.` : '';
}
const picTime = s => (s < 90 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);

// ---------- music (see core/lib/music.js) ----------
async function refreshMusic() {
  const box = $('music-models'), notes = $('music-notes');
  let s; try { s = await getJson('/api/music'); } catch (e) { box.textContent = ''; notes.textContent = e.message; return; }
  notes.textContent = ''; box.textContent = '';
  const note = t => notes.append(el('p', 'small pic-note warn-text', t));
  if (!s.supported) { note('Making music needs Windows or Linux on an ordinary (x64) computer for now.'); return; }
  if (s.smartAppControl === 'on') note('Smart App Control is on and blocks the music program, because it is not signed. To make music, ' + SAC_OFF);
  const any = s.models.some(m => m.installed);
  for (const m of s.models) box.append(mediaCard(m, fastestOf(s.models), { url: '/api/music', choice: true, first: m.id === 'ace' && !any }, () => refreshMusic()));
}

// The foot of a card that stands alone: its state in one or two short lines; a longer explanation in one line across the card.
function footState(box, state, more, cls) { box.className = `small m-state ${cls || 'quiet'}`; box.replaceChildren(el('div', null, state), ...(more ? [el('div', null, more)] : [])); }

// ---------- 7. natural voice ----------
async function refreshVoiceCard() {
  const v = await refreshVoiceState();
  const status = $('voice-status'), acts = $('voice-actions');
  acts.textContent = '';
  if (!v.installed) {
    footState(status, 'Not downloaded', '1.5 GB');
    acts.append(button('Download', 'btn-quiet', e => runJob('/api/voice/install', {}, 'Setting up the natural voice', () => { refreshVoiceCard(); }, e.currentTarget)));
    return;
  }
  footState(status, v.running ? 'Running' : 'Downloaded', v.running ? '1.5 GB' : 'Starts when something is read aloud');
  const pick = el('select', 'voice-pick');
  for (const [val, label] of [['female', 'Female voice'], ['male', 'Male voice']]) { const o = new Option(label, val); pick.append(o); }
  pick.value = v.voice || 'female';
  pick.addEventListener('change', async () => {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ voice: pick.value }) });
    state.settings.voice = pick.value; voiceState.voice = pick.value;
  });
  // The test button says what is happening: starting the voice can take several seconds the first time.
  const test = button('Test', 'btn-quiet voice-test', e => {
    const b = e.currentTarget;
    const sv = /^sv/i.test(navigator.language) || (navigator.languages || []).some(l => /^sv/i.test(l));
    speak(sv ? 'Hej! Det här är Oakbloom som pratar, helt på din egen dator.' : 'Hi! This is Oakbloom speaking, entirely on your own computer.', b);
    clearInterval(b._poll);
    const show = () => {
      if (b.classList.contains('working')) b.textContent = voiceState.running ? 'Making the speech…' : 'Starting the voice…';
      else if (b.classList.contains('on')) b.textContent = 'Playing · click to stop';
      else { b.textContent = 'Test'; clearInterval(b._poll); }
    };
    show(); b._poll = setInterval(show, 200);
  });
  const remove = binButton('Delete 1.5 GB?', 'Delete the natural voice from the disk', async () => { stopSpeaking(); try { await ask('/api/voice/remove'); } finally { refreshVoiceCard(); } });
  acts.append(pick, test, readyMark(), remove);
}

// ---------- Voice → Your own voice (2.120: Chatterbox, see core/lib/speech.js) ----------
// English whatever the computer's language: Chatterbox says Swedish words less surely. The text is only for the user to read; it is not
// sent along with the recording.
const SPEECH_TEXT = 'Yesterday I went for a long walk by the lake. It was cold but sunny, and on the way home I bought some fresh bread. Now I am sitting at the kitchen table with a cup of coffee, thinking about what to do tomorrow.';
async function refreshSpeech() {
  let s; try { s = await getJson('/api/speech'); } catch (e) { $('speech-status').textContent = e.message; return; }
  voiceState.speech = s;
  const status = $('speech-status'), list = $('speech-voices'), acts = $('speech-actions');
  list.textContent = ''; acts.textContent = ''; $('speech-aloud-row').hidden = !s.installed || s.use === 'natural';
  if (!s.installed) $('speech-new').hidden = true;
  const sac = s.smartAppControl === 'on';
  const say = (state, more) => footState(status, state, more, sac ? 'warn-text' : 'quiet');
  if (!s.supported) { say('This needs Windows or Linux on an ordinary (x64) computer for now.'); return; }
  if (sac) say('Smart App Control is on and blocks the speech program, because it is not signed. To use it, ' + SAC_OFF);
  else if (!s.installed) {
    // 2.185: a library of the system that is missing (Fedora 45: OpenSSL 3)
    const lacks = (s.lacks || []).join(' and ');
    say(s.toDownload ? 'Not downloaded' : 'Almost ready', [s.toDownload ? fmtGB(s.toDownload) : '', lacks ? `${s.toDownload ? 'Also needs' : 'Needs'} ${lacks}, a small package this computer does not have.${s.asks ? ' Oakbloom adds it from Fedora, and you are asked for your password.' : ''}` : ''].filter(Boolean).join('. '));
  }
  else {
    const r = s.speed && s.speed.ratio;
    say('Downloaded', r ? `10 seconds of speech take about ${Math.max(1, Math.round(r * 10))} s to make here (${s.speed.card ? 'graphics card' : 'processor'})` : '1.2 GB');
  }
  if (!s.installed) {
    acts.append(button(s.toDownload ? 'Download' : 'Finish setup', 'btn-quiet', e => runJob('/api/speech/install', {}, 'Setting up your own voice', () => { refreshSpeech(); }, e.currentTarget)));
    return;
  }
  const change = async (what, body) => { const r = await api(`/api/speech/${what}`, { method: 'POST', body: JSON.stringify(body) }); if (!r.ok) flashHint((await r.json().catch(() => ({}))).error || 'That did not work.'); refreshSpeech(); };
  for (const v of s.voices.length ? [{ id: 'natural', name: 'Natural voice' }, ...s.voices] : []) {
    const own = v.id !== 'natural';
    const row = el('div', 'voice-row' + (v.id === s.use ? ' on' : ''));
    const label = el('div', 'voice-name'); label.append(el('span', '', v.name), el('span', 'quiet small', own ? 'Your recording' : 'Standard'));
    const test = button('Test', 'btn-quiet small-btn voice-test', e => {
      const b = e.currentTarget;
      speak('Hi! This is how I sound when I read a text aloud.', b, { voice: v.id });
      clearInterval(b._poll);
      const show = () => { const on = b.classList.contains('on'); b.textContent = b.classList.contains('working') ? 'Making…' : on ? 'Stop' : 'Test'; if (!on) clearInterval(b._poll); };
      show(); b._poll = setInterval(show, 200);
    });
    row.append(label);
    if (own) row.append(test);
    row.append(v.id === s.use ? inUseMark() : button('Use', 'btn-quiet small-btn', () => change('use', { id: v.id })));
    if (own) row.append(binButton('Delete it?', `Delete the voice ${v.name}`, () => { stopSpeaking(); return change('voice/remove', { id: v.id }); }));
    list.append(row);
  }
  $('speech-aloud').checked = s.aloud;
  if ($('speech-new').hidden) acts.append(button('Add a voice…', 'btn-quiet', () => { resetNewVoice(); $('speech-new').hidden = false; refreshSpeech(); $('sv-name').focus(); }));
  acts.append(readyMark(), binButton('Delete 1.2 GB? Your voices stay', 'Delete Chatterbox from the disk. Your voices stay.', () => { stopSpeaking(); return change('remove', {}); }));
}
$('speech-aloud').addEventListener('change', async () => { await api('/api/speech/aloud', { method: 'POST', body: JSON.stringify({ on: $('speech-aloud').checked }) }); refreshSpeech(); });

// A new voice: recorded here or from a file, cut to the speech in it, at most 20 seconds.
const newVoice = { rec: null, stream: null, chunks: [], timer: 0, wav: null };
const VOICE_RATE = 24000, VOICE_MAX = 20;
function newVoiceState(text = '', bad = false) { $('sv-state').textContent = text; $('sv-state').className = 'small' + (bad ? ' warn-text' : ''); $('sv-save').disabled = !(newVoice.wav && $('sv-name').value.trim() && $('sv-ok').checked); }
function stopNewVoice() { clearInterval(newVoice.timer); const r = newVoice.rec; newVoice.rec = null; if (r) { try { r.stop(); } catch { /* ended */ } } if (newVoice.stream) for (const t of newVoice.stream.getTracks()) t.stop(); newVoice.stream = null; $('sv-rec').textContent = newVoice.wav ? 'Record again' : 'Record'; $('sv-pick').disabled = false; }
function resetNewVoice() {
  newVoice.chunks = []; newVoice.wav = null; stopNewVoice();
  $('sv-name').value = ''; $('sv-ok').checked = false; $('sv-text').textContent = SPEECH_TEXT;
  const a = $('sv-play'); if (a.src) URL.revokeObjectURL(a.src); a.removeAttribute('src'); a.hidden = true; newVoiceState();
}
async function takeVoice(audio) {
  const frames = Math.ceil(audio.duration * VOICE_RATE), off = new OfflineAudioContext(1, Math.max(1, frames), VOICE_RATE), src = off.createBufferSource();
  src.buffer = audio; src.connect(off.destination); src.start();
  let pcm = trimSilence((await off.startRendering()).getChannelData(0), VOICE_RATE);
  if (!pcm || pcm.length < 4 * VOICE_RATE) throw new Error('There is too little speech in it. About 10 seconds is best.');
  pcm = pcm.slice(0, VOICE_MAX * VOICE_RATE);
  const top = pcm.reduce((m, x) => Math.max(m, Math.abs(x)), 0); for (let i = 0; i < pcm.length; i++) pcm[i] *= 0.9 / top;   // a quiet microphone gives a quiet voice
  newVoice.wav = wavBase64(pcm, VOICE_RATE);
  const a = $('sv-play'); if (a.src) URL.revokeObjectURL(a.src);
  a.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(newVoice.wav), c => c.charCodeAt(0))], { type: 'audio/wav' })); a.hidden = false;
  $('sv-rec').textContent = 'Record again'; newVoiceState(`${Math.round(pcm.length / VOICE_RATE)} seconds. Listen to it, then save.`);
}
const decodeSound = async buf => { const ctx = new AudioContext(); try { return await ctx.decodeAudioData(buf); } finally { ctx.close(); } };
$('sv-rec').addEventListener('click', async () => {
  if (newVoice.rec) { stopNewVoice(); return; }
  if (mic.rec || talk.on) { newVoiceState('The microphone is already in use.', true); return; }
  // Without the browser's noise filters: they make a voice sound thin, and the copy would too.
  try { newVoice.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } }); }
  catch (e) { newVoiceState(e && e.name === 'NotAllowedError' ? 'The microphone is blocked for Oakbloom.' : 'No microphone was found.', true); return; }
  newVoice.chunks = []; const chunks = newVoice.chunks, t0 = Date.now();
  const rec = newVoice.rec = canRecord() ? new MediaRecorder(newVoice.stream) : plainRecorder(newVoice.stream);
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    if (chunks !== newVoice.chunks || !chunks.length) return;               // cancelled
    try { await takeVoice(chunks[0] instanceof Float32Array ? plainSound(chunks, mic.rate) : await decodeSound(await new Blob(chunks, { type: chunks[0].type || 'audio/webm' }).arrayBuffer())); }
    catch (e) { newVoiceState(e.message, true); }
  };
  rec.start(500); $('sv-rec').textContent = 'Stop'; $('sv-pick').disabled = true;
  const tick = () => { const s = Math.floor((Date.now() - t0) / 1000); newVoiceState(`● Recording ${s} s${s < 8 ? '' : ' · that is enough, stop when you are done'}`); if (s >= VOICE_MAX) stopNewVoice(); };
  tick(); newVoice.timer = setInterval(tick, 500);
});
$('sv-pick').addEventListener('click', () => $('sv-file').click());
$('sv-file').addEventListener('change', async () => {
  const f = $('sv-file').files[0]; $('sv-file').value = ''; if (!f) return;
  if (f.size > 50e6) { newVoiceState('That file is too large. Choose a short one.', true); return; }
  newVoiceState('Reading the file…');
  try { await takeVoice(await decodeSound(await f.arrayBuffer())); } catch (e) { newVoiceState(e.name === 'EncodingError' ? 'That file could not be read as sound.' : e.message, true); }
});
for (const [id, ev] of [['sv-name', 'input'], ['sv-ok', 'change']]) $(id).addEventListener(ev, () => { if (!newVoice.rec) newVoiceState($('sv-state').textContent, $('sv-state').classList.contains('warn-text')); });
$('sv-cancel').addEventListener('click', () => { resetNewVoice(); $('speech-new').hidden = true; refreshSpeech(); });
$('sv-save').addEventListener('click', async () => {
  $('sv-save').disabled = true;
  const r = await api('/api/speech/voice', { method: 'POST', body: JSON.stringify({ name: $('sv-name').value, wav: newVoice.wav, allowed: $('sv-ok').checked }) });
  if (!r.ok) { newVoiceState((await r.json().catch(() => ({}))).error || 'Could not save it.', true); return; }
  resetNewVoice(); $('speech-new').hidden = true; refreshSpeech();
});

const SAC_OFF = 'turn Smart App Control off in Windows Security → App & browser control. That lowers the protection of the whole computer, so it is your choice.';
// ---------- Voice → Listening (2.81: whisper.cpp, see core/lib/listen.js); General → keep running ----------
function refreshListenCard(s) {
  const l = (s && s.listener) || {};
  const status = $('listen-status'), acts = $('listen-actions');
  acts.textContent = '';
  if (l.installed) {
    const off = l.smartAppControl === 'on';
    if (off) footState(status, 'Smart App Control is on and blocks it, because it is not signed. To use the microphone and talk mode, ' + SAC_OFF, '', 'warn-text');
    else footState(status, 'Downloaded', 'Starts when you speak, about 400 MB');
    const remove = binButton('Delete 0.4 GB?', 'Delete the listening models from the disk', async () => { try { await ask('/api/listen/remove'); } finally { refreshSetup(); } });
    if (!off) acts.append(readyMark());
    acts.append(remove);
    return;
  }
  if (l.smartAppControl === 'on') footState(status, `Not downloaded: the microphone and talk mode need it. Smart App Control is on and blocks it, because it is not signed. To use them, ${SAC_OFF}`, '', 'warn-text');
  else footState(status, 'Not downloaded', `${fmtGB(l.bytes || 0.4 * GB)}. The microphone and talk mode need it.`);
  if (s && (s.platform === 'win32' || s.platform === 'linux'))
    acts.append(button('Download', 'btn-quiet', e => runJob('/api/listen/install', {}, 'Setting up listening', () => flashHint('Listening is ready.'), e.currentTarget)));
}
$('win-backdrop').addEventListener('click', async e => {   // 2.109: Mica, Acrylic or Solid, changed at once
  const kind = e.target.closest('button') && e.target.closest('button').dataset.backdrop;
  if (!kind) return;
  state.settings.windowBackdrop = kind;
  for (const b of $('win-backdrop').children) b.classList.toggle('on', b.dataset.backdrop === kind);
  tellWindow('backdrop:' + kind);
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ windowBackdrop: kind }) });
});
$('keep-running').addEventListener('change', async () => {
  state.settings.keepRunning = $('keep-running').checked;
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ keepRunning: $('keep-running').checked }) });
});

// ---------- Oakbloom version and updates (2.24) ----------
const fmtWhen = iso => { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };
let updating = false;
async function refreshUpdate(note, ghNote) {
  if (updating) return;
  let u;
  try { u = await getJson('/api/update'); } catch (e) { kv($('update-info'), [['Error', e.message, 'bad']]); return; }
  installedVersion = u.version || installedVersion;
  const rows = [['Installed', `Oakbloom ${u.version}`]];
  if (u.last) rows.push(['Last update', u.last.ok ? `${u.last.message} (${fmtWhen(u.last.at)})` : u.last.message, u.last.ok ? 'good' : 'bad']);
  if (u.staged) rows.push(['Ready', `Oakbloom ${u.staged.version} is checked and ready to install (${u.staged.files} files).`, 'good']);
  if (note) rows.push(note);
  if (u.previous && !u.staged) rows.push(['Previous', `Oakbloom ${u.previous} is kept in the app.previous folder.`]);
  kv($('update-info'), rows);
  const acts = $('update-actions'); acts.textContent = '';
  if (u.staged) {
    const go = el('button', 'btn-main', 'Update and restart'); go.type = 'button';
    go.addEventListener('click', () => applyUpdate(go, u.staged.version));
    const cancel = el('button', 'btn-quiet', 'Cancel'); cancel.type = 'button';
    cancel.addEventListener('click', async () => { cancel.disabled = true; await api('/api/update/discard', { method: 'POST' }); refreshUpdate(); });
    acts.append(go, cancel);
  } else {
    const pick = el('button', 'btn-quiet', 'Update from a file…'); pick.type = 'button'; pick.id = 'update-pick';
    pick.addEventListener('click', () => $('update-file').click());
    acts.append(pick);
  }
  drawGithub(u.github, ghNote);
}
// 2.27: updates from Oakbloom's public GitHub repo.
let installedVersion = '';
const olderVersion = (a, b) => {   // is version a older than b?
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
  return false;
};
function drawGithub(gh, note) {
  const box = $('gh-update'); box.textContent = '';
  if (!gh) return;
  box.append(el('h4', null, 'Updates from GitHub'));
  const l = gh.last || {};
  const rows = [['Repository', gh.repo]];
  if (!gh.auto) rows.push(['Automatic checks', 'Off. Oakbloom only looks when you press Check now.']);
  if (l.error) rows.push(['Last check', `${l.error} (${fmtWhen(l.at)})`, /tries again later/.test(l.error) ? 'quiet' : 'bad']);
  // 2.32.4: a check from before an update named an older version as "the newest"; say it needs a new look instead.
  else if (l.version && !l.newer && installedVersion && olderVersion(l.version, installedVersion)) rows.push(['Newest there', gh.auto ? 'Not checked since this version was installed. Oakbloom looks shortly after it starts, or press Check now.' : 'Not checked since this version was installed. Press Check now.']);
  else if (l.version) rows.push(['Newest there', l.newer ? `Oakbloom ${l.version}, newer than this one (checked ${fmtWhen(l.at)})` : `Oakbloom ${l.version}: you have the newest (checked ${fmtWhen(l.at)})`, l.newer ? 'good' : '']);
  else if (l.message) rows.push(['Newest there', `${l.message} (checked ${fmtWhen(l.at)})`]);
  else if (gh.auto) rows.push(['Newest there', 'Not checked yet. Oakbloom looks shortly after it starts, then every few hours.']);
  if (note) rows.push(note);
  const k = el('div', 'kv'); kv(k, rows); box.append(k);
  if (l.newer && l.notes) { const d = el('details', 'gh-notes'); d.append(el('summary', null, `What is new in ${l.version}`), el('div', 'quiet small', l.notes)); box.append(d); }
  const acts = el('div', 'actions-row');
  if (l.newer && !$('update-actions').querySelector('.btn-main')) {
    const dl = el('button', 'btn-main', `Download ${l.version}`); dl.type = 'button';
    dl.addEventListener('click', async () => {
      dl.disabled = true; dl.textContent = `Downloading ${l.version}…`;
      try { await getJson('/api/update/github/download', { method: 'POST' }); refreshUpdate(); }
      catch (e) { refreshUpdate(null, ['Not downloaded', e.message, 'bad']); }
    });
    acts.append(dl);
  }
  const chk = el('button', 'btn-quiet', 'Check now'); chk.type = 'button';
  chk.addEventListener('click', async () => { chk.disabled = true; chk.textContent = 'Checking…'; await api('/api/update/github/check', { method: 'POST' }).catch(() => {}); refreshUpdate(); });
  const au = el('button', 'btn-quiet', gh.auto ? 'Turn off automatic checks' : 'Turn on automatic checks'); au.type = 'button';
  au.title = 'Oakbloom asks GitHub for the newest version every few hours. Nothing else is sent.';
  au.addEventListener('click', async () => { au.disabled = true; au.textContent = gh.auto ? 'Turning off…' : 'Turning on…'; await api('/api/update/github/auto', { method: 'POST', body: JSON.stringify({ on: !gh.auto }) }).catch(() => {}); refreshUpdate(); });
  acts.append(chk, au);
  box.append(acts);
}
$('update-file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const pick = $('update-pick');
  if (pick) { pick.disabled = true; pick.textContent = 'Checking the file…'; }
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    await getJson('/api/update/stage', { method: 'POST', body: JSON.stringify({ name: f.name, data: btoa(bin) }) });
    refreshUpdate();
  } catch (err) {
    refreshUpdate(['Not used', `${f.name}: ${err.message}`, 'bad']);
  }
});
async function applyUpdate(btn, version) {
  btn.disabled = true; btn.textContent = 'Restarting…';
  try { await getJson('/api/update/apply', { method: 'POST' }); }
  catch (e) { btn.disabled = false; btn.textContent = 'Update and restart'; refreshUpdate(['Not started', e.message, 'bad']); return; }
  updating = true;
  const acts = $('update-actions'); acts.textContent = '';
  const info = $('update-info');
  const say = (t, cls) => kv(info, [['Installed', `Oakbloom ${version} is being installed`], ['Now', t, cls]]);
  say('Oakbloom is restarting into the new version. A new window opens in a few seconds, and this one closes.');
  // Wait for this Core to stop (the updater stops it), then close this window: the updater opens a new one.
  const t0 = Date.now();
  const tick = async () => {
    let up = true;
    try { const r = await api('/api/update'); up = r.ok; if (up) { const u = await r.json(); if (u.progress) say(u.progress.replace(/^\d\d:\d\d:\d\d /, '')); } } catch { up = false; }
    if (!up) { say('Installing… a new window opens in a moment.'); setTimeout(() => { window.close(); say('The new version runs in the new window. You can close this one.'); }, 6000); return; }
    if (Date.now() - t0 > 60000) {
      // This Core is still running, so nothing was changed: say where the updater stopped and how else to update.
      updating = false;
      let last = ''; try { last = ((await getJson('/api/update')).progress || '').replace(/^\d\d:\d\d:\d\d /, ''); } catch {}
      const other = `To install ${version} another way: unzip oakbloom-${version}.zip (from the GitHub release page) and double-click "Install Oakbloom.cmd" in it. Your chats and settings stay.`;
      refreshUpdate(['Not finished', last ? `The update stopped at "${last}". Oakbloom still works as before. Try Update and restart once more. ${other}` : `The updater did not start. Oakbloom still works as before. ${other}`, 'bad']);
      return;
    }
    setTimeout(tick, 1000);
  };
  setTimeout(tick, 1000);
}

// ---------- where files are saved (2.162) ----------
async function refreshHome(note) {
  let r; try { r = await getJson('/api/home'); } catch (e) { $('home-info').textContent = e.message; return; }
  const box = $('home-info'); box.textContent = '';
  const row = el('div', 'folder-row'), info = el('div', 'folder-info'), path = el('div', 'folder-path', r.home); path.title = r.home; info.append(path);
  const open = el('button', 'btn-quiet small-btn', 'Open'); open.type = 'button'; open.title = 'Open the folder';
  open.addEventListener('click', async () => { const o = await getJson('/api/home/open', { method: 'POST' }).catch(() => ({})); flashButton(open, o.opened ? 'Opened' : 'Could not open'); });
  row.append(lineIcon('folder', 'folder-ico', 18), info, open); box.append(row);
  if (r.missing) box.append(el('p', 'small bad-text', `${r.missing} was not found when Oakbloom started, so files are saved in the standard folder for now. Connect the disk and restart Oakbloom, or choose a folder again.`));
  const pick = $('home-pick'), std = $('home-standard'), gb = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
  std.hidden = !r.chosen || !!r.moving; pick.disabled = !!r.moving;
  pick.textContent = !r.moving ? 'Change folder…' : r.moving.total ? `Moving files… ${gb(r.moving.done)} of ${gb(r.moving.total)}` : 'Moving files…';
  const n = note || (r.moving ? null : r.note);
  if (n) box.append(el('p', 'small ' + (n.bad ? 'bad-text' : 'good-text'), n.text));
  if ((r.moving || r.settling) && !$('setup').hidden) { clearTimeout(refreshHome.t); refreshHome.t = setTimeout(refreshHome, 500); }
  else if (refreshHome.was) { loadWorkspace(true); refreshSetup(); }   // the workspace card names its folder
  refreshHome.was = !!(r.moving || r.settling);
}
for (const [id, what, busy] of [['home-pick', 'pick', 'Pick a folder in the window that opened…'], ['home-standard', 'standard', 'Moving files…']]) $(id).addEventListener('click', async () => {
  const b = $(id), old = b.textContent; b.disabled = true; b.textContent = busy;
  let note = null;
  try { await getJson(`/api/home/${what}`, { method: 'POST' }); } catch (e) { note = { text: e.message, bad: true }; }
  b.disabled = false; b.textContent = old; refreshHome.was = !note;
  refreshHome(note);
});

// ---------- where the models are (2.163) ----------
async function refreshModelFolder(note) {
  let r; try { r = await getJson('/api/model-folder'); } catch (e) { $('mf-info').textContent = e.message; return; }
  const box = $('mf-info'), m = r.moving, gb = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`); box.textContent = '';
  const line = (p, what) => { const row = el('div', 'folder-row'), info = el('div', 'folder-info'), at = el('div', 'folder-path', p); at.title = p; info.append(at); if (what) info.append(el('div', 'quiet small', what)); row.append(lineIcon('folder', 'folder-ico', 18), info); box.append(row); return row; };
  const size = r.bytes ? `${gb(r.bytes)} of models` : '';
  const first = line(r.chosen ? r.folder : r.standard.chat, r.chosen ? size : 'Chat models and the natural voice, in the folder other AI programs share');
  if (!r.chosen) line(r.standard.other, `Picture, video, voice and listening models${size ? `. ${size} in both` : ''}`);
  if (!r.away) {
    const open = el('button', 'btn-quiet small-btn', 'Open'); open.type = 'button'; open.title = 'Open the folder';
    open.addEventListener('click', async () => { const o = await getJson('/api/model-folder/open', { method: 'POST' }).catch(() => ({})); flashButton(open, o.opened ? 'Opened' : 'Could not open'); });
    first.append(open);
  } else box.append(el('p', 'small bad-text', 'This folder is not there now, so Oakbloom has no models. Connect its disk and it is found by itself, or choose a folder again.'));
  $('mf-pick').hidden = !!m; $('mf-standard').hidden = !r.chosen || !!m; $('mf-stop').hidden = !m || m.phase === 'switch';
  $('mf-bar').hidden = !m; $('mf-bar').classList.toggle('busy', !!m && !(m.phase === 'copy' && m.total)); $('mf-bar').firstElementChild.style.width = m && m.phase === 'copy' && m.total ? `${Math.round(100 * m.done / m.total)}%` : '';
  if (m) box.append(el('p', 'small', m.phase === 'wait' ? 'Copied. Waiting for the running answer or download to finish…' : m.phase === 'switch' ? 'Changing to the new folder…' : m.total ? `Copying the models: ${gb(m.done)} of ${gb(m.total)}. You can go on chatting.` : 'Copying the models…'));
  const n = note || (m ? null : r.note);
  if (n) box.append(el('p', 'small ' + (n.bad ? 'bad-text' : 'good-text'), n.text));
  clearTimeout(refreshModelFolder.t);
  if ((m || r.away) && !$('setup').hidden) refreshModelFolder.t = setTimeout(refreshModelFolder, m ? 500 : 4000);
  const changed = !m && refreshModelFolder.away !== undefined && (refreshModelFolder.was || refreshModelFolder.away !== r.away);
  refreshModelFolder.was = !!m; refreshModelFolder.away = r.away;
  if (changed) { refreshSetup(); refreshPictures(); loadModels(); }
}
async function changeModelFolder(b, what) {
  const old = b.textContent; b.disabled = true; b.textContent = what === 'pick' ? 'Pick a folder in the window that opened…' : 'Moving the models…';
  try { return await getJson(`/api/model-folder/${what}`, { method: 'POST' }); } finally { b.disabled = false; b.textContent = old; }
}
for (const [id, what] of [['mf-pick', 'pick'], ['mf-standard', 'standard']]) $(id).addEventListener('click', async () => {
  let note = null; try { const r = await changeModelFolder($(id), what); refreshModelFolder.was = !r.cancelled; } catch (e) { note = { text: e.message, bad: true }; }
  refreshModelFolder(note);
});
$('mf-stop').addEventListener('click', async () => { $('mf-stop').disabled = true; await getJson('/api/model-folder/stop', { method: 'POST' }).catch(() => {}); $('mf-stop').disabled = false; refreshModelFolder(); });
// The welcome guide: before the first large download is the best time to choose.
$('wl-disk-pick').addEventListener('click', async () => {
  const say = (t, bad) => { const s = $('wl-disk').firstElementChild; s.textContent = t; s.className = bad ? 'bad-text' : ''; };
  try {
    let r = await changeModelFolder($('wl-disk-pick'), 'pick'); if (r.cancelled) return;
    while (r.moving) { say(r.moving.total ? `Moving the models that are here already: ${fmtGB(r.moving.done)} of ${fmtGB(r.moving.total)}.` : 'Changing the folder…'); $('wl-go').disabled = true; await new Promise(x => setTimeout(x, 400)); r = await getJson('/api/model-folder'); }
    wl.s = setupInfo = await getJson('/api/setup'); updateWelcomeSizes();
    if (r.note && r.note.bad) say(r.note.text, true); else say(`Models are saved in ${r.folder}.`);
  } catch (e) { say(e.message, true); updateWelcomeSizes(); }
});

// ---------- your folders (2.25) ----------
async function refreshFolders(note) {
  let r; try { r = await getJson('/api/folders'); } catch (e) { $('folder-list').textContent = e.message; return; }
  const box = $('folder-list'); box.textContent = '';
  if (!r.folders.length) box.append(el('p', 'quiet small', 'No folders yet.'));
  for (const f of r.folders) {
    const row = el('div', 'folder-row');
    const info = el('div', 'folder-info');
    info.append(el('div', 'folder-name', f.name), el('div', 'quiet small folder-path', f.exists ? f.path : `${f.path} (not found)`));
    const del = binButton('Remove?', 'Stop letting the model read this folder (nothing in it is deleted)', async () => { await api(`/api/folders/${encodeURIComponent(f.name)}`, { method: 'DELETE' }); refreshFolders(); });
    row.append(lineIcon('folder', 'folder-ico', 18), info, del);
    box.append(row);
  }
  if (note) box.append(el('p', 'small ' + (note.bad ? 'bad-text' : 'good-text'), note.text));
}
$('folder-add').addEventListener('click', async () => {
  const b = $('folder-add');
  b.disabled = true; b.textContent = 'Pick a folder in the window that opened…';
  let note = null;
  try {
    const r = await getJson('/api/folders/pick', { method: 'POST' });
    if (r.added) note = { text: `Added "${r.added.name}". Ask about its files in any chat, e.g. "what is in ${r.added.name}?"` };
  } catch (e) { note = { text: e.message, bad: true }; }
  b.disabled = false; b.textContent = 'Add a folder…';
  refreshFolders(note);
});

// ---------- connectors (2.37) ----------
const connState = { partsDir: '', env: null };
const ASK_TEXT = { changes: 'Ask only before changes', always: 'Ask before every action', never: "Don't ask" };
function quoteArg(a) { return /[\s"]/.test(a) || a === '' ? `"${a.replace(/"/g, '')}"` : a; }
async function refreshConnectors(note) {
  let r; try { r = await getJson('/api/connectors'); } catch (e) { $('conn-list').textContent = e.message; return; }
  connState.partsDir = r.partsDir || '';
  const box = $('conn-list'); box.textContent = '';
  if (!r.connectors.length) box.append(el('p', 'quiet small', 'No connectors yet.'));
  $('conn-add-box').open = !r.connectors.length || $('conn-add-box').open;
  for (const c of r.connectors) {
    const row = el('div', 'folder-row conn-row' + (c.enabled === false ? ' conn-off' : ''));
    const info = el('div', 'folder-info');
    const line = [c.command, ...(c.args || []).map(quoteArg)].join(' ') + (c.cwd ? ` · starts in ${c.cwd}` : '');
    info.append(el('div', 'folder-name', c.name), el('div', 'quiet small folder-path', line));
    info.lastChild.title = line;
    if (c.unchecked) { const b = el('span', 'badge-unchecked', 'Unchecked'); b.title = `From the MCP Registry (${c.unchecked}); not checked by Oakbloom`; info.firstChild.append(b); }
    const cb = el('input', 'switch conn-on'); cb.type = 'checkbox'; cb.checked = c.enabled !== false; cb.setAttribute('aria-label', `Use ${c.name}`);
    cb.title = 'Off: the model does not get this connector';
    cb.addEventListener('change', async () => { cb.disabled = true; await api('/api/connectors', { method: 'POST', body: JSON.stringify({ id: c.id, name: c.name, command: c.command, args: c.args, enabled: cb.checked }) }); refreshConnectors(); });
    const ask = el('select', 'conn-ask'); ask.setAttribute('aria-label', `When to ask before ${c.name} acts`);
    for (const [v, t] of Object.entries(ASK_TEXT)) { const o = el('option', null, t); o.value = v; ask.append(o); }
    ask.value = c.ask || 'changes';
    ask.addEventListener('change', async () => { ask.disabled = true; await api('/api/connectors', { method: 'POST', body: JSON.stringify({ id: c.id, name: c.name, command: c.command, args: c.args, ask: ask.value }) }); ask.disabled = false; });
    const result = el('div', 'small conn-result'); result.hidden = true;
    const test = el('button', 'btn-quiet small-btn', 'Test'); test.type = 'button'; test.title = 'Start the program and list the tools it offers';
    test.addEventListener('click', async () => {
      test.disabled = true; test.textContent = 'Testing…'; result.hidden = true;
      let t; try { t = await getJson('/api/connectors/test', { method: 'POST', body: JSON.stringify({ id: c.id }) }); } catch (e) { t = { ok: false, error: e.message }; }
      test.disabled = false; test.textContent = 'Test';
      result.hidden = false;
      if (t.ok) { result.className = 'small conn-result good-text'; result.textContent = `Works${t.server && t.server.name ? ` (${t.server.name}${t.server.version ? ' ' + t.server.version : ''})` : ''}: ${t.tools.length} tools: ${t.tools.map(x => x.name).join(', ')}`; }
      else { result.className = 'small conn-result bad-text'; result.textContent = `Could not start it: ${t.error}`; }
      // 2.102: it starts, but its own guidance cannot be read: say so here, where it can be fixed.
      const badGuides = t.ok ? (t.guides || []).filter(g => g.ok === false) : [];
      const slowGuides = t.ok ? (t.guides || []).filter(g => g.waited) : [];
      if (badGuides.length || slowGuides.length) {
        result.className = 'small conn-result';
        const ok = el('span', 'good-text', result.textContent); result.textContent = '';
        result.append(ok);
        if (badGuides.length) result.append(el('div', 'bad-text conn-guide-bad', `It starts, but its own guidance could not be read (${badGuides.map(g => `${g.name}: ${String(g.error).replace(/^Error from the connector:\s*/i, '')}`).join('; ')}). The model would work without the program's advice. Check that this is the right program file and that the program itself is set up and open, then press Edit or Test again.`));
        // 2.102.1: no answer in time is not an error: the program is probably waiting for its own window or tab.
        if (slowGuides.length) result.append(el('div', 'quiet conn-guide-slow', `Its guidance (${slowGuides.map(g => g.name).join(', ')}) did not answer yet. That is normal when the program's own window or tab is not open or not connected. Open it, then press Test again if you want to check.`));
      }
    });
    // 2.39: the steps the model gets for this program, editable here.
    const stepsBox = el('div', 'conn-steps'); stepsBox.hidden = true;
    const ta = el('textarea', 'pd-input'); ta.maxLength = 5000; ta.value = c.notes || ''; ta.placeholder = 'How the model should work with this program, step by step.'; ta.setAttribute('aria-label', `Steps for the model in ${c.name}`);
    const saveSteps = el('button', 'btn-main', 'Save'); saveSteps.type = 'button';
    const stepsRow = el('div', 'actions-row'); stepsRow.append(saveSteps); stepsBox.append(ta, stepsRow);
    saveSteps.addEventListener('click', async () => {
      saveSteps.disabled = true; saveSteps.textContent = 'Saving…';
      try { await getJson('/api/connectors', { method: 'POST', body: JSON.stringify({ id: c.id, name: c.name, command: c.command, args: c.args, notes: ta.value }) }); c.notes = ta.value; saveSteps.textContent = 'Saved'; }
      catch (e) { saveSteps.textContent = 'Could not save'; flashHint(e.message); }
      setTimeout(() => { saveSteps.disabled = false; saveSteps.textContent = 'Save'; }, 1200);
    });
    const stepsBtn = el('button', 'btn-quiet small-btn', c.notes ? 'Steps' : 'Add steps'); stepsBtn.type = 'button'; stepsBtn.title = 'Steps the model follows when it works in this program';
    stepsBtn.addEventListener('click', () => { stepsBox.hidden = !stepsBox.hidden; if (!stepsBox.hidden) ta.focus(); });
    // 2.102: change a connector you added yourself in the form below, instead of removing it and typing it all again.
    const edit = el('button', 'btn-quiet small-btn', 'Edit'); edit.type = 'button'; edit.title = 'Change the program, its arguments or its start folder';
    edit.addEventListener('click', () => {
      connEditing = c.id;
      $('conn-name').value = c.name; $('conn-cmd').value = c.command; $('conn-args').value = (c.args || []).map(quoteArg).join(' '); $('conn-cwd').value = c.cwd || '';
      $('conn-notes').value = c.notes || ''; $('conn-ask').value = c.ask || 'changes';
      connFormMode(c.name); $('conn-add-box').open = true; $('conn-add-box').scrollIntoView({ block: 'nearest' }); $('conn-cmd').focus();
    });
    const del = binButton('Remove?', 'Remove this connector (the program itself stays installed)', async () => { await api(`/api/connectors/${encodeURIComponent(c.id)}`, { method: 'DELETE' }); refreshConnectors(); refreshTools(false); });
    const more = el('div', 'conn-more'); more.append(ask, test, ...(c.tool ? [] : [edit]), stepsBtn, del);   // 2.205: what it is and its switch on one line, the rest under it
    row.append(lineIcon('puzzle', 'folder-ico', 18), info, cb, more, result, stepsBox);
    box.append(row);
  }
  if (note) box.append(el('p', 'small ' + (note.bad ? 'bad-text' : 'good-text'), note.text));
}
// ---------- the built-in tools (2.40; 2.72: no checked list, new tools come from the MCP Registry) ----------
const toolErr = {};   // 2.40: id -> the last error of Add/Update/Remove, shown under the tool's description
function toolJob(t, title, btn) {
  delete toolErr[t.id];
  runJob('/api/tools/install', { id: t.id }, title, () => { refreshTools(false); refreshConnectors(); }, btn,
    { quiet: true, onFail: m => { toolErr[t.id] = m; refreshTools(false); } });
}
// 2.205: programs the user already has. The ones that are here come first; one that is not has no button, only where to get it.
// Left: the name and one line; right: how it stands and what can be done. Where it was found is in the tooltip.
function drawOwn(tools) {
  const box = $('own-list'); box.textContent = ''; $('own-programs').hidden = !tools.length;
  const rank = t => (t.added || t.place || t.almost ? 0 : t.elsewhere ? 2 : 1);
  for (const t of [...tools].sort((a, b) => rank(a) - rank(b))) {
    const row = el('div', 'folder-row tool-row own-row'), info = el('div', 'folder-info'), act = el('div', 'tool-act'), here = t.added || t.place || t.almost;
    row.dataset.program = t.id;
    const name = el('div', 'folder-name', `${t.name} `), home = el('a', 'quiet small tool-home', 'website'); home.href = t.home; home.target = '_blank'; home.rel = 'noopener noreferrer'; name.append(home);
    info.append(name, el('div', 'small tool-what', t.what));
    if (t.place) info.title = `Found: ${t.place}`;
    if (t.thirdParty && !t.added) info.append(el('div', 'quiet small', t.thirdParty));
    if (t.almost && !t.place && !t.added) info.append(el('div', 'small tool-next', t.almost));
    if (t.gone) info.append(el('div', 'small bad-text', t.place ? `${t.name} has moved since it was connected.` : `${t.name} is no longer where it was when it was connected.`));
    else if (t.setupNote) info.append(el('div', 'small tool-next', t.setupNote));
    if (toolErr[t.id]) info.append(el('div', 'small bad-text tool-err', toolErr[t.id]));
    const job = (label, title, doing) => { const b = button(label, 'btn-quiet small-btn', e => toolJob(t, doing, e.currentTarget)); b.title = title; act.append(b); };
    if (t.busy) act.append(el('span', 'quiet small', t.busy.text || 'Connecting…'));
    else if (t.added) {
      if (t.gone && t.place) job('Connect again', `Use ${t.name} from where it is now`, `Connecting ${t.name}`);
      else if (t.update) job(`Update to ${t.newest}`, `Get version ${t.newest} of the add-on for ${t.name}`, `Updating ${t.name}`);
      else if (!t.gone) act.append(el('span', 'in-use ready', '\u2713 Connected'));
      act.append(removeTool(t, 'Disconnect', `Disconnect ${t.name}. The program itself stays as it is.`));
    } else if (t.place) job('Connect', `Let the model work in ${t.name} when you ask for it`, `Connecting ${t.name}`);
    else if (!t.almost) act.append(el('span', 'quiet small', t.elsewhere ? 'Windows only' : 'Not found'));
    if (!here) row.classList.add('own-missing');
    row.append(lineIcon('puzzle', 'folder-ico', 18), info, act); box.append(row);
  }
}
// Takes a tool or a connected program away, after asking once more.
function removeTool(t, word, title) {
  return binButton(`${word} ${t.name}?`, title, async () => {
    delete toolErr[t.id];
    try { const r = await getJson(`/api/tools/${encodeURIComponent(t.id)}`, { method: 'DELETE' }); if (r.warning) toolErr[t.id] = r.warning; }
    catch (e) { toolErr[t.id] = e.message; }
    refreshTools(false); refreshConnectors();
  }, `${word} ${t.name}`, `${word.replace(/e$/, '')}ing\u2026`);
}
async function refreshTools(check) {
  // The first draw is at once; the newest versions are looked up behind it (a few seconds at most).
  let r; try { r = await getJson(check === false ? '/api/tools' : '/api/tools?check=1'); } catch (e) { $('tool-list').textContent = e.message; return; }
  const box0 = $('tool-list'), added = $('tool-added'); box0.textContent = ''; added.textContent = '';
  if (r.smartAppControl === 'on') box0.append(el('p', 'small warn-text', 'Smart App Control is on and blocks CadQuery, because parts of it are not signed. To build parts, ' + SAC_OFF));
  drawOwn(r.tools.filter(t => t.offer === 'connect'));
  const rest = r.tools.filter(t => t.offer !== 'connect');
  $('tool-set-up').hidden = !rest.some(t => t.offer !== 'builtin');
  for (const t of rest) {
    const box = t.offer === 'builtin' ? box0 : added;   // 2.72: tools set up from the registry or the old list go below
    const row = el('div', 'folder-row tool-row');
    const info = el('div', 'folder-info');
    info.append(el('div', 'folder-name', `${t.name} `), el('div', 'small tool-what', t.what),
      el('div', 'quiet small', [t.version ? `Version ${t.version}` : t.newest ? `Newest ${t.newest}` : '', t.licence, t.size, t.checked, t.needs.length ? `uses ${t.needs.join(', ')}` : ''].filter(Boolean).join(' · ')));
    info.firstChild.append(el('a', 'quiet small tool-home', 'website'));
    const home = info.firstChild.lastChild; home.href = t.home; home.target = '_blank'; home.rel = 'noopener noreferrer';
    if (t.note && !(toolErr[t.id] || '').includes(t.note)) info.append(el('div', 'quiet small', t.note));
    if (t.setupNote) info.append(el('div', 'small tool-next', t.setupNote));   // 2.41: e.g. "Open Blender: the add-on starts…"
    if (toolErr[t.id]) info.append(el('div', 'small bad-text tool-err', toolErr[t.id]));
    const act = el('div', 'tool-act');
    if (t.busy) act.append(el('span', 'quiet small', t.busy.text || 'Adding…'));
    else if (t.added) {
      if (t.update) {
        const up = el('button', 'btn-main small-btn', `Update to ${t.newest}`); up.type = 'button'; up.title = `Download ${t.name} ${t.newest} and use it from the next chat`;
        up.addEventListener('click', e => toolJob(t, `Updating ${t.name}`, e.currentTarget));
        act.append(up);
      } else act.append(readyMark());
      // A helper that an added tool runs with stays; its row says which tool uses it instead of a Remove that can't work.
      if (t.usedBy && t.usedBy.length) act.append(el('span', 'quiet small', `Used by ${t.usedBy.join(', ')}`));
      else act.append(removeTool(t, 'Remove', t.helper || t.addon ? 'Remove the downloaded files' : 'Remove the connector and the files Oakbloom downloaded for it'));
    } else if (t.helper) act.append(el('span', 'quiet small', 'Added with the tools that need it'));
    else {
      const add = el('button', 'btn-main small-btn', 'Add'); add.type = 'button'; add.title = `Download and add ${t.name}`;
      add.addEventListener('click', e => toolJob(t, `Adding ${t.name}`, e.currentTarget));
      act.append(add);
    }
    row.append(lineIcon('tool', 'folder-ico', 18), info, act);
    box.append(row);
  }
}
// 2.42: search the MCP Registry (unchecked tools). Add puts the connector below, asking before every action.
const regErr = {};
async function searchRegistry() {
  const q = $('reg-q').value.trim(), box = $('reg-list'), go = $('reg-go');
  if (!q) { box.textContent = ''; return; }
  go.disabled = true; go.textContent = 'Searching…';
  let r; try { r = await getJson(`/api/registry?q=${encodeURIComponent(q)}`); } catch (e) { r = { error: e.message }; }
  go.disabled = false; go.textContent = 'Search';
  box.textContent = '';
  if (r.error) { box.append(el('div', 'small bad-text', r.error)); return; }
  if (!r.tools.length) { box.append(el('div', 'quiet small', `Nothing in the MCP Registry for "${q}".`)); return; }
  for (const t of r.tools) {
    const row = el('div', 'folder-row tool-row');
    const info = el('div', 'folder-info');
    const name = el('div', 'folder-name', `${t.title} `);
    if (t.repo || t.website) { const a = el('a', 'quiet small tool-home', 'source'); a.href = t.repo || t.website; a.target = '_blank'; a.rel = 'noopener noreferrer'; name.append(a); }
    info.append(name, el('div', 'small tool-what', t.description ? `Its author says: “${t.description}”` : 'No description.'),
      el('div', 'quiet small', [t.name, t.local ? `${t.registry} ${t.pkg} ${t.knownId ? 'newest' : t.version}` : '', t.knownId ? 'Oakbloom sets this one up for you' : ''].filter(Boolean).join(' · ')));
    if (!t.ok && !t.knownId) info.append(el('div', 'quiet small', t.why));
    if (regErr[t.name]) info.append(el('div', 'small bad-text tool-err', regErr[t.name]));
    const act = el('div', 'tool-act');
    if (t.added) act.append(readyMark());
    else if (t.ok || t.knownId) {
      // 2.72: one Add for every registry tool; the ones Oakbloom knows (Playwright, FreeCAD) get its settings.
      const add = el('button', 'btn-quiet small-btn', t.knownId ? 'Add' : 'Add (unchecked)'); add.type = 'button'; add.title = t.knownId ? `Add ${t.title}, set up by Oakbloom` : `Add ${t.title} from ${t.registry}; not checked by Oakbloom`;
      add.addEventListener('click', e => { delete regErr[t.name]; runJob('/api/tools/install', { registry: t.name }, `Adding ${t.title}`, () => { searchRegistry(); refreshConnectors(); refreshTools(false); }, e.currentTarget,
        { quiet: true, onFail: m => { regErr[t.name] = m; searchRegistry(); } }); });
      act.append(add);
    }
    row.append(lineIcon('search', 'folder-ico', 18), info, act);
    box.append(row);
  }
}
$('reg-form').addEventListener('submit', e => { e.preventDefault(); searchRegistry(); });
$('conn-browse').addEventListener('click', async () => {
  const b = $('conn-browse');
  b.disabled = true; b.textContent = 'Pick it in the window that opened…';
  try { const r = await getJson('/api/connectors/pick-program', { method: 'POST' }); if (r.path) $('conn-cmd').value = r.path; }
  catch (e) { $('conn-note').className = 'small bad-text'; $('conn-note').textContent = e.message; }
  b.disabled = false; b.textContent = 'Browse…';
});
// 2.102: the same form adds a connector or changes one (Edit on its row).
let connEditing = null;
function connFormMode(name) {
  $('conn-add-box').querySelector('summary').textContent = name ? `Change ${name}` : 'Add a connector';
  $('conn-save').textContent = name ? 'Save' : 'Add'; $('conn-cancel').hidden = !name;
  $('conn-note').textContent = ''; $('conn-note').className = 'quiet small';
}
function connFormClear() {
  connEditing = null;
  $('conn-name').value = ''; $('conn-cmd').value = ''; $('conn-args').value = ''; $('conn-cwd').value = ''; $('conn-notes').value = ''; $('conn-ask').value = 'changes';
  connFormMode('');
}
$('conn-cancel').addEventListener('click', () => { connFormClear(); $('conn-add-box').open = false; });
$('conn-save').addEventListener('click', async () => {
  const b = $('conn-save'), was = connEditing;
  b.disabled = true; b.textContent = was ? 'Saving…' : 'Adding…'; $('conn-note').textContent = ''; $('conn-note').className = 'quiet small';
  let note;
  try {
    const r = await getJson('/api/connectors', { method: 'POST', body: JSON.stringify({ ...(was ? { id: was } : {}), name: $('conn-name').value, command: $('conn-cmd').value, args: $('conn-args').value, cwd: $('conn-cwd').value, ask: $('conn-ask').value, notes: $('conn-notes').value }) });
    note = { text: was ? `Saved ${r.connector.name}. Click Test to check that it starts.` : `Added ${r.connector.name}. Click Test to check that it starts, then ask for it in any chat.` };
    connFormClear(); $('conn-add-box').open = false;
  } catch (e) { $('conn-note').textContent = e.message; $('conn-note').className = 'small bad-text'; b.textContent = was ? 'Save' : 'Add'; }
  b.disabled = false;
  if (note) refreshConnectors(note);
});

// ---------- 2.69: other programs using the model (the SolidCraft window card went in 2.76) ----------
async function refreshLinks() {
  let sh = null;
  try { sh = await getJson('/api/share'); } catch { return; }
  $('share-on').checked = sh.on;
  $('share-box').hidden = !sh.on;
  if (sh.on) { $('share-url').textContent = sh.url; $('share-model').textContent = sh.model || '(choose a model first)'; $('share-key').textContent = sh.key; }
}
$('share-on').addEventListener('change', async e => { e.target.disabled = true; await api('/api/settings', { method: 'PUT', body: JSON.stringify({ shareModel: e.target.checked }) }).catch(() => {}); e.target.disabled = false; refreshLinks(); });
$('share-new').addEventListener('click', async () => {
  const b = $('share-new');
  if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.textContent = 'Sure? Programs need the new key'; setTimeout(() => { b.classList.remove('confirm'); b.textContent = 'New key'; }, 3000); return; }
  b.disabled = true; await api('/api/settings', { method: 'PUT', body: JSON.stringify({ newShareKey: true }) }).catch(() => {}); b.disabled = false; b.classList.remove('confirm'); b.textContent = 'New key'; refreshLinks();
});
async function copyFrom(b, code) {
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy'; }
  setTimeout(() => { b.textContent = 'Copy'; }, 1500);
}
document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => copyFrom(b, $(b.dataset.copy))));

// 2.217: "How to connect": the steps in another program, with Hermes Agent as the example. Nothing here is sent to a model, and Oakbloom
// neither installs Hermes nor changes its settings. Tried with Hermes 1.1.2 in a terminal on Linux; it refuses a model with room for less than 64,000 tokens.
const HERMES_ROOM = 64000;
async function howToConnect() {
  let sh; try { sh = await getJson('/api/share'); } catch { return; }
  const was = document.activeElement, back = el('div', 'dialog-back'), d = el('div', 'dialog how-dialog'), head = el('div', 'dialog-head'), title = el('h3', null, 'How to connect another program'), body = el('div');
  const shut = () => { back.remove(); document.removeEventListener('keydown', key, true); if (was && was.isConnected) was.focus(); }, key = e => { if (e.key === 'Escape') { e.stopPropagation(); shut(); } };
  title.id = 'how-title'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', title.id);
  const close = button('Close', 'pv-btn', shut); head.append(title, close);
  const row = (name, text) => { const r = el('div', 'share-row'), code = el('code', null, text), b = button('Copy', 'btn-quiet small-btn', () => copyFrom(b, code)); b.setAttribute('aria-label', `Copy ${name || text}`); if (name) r.append(el('span', 'share-k', name)); r.append(code, b); return r; };
  const step = (text, ...more) => { const li = el('li'); li.append(...[].concat(text), ...more); return li; }, small = text => el('p', 'quiet small', text);
  const draw = () => {
    const list = el('ol', 'how-steps'), page = el('a', null, "Hermes' own page"), room = sh.context || 0;
    page.href = 'https://hermesagent.com/docs/getting-started/installation'; page.target = '_blank'; page.rel = 'noopener noreferrer';
    const on = button('Turn on', 'btn-main small-btn', async () => {
      on.disabled = true; on.textContent = 'Turning on…';
      try { await getJson('/api/settings', { method: 'PUT', body: JSON.stringify({ shareModel: true }) }); sh = await getJson('/api/share'); refreshLinks(); draw(); close.focus(); }
      catch { on.disabled = false; on.textContent = 'Try again'; }
    });
    list.append(
      step("Let other programs on this computer use Oakbloom's model.", sh.on ? el('div', 'how-on', '✓ On') : on),
      step(['Install Hermes from ', page, '.']),
      step('Run this in a terminal, and choose “Custom endpoint”:', row('', 'hermes model')),
      step('Paste the address and the key when Hermes asks, and say yes to the model it finds:', ...(sh.on ? [row('Address', sh.url), row('Key', sh.key), row('Model', sh.model || '(choose a model first)')] : [small('They show here when step 1 is on.')])),
      room ? step('At “Context length”, type this number. Left empty, Hermes may guess too high, and a long chat then breaks off.', row('', String(room)))
        : step('At “Context length”, type how many tokens the model has room for. Oakbloom knows the number once the model has answered in a chat: open this again then.'),
      step('Start Hermes, and keep Oakbloom running:', row('', 'hermes')));
    body.replaceChildren(el('p', 'quiet how-lead', 'Many programs with an AI chat can use the model you run in Oakbloom. These steps are for Hermes Agent, an AI agent from Nous Research. Other programs ask for much the same.'));
    if (room && room < HERMES_ROOM) body.append(el('p', 'how-warn', `Hermes needs a model with room for at least ${HERMES_ROOM.toLocaleString('en-US')} tokens. The one you use now has ${room.toLocaleString('en-US')} on this computer, so choose another under Model first. Other programs may work with it.`));
    const tips = el('ul', 'gd-tips');
    for (const t of ['Hermes can change files and run commands on your computer. It asks first only when it finds a command dangerous.', 'After you choose another model in Oakbloom, do steps 3 to 5 again: it may have room for fewer tokens.', 'These steps are tested in a terminal on Linux, not yet on Windows or in Hermes’ desktop app.']) tips.append(el('li', null, t));
    body.append(list, el('h4', null, 'Good to know'), tips, el('h4', null, 'Other programs'), small('Look for “OpenAI-compatible” or “Custom URL” in the program’s settings, and paste the same address, key and model.'));
  };
  draw(); d.append(head, body); back.append(d); back.addEventListener('click', e => { if (e.target === back) shut(); });
  document.addEventListener('keydown', key, true); document.body.append(back); close.focus();
}
$('share-how').addEventListener('click', howToConnect);
