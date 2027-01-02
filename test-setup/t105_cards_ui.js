// 2.105 in the real Core with the fake engine: Setup > Model has one card per model, a Standard/Uncensored switch in each,
// and one button for the version shown. Starts its own Core and engine for every computer it checks.
//   node test-setup/t105_cards_ui.js   (SHOTS=folder for screenshots, ONLY=laptop,small for some)
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const setup = require('../app/core/lib/setup');
const OUT = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'oak105-shots-'));
const G = 1024 ** 3, Q = setup.MODEL, N = setup.GLIMMER, S = setup.MODELS.find(m => m !== Q);
const wait = ms => new Promise(r => setTimeout(r, ms));
const kidsAll = [];
let bad = 0, port = Number(process.env.PORT0) || 3190;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };

async function computer({ ram, card, models, settings, engine = true, drafter = false, ini }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak105-')), core = port++, llama = core + 100;
  fs.writeFileSync(path.join(dir, 'hw.json'), JSON.stringify({ cpu: 'Test', ram: ram * G, gpu: { name: 'Test card', vendor: 'intel', vram: card * G }, gpus: [{ name: 'Test card', vendor: 'intel', vram: card * G }], freeDisk: 900 * G, diskName: 'C' }));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const file = path.join(dir, 'data', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ welcomed: true, ...settings }));
  if (ini) fs.writeFileSync(path.join(dir, 'data', 'models.ini'), ini(dir));
  // Gemma's guess-ahead file, already here (an empty file of its size), and an engine that knows it.
  if (drafter) for (const { drafter: d } of setup.GEMMAS) { const to = path.join(dir, 'data', 'drafters'); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, d.name), ''); fs.truncateSync(path.join(to, d.name), d.bytes); }
  const env = { ...process.env, ...(drafter ? { OAK_ENGINE_OPTIONS: 'fitCtx,ngramMod,draftMtp' } : {}), HOME: dir, FRESH: '1', OAK_FAKE_MODELS: models.join(','), OAK_REQS: path.join(dir, 'reqs.jsonl'), OAK_TEST_HARDWARE: path.join(dir, 'hw.json'),
    OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(core), OAK_TOKEN: 'a'.repeat(64), OAK_ENGINE_URL: `http://127.0.0.1:${llama}` };
  const log = fs.openSync(path.join(dir, 'log'), 'a');
  const kids = [...(engine ? [spawn('python3', [path.join(__dirname, 'fake_llama.py'), String(llama)], { env, stdio: ['ignore', log, log] })] : []), spawn('node', [path.join(__dirname, '../app/core/core.js')], { env, stdio: ['ignore', log, log] })];
  kidsAll.push(...kids);
  for (let i = 0; i < 80; i++) {   // until both answer
    await wait(150);
    try { if (engine) await fetch(`http://127.0.0.1:${llama}/health`); await fetch(`http://127.0.0.1:${core}/`); break; } catch { /* not yet */ }
  }
  return { url: `http://127.0.0.1:${core}/#k=${'a'.repeat(64)}`, settings: () => JSON.parse(fs.readFileSync(file, 'utf8')), reqs: () => fs.readFileSync(path.join(dir, 'reqs.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)), ini: () => setup.iniSections(fs.readFileSync(path.join(dir, 'data', 'models.ini'), 'utf8')), has: f => fs.existsSync(path.join(dir, 'data', f)), log: () => fs.readFileSync(path.join(dir, 'log'), 'utf8'), stop: async () => { kids.forEach(k => k.kill()); await wait(400); } };
}
const b0 = chromium.launch();
async function open(pc, scheme = 'dark') {
  const ctx = await (await b0).newContext({ viewport: { width: 1100, height: 760 }, colorScheme: scheme, deviceScaleFactor: 2 });
  const pg = await ctx.newPage(); pg.setDefaultTimeout(12000); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  if (process.env.LOOK !== 'gnome') await pg.route('**/gnome.css', r => r.fulfill({ contentType: 'text/css', body: '' }));   // the Windows look
  await pg.goto(pc.url); await pg.waitForTimeout(900);
  await pg.click('#open-setup'); await pg.click('#setup-tabs [data-tab="models"]'); await pg.locator('#picks .m-card').first().waitFor(); await pg.waitForTimeout(500);
  return pg;
}
const card = (pg, name) => pg.locator('#picks .m-card', { has: pg.locator('.m-name', { hasText: name }) });
const text = async l => (await l.innerText()).replace(/\s+/g, ' ');
const shot = (pg, n) => pg.screenshot({ path: path.join(OUT, `${n}.png`) });
const both = async (pc, n) => { for (const c of ['light', 'dark']) { const p = await open(pc, c); await shot(p, `${n}_${c}`); await p.context().close(); } };

async function mine() {
  // A new laptop (24 GB card, 64 GB): both Qwen 4 versions here, the uncensored one in use, Glimmer not downloaded.
  const pc = await computer({ ram: 63.9, card: 23.9, models: [Q.id, Q.uncensored.id], settings: { uncensored: true, uncensoredAccepted: 'x' }, drafter: true });
  await both(pc, 'now');
  let pg = await open(pc), q = card(pg, 'Qwen 4'), n = card(pg, 'Muse Glimmer 1.5');
  check(/Best for questions and chat/.test(await text(q)) && /Best for files, code and CAD/.test(await text(n)) && !/Best for/.test(await text(card(pg, 'Gemma 4 12B'))) && /Changing takes about 20 seconds/.test(await text(pg.locator('#unc-about'))), '24 GB card: what Qwen 4 and Glimmer are best for');
  check(/Speed Medium/.test(await text(n)), 'Glimmer has a speed');
  check(await q.evaluate(e => e.classList.contains('on')) && /In use/.test(await text(q)) && /OS.Software/.test(await text(q)), 'uncensored Qwen 4 in use, as before the update');
  check(await n.locator('button', { hasText: 'Download' }).count() === 1, 'Glimmer offers Download');
  await q.locator('[data-version="std"]').click();
  check(await q.locator('button', { hasText: /^Use$/ }).count() === 1 && /✓ Uncensored/.test(await text(q)), 'Standard shows Use; the switch still marks what is in use');
  check(pc.settings().uncensored === true, 'looking at a version changes nothing');
  // 2.225: the context size, on the card of the version shown; for both versions.
  const pick = () => q.locator('.m-ctx select');
  check(await pick().inputValue() === '65536' && /65,536 tokens/.test(await text(q)) && /large context keeps much more/.test(await text(pg.locator('#unc-about'))) && await n.locator('.m-ctx').count() === 0 && await card(pg, 'Gemma 4 12B').locator('.m-ctx').count() === 0, 'Qwen 4 offers a context size, models that are not here do not');
  await pick().selectOption('131072'); await pg.locator('#hint', { hasText: 'large context at your next question' }).waitFor().catch(() => {}); await pg.waitForTimeout(600);
  check(await pick().inputValue() === '131072' && [Q.id, Q.uncensored.id].every(id => pc.ini()[id]['ctx-size'] === '131072'), 'Large is saved for both versions, and shown');
  await shot(pg, 'large_dark'); await pick().selectOption('65536'); await pg.waitForTimeout(900); check(pc.ini()[Q.id]['ctx-size'] === '65536', 'and back to Standard');
  await shot(pg, 'look_dark');
  await q.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().uncensored === false && /✓ Standard/.test(await text(q)), 'Use switches to the standard version');
  // Download Glimmer's uncensored version: warning first, progress in the card, then Use.
  await n.locator('[data-version="unc"]').click(); await n.locator('button', { hasText: 'Download' }).click();
  check(/Muse Glimmer 1.5, changed by nokeep/.test(await text(pg.locator('#unc-dialog'))) && /Meta/.test(await text(pg.locator('#unc-dialog'))), 'the warning names this version');
  await shot(pg, 'warning_dark');
  await pg.click('#unc-no'); await pg.waitForTimeout(200);
  check(await pg.locator('#unc-dialog').isHidden() && await n.locator('button', { hasText: 'Download' }).count() === 1, 'Cancel downloads nothing');
  await n.locator('button', { hasText: 'Download' }).click(); await pg.click('#unc-yes');
  await n.locator('.inline-job').waitFor(); await pg.waitForTimeout(1500); await shot(pg, 'downloading_dark');
  await n.locator('button', { hasText: /^Use$/ }).waitFor({ timeout: 30000 });
  check(pc.settings().alt === '' && /✓ Standard/.test(await text(q)), 'the download did not switch models');
  await n.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().alt === N.id && pc.settings().uncensored === true && await n.evaluate(e => e.classList.contains('on')) && !(await q.evaluate(e => e.classList.contains('on'))), 'Use switches to uncensored Glimmer');
  check(await pg.locator('#input').getAttribute('placeholder') === 'Ask Glimmer…', 'the window names it');
  const ni = pc.ini()[N.uncensored.id] || {}, asked = pc.reqs().filter(r => r.download === N.uncensored.id);
  check(ni['ctx-size'] === '65536' && ni['spec-type'] === 'draft-dflash2' && ni['spec-draft-n-max'] === '15' && !ni['model-draft'], `its settings: ${JSON.stringify(ni)}`);
  check(asked.length === 1 && String(asked[0].sidecars) === 'mmproj,dflash', 'the engine was asked for its picture and guess-ahead files too');
  await both(pc, 'glimmer');
  // Gemma, the fast one: download, Use, and the chat names it.
  const g = card(pg, 'Gemma 4 12B');
  await g.locator('button', { hasText: 'Download' }).click(); await g.locator('button', { hasText: /^Use$/ }).waitFor({ timeout: 30000 });
  await g.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().alt === setup.GEMMA.id && pc.settings().uncensored === false && /Gemma 4 12B/.test(await text(pg.locator('#foot'))) && await pg.locator('#input').getAttribute('placeholder') === 'Ask Gemma…', 'Use switches to Gemma, and the window names it');
  const gi = pc.ini()[setup.GEMMA.id] || {};
  check(gi['spec-type'] === 'draft-mtp' && gi['ctx-size'] === '65536' && gi['spec-draft-n-max'] === String(setup.GEMMA.drafter.ahead) && /drafters.mtp-gemma-4-12B-it-Q4_0\.gguf$/.test(gi['model-draft']), `Gemma guesses ahead: ${JSON.stringify(gi)}`);
  await both(pc, 'gemma');
  await g.locator('[data-version="unc"]').click(); await g.locator('button', { hasText: 'Download' }).click(); await pg.click('#unc-yes'); await g.locator('button', { hasText: /^Use$/ }).waitFor({ timeout: 30000 });
  check((pc.ini()[setup.GEMMA.uncensored.id] || {})['model-draft'] === gi['model-draft'], 'so does its uncensored version, with the same file');
  await n.locator('[data-version="unc"]').click(); await n.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  // Remove, two clicks: Qwen 4 takes over.
  await n.locator('button.remove').click(); check(/Delete (18|19) GB\?/.test(await text(n)), 'Remove asks first'); await shot(pg, 'remove_dark');
  await n.locator('button.remove').click(); await pg.waitForTimeout(3500);
  check(/Not downloaded/.test(await text(n)) && await q.evaluate(e => e.classList.contains('on')), 'after Remove, Qwen 4 is in use');
  check(!pg.errs.length, `page errors: ${pg.errs.join(' | ') || 'none'}`);
  await pg.context().close(); pg = await open(pc); await pg.setViewportSize({ width: 560, height: 1000 }); await pg.waitForTimeout(300); await shot(pg, 'narrow_dark'); await pg.context().close();
  await pc.stop();
}
async function fromNano() {
  // The test PC after the update to 2.117: uncensored Mistral 5 Nano was in use. Qwen 4 takes over; Nano's files can be removed.
  const old = ['unsloth/NemoChonk-Nano-95B-A7B-Preview-GGUF:Q4_K_XL', 'synthetic0x/NemoChonk-Nano-95B-A7B-Heretic-GGUF:MXFP4_MOE'];
  const pc = await computer({ ram: 63.9, card: 11.3, models: [Q.id, Q.uncensored.id, ...old], settings: { alt: old[0], uncensored: true, uncensoredAccepted: 'x' },
    ini: () => old.map(id => `[${id}]\r\nctx-size = 32768\r\nspec-type = none\r\nreasoning-effort = low\r\nreasoning-budget = 1024\r\n`).join('') });
  await both(pc, 'from_nano'); const pg = await open(pc), n = card(pg, 'Muse Glimmer 1.5');
  check(await card(pg, 'Mistral').count() === 0 && await card(pg, 'Qwen 4').locator('.in-use').count() === 1, 'Nano was in use: its card is gone, Qwen 4 is in use');
  check(/Needs a graphics card with 24 GB./.test(await text(n)) && await n.locator('button').count() === 0, '12 GB card: Glimmer is greyed with the reason');
  check(await pg.evaluate(async () => (await (await api('/api/setup')).json()).oldModels.length) === 2, "Nano's files are listed as old model files");
  await shot(pg, 'from_nano_old'); await pg.context().close(); await pc.stop();
}
async function from1050() {
  // 2.105.0 wrote Gemma's section without a context; and a section whose guess-ahead file is gone loses it.
  for (const lost of [false, true]) {
    const pc = await computer({ ram: 63.9, card: 11.3, models: [setup.GEMMA.id], settings: { alt: setup.GEMMA.id }, drafter: !lost,
      ini: dir => `[${setup.GEMMA.id}]\r\nspec-type = draft-mtp\r\nspec-draft-n-max = 3\r\nmodel-draft = ${path.join(dir, 'data', 'drafters', setup.GEMMA.drafter.name)}\r\n` });
    const pg = await open(pc), s = pc.ini()[setup.GEMMA.id] || {};
    check(lost ? !s['model-draft'] && !s['spec-type'] : s['ctx-size'] === '65536' && s['spec-type'] === 'draft-mtp', `${lost ? 'guess-ahead file gone' : 'update from 2.105.0'}: ${JSON.stringify(s)}`);
    if (!lost) {   // deleted while the engine runs: the next question is still answered, without guessing ahead
      fs.rmSync(s['model-draft']);
      await pg.click('#close-setup, button:has-text("Back to chat")'); await pg.fill('#input', 'hello there'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(4000);
      const after = pc.ini()[setup.GEMMA.id] || {}, body = await pg.locator('body').innerText();
      check(!after['model-draft'] && !after['spec-type'] && after['ctx-size'] === '65536' && !/failed to load/i.test(body), `deleted while running: still answers ${JSON.stringify(after)}`);
      await shot(pg, 'healed');
    }
    await pg.context().close(); await pc.stop();
  }
}
async function fresh() {
  // A new computer: only the standard Qwen 4 has the green button; an uncensored first download is used at once.
  const pc = await computer({ ram: 63.9, card: 11.3, models: [], settings: {} });
  await both(pc, 'fresh'); const pg = await open(pc);
  check(await pg.locator('#picks .m-card .btn-main').count() === 1 && await card(pg, 'Qwen 4').locator('.btn-main', { hasText: 'Download' }).count() === 1, 'one green button: Qwen 4');
  check(await pg.locator('#picks .m-card.on').count() === 0, 'nothing is marked in use');
  await card(pg, 'Qwen 4').locator('[data-version="unc"]').click(); await card(pg, 'Qwen 4').locator('button', { hasText: 'Download' }).click(); await pg.click('#unc-yes');
  await card(pg, 'Qwen 4').locator('.in-use').waitFor({ timeout: 30000 });
  check(pc.settings().uncensored === true, 'the first model downloaded is used');
  await pg.context().close(); await pc.stop();
}
const mem16 = () => lowMemory(23.9, N), mem16gemma = () => lowMemory(11.3, setup.GEMMA), mem16e4b = () => lowMemory(8, setup.GEMMA_SMALL);
async function lowMemory(gb, M) {
  // 16 GB of memory is too little for Qwen 4, so the first guide sets up the model that fits the card (it said "too small").
  const pc = await computer({ ram: 15.8, card: gb, models: [], settings: { welcomed: false }, drafter: true }), at = `${gb} GB card, 16 GB memory`;
  for (const c of ['light', 'dark']) {
    const ctx = await (await b0).newContext({ viewport: { width: 1100, height: 760 }, colorScheme: c, deviceScaleFactor: 2 }), pg = await ctx.newPage(); pg.setDefaultTimeout(30000);
    await pg.goto(pc.url); await pg.locator('#wl-go').waitFor(); await shot(pg, `mem16_${M.short}_${gb}_${c}`);
    if (c === 'dark') {
      check((await text(pg.locator('#wl-plan'))).includes(M.name.replace(/ E?\d+B$/, '')) && !/too small/.test(await text(pg.locator('#welcome'))), `${at}: the guide offers ${M.name}`);
      if (await pg.locator('#wl-voice').isChecked()) await pg.locator('#wl-voice').uncheck();
      await pg.click('#wl-go'); await pg.waitForFunction(() => !document.getElementById('wl-go').disabled && wl.done); await pg.click('#wl-go');
      await pg.waitForFunction(n => document.getElementById('input').placeholder.startsWith(`Ask ${n}`), M.short);
      check(!pc.settings().alt && (pc.ini()[M.id] || {})['ctx-size'] === String(setup.presetOf(M, { ram: 15.8 * G, gpu: { vram: gb * G } })['ctx-size']), `${at}: downloaded and in use, without a stored choice`);
    }
    await ctx.close();
  }
  const pg = await open(pc), n = card(pg, M.name);
  check((await text(pg.locator('#picks .m-card').first())).includes(M.name) && await n.locator('.in-use').count() === 1, `${at}: ${M.name} comes first and is in use`);
  check(!/Best for|Changing takes/.test(await text(pg.locator('#picks')) + await text(pg.locator('#unc-about'))) && /32 GB of memory/.test(await text(card(pg, 'Qwen 4').locator('.m-lack'))), `${at}: no "Best for" where Qwen 4 does not run, and it says why`);
  check(!pg.errs.length, `page errors: ${pg.errs.join(' | ') || 'none'}`);
  await pg.context().close(); await pc.stop();
}
async function small() {
  // A 32 GB laptop: Glimmer greyed with the reason; the smaller Qwen 4.
  const pc = await computer({ ram: 31.7, card: 8, models: [S.id], settings: {} });
  await both(pc, 'small'); const pg = await open(pc), n = card(pg, 'Muse Glimmer 1.5');
  check(/Needs a graphics card with 24 GB./.test(await text(n)) && await n.locator('button').count() === 0, 'Glimmer is greyed with the reason, no buttons');
  check(!/Best for/.test(await text(pg.locator('#picks'))) && await pg.locator('#swap-about').isHidden(), 'no "Best for" on a smaller card');
  check(await card(pg, 'Qwen 4').locator('.in-use').count() === 1, 'the smaller Qwen 4 is in use');
  check(await card(pg, 'Gemma 4 12B').count() === 0 && await card(pg, 'Gemma 4 E4B').locator('button', { hasText: 'Download' }).count() === 1 && /Fastest/.test(await text(card(pg, 'Gemma 4 E4B'))), 'the fast Gemma there is the E4B (2.107.2)');
  const r = await pg.evaluate(async id => (await api('/api/setup/model', { method: 'POST', body: JSON.stringify({ id }) })).status, N.id);
  check(r === 400, 'the Core refuses Glimmer there');
  const u = await pg.evaluate(async id => (await api('/api/setup/model', { method: 'POST', body: JSON.stringify({ id }) })).status, S.uncensored.id);
  check(u === 403, 'the Core refuses an uncensored download before the warning is accepted');
  await pg.context().close(); await pc.stop();
}
async function laptop() {
  // 2.107: a 6 GB card: Gemma 4 E4B is this computer's model, first in the list, used without choosing it.
  const E = setup.GEMMA_SMALL, pc = await computer({ ram: 31.7, card: 6, models: [], settings: {}, drafter: true });
  await both(pc, 'laptop_new'); let pg = await open(pc), e = card(pg, 'Gemma 4 E4B');
  check(/Gemma 4 E4B/.test(await text(pg.locator('#picks .m-card').first())) && await pg.locator('#picks .m-card .btn-main').count() === 1 && await e.locator('.btn-main', { hasText: 'Download' }).count() === 1, '6 GB card: Gemma 4 E4B first, with the green button');
  check(await card(pg, 'Gemma 4 12B').count() === 0 && /8 GB/.test(await text(card(pg, 'Qwen 4').locator('.m-lack'))), '6 GB card: one Gemma, and Qwen 4 says what it needs');
  await e.locator('button', { hasText: 'Download' }).click(); await e.locator('.in-use').waitFor({ timeout: 30000 });
  check(!pc.settings().alt && /Gemma 4 E4B/.test(await text(pg.locator('#foot'))) && await pg.locator('#input').getAttribute('placeholder') === 'Ask Gemma…', 'in use at once, automatic (no choice stored)');
  const s = pc.ini()[E.id] || {};
  check(s['ctx-size'] === '32768' && s['spec-type'] === 'draft-mtp' && /mtp-gemma-4-E4B-it-Q4_0\.gguf$/.test(s['model-draft']) && !s['chat-template-file'], `its settings: ${JSON.stringify(s)}`);
  await both(pc, 'laptop');
  await e.locator('[data-version="unc"]').click(); await e.locator('button', { hasText: 'Download' }).click();
  check(/Gemma 4 E4B, changed by SC117/.test(await text(pg.locator('#unc-dialog'))), 'the warning names SC117');
  await shot(pg, 'laptop_warning_dark'); await pg.click('#unc-yes'); await e.locator('button', { hasText: /^Use$/ }).waitFor({ timeout: 30000 });
  await e.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().uncensored === true && /✓ Uncensored/.test(await text(e)), 'Use switches to its uncensored version');
  const u = pc.ini()[E.uncensored.id] || {};
  check(u['model-draft'] === s['model-draft'] && /templates.gemma-4-E4B-it\.jinja$/.test(u['chat-template-file'] || '') && pc.has('templates/gemma-4-E4B-it.jinja'), `uncensored settings: ${JSON.stringify(u)}`);
  await both(pc, 'laptop_unc');
  // Deleted by hand while the engine runs: put back, and the question is answered.
  fs.rmSync(u['chat-template-file']);
  await pg.click('#close-setup, button:has-text("Back to chat")'); await pg.fill('#input', 'hello there'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(4000);
  check(pc.has('templates/gemma-4-E4B-it.jinja') && !/failed to load/i.test(await pg.locator('body').innerText()), 'chat template deleted while running: put back, still answers');
  check(!pg.errs.length, `page errors: ${pg.errs.join(' | ') || 'none'}`);
  await pg.context().close(); await pc.stop();
}
async function laptop8() {
  // An 8 GB laptop after the update to 2.107.2: the 12B in use stays in use, and can still be used or removed.
  const B = setup.GEMMA, E = setup.GEMMA_SMALL, pc = await computer({ ram: 31.7, card: 8, models: [S.id, B.id, E.id], settings: { alt: B.id } });
  await both(pc, 'laptop8'); const pg = await open(pc), ob = pg.locator('#other-model');
  check(/Also on this computer: Gemma 4 12B Q4_0, slow on this graphics card/.test(await text(ob)) && await ob.locator('.in-use').count() === 1 && await pg.locator('#picks .m-card.on').count() === 0, '8 GB: the 12B stays in use after the update');
  await card(pg, 'Gemma 4 E4B').locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().alt === E.id && await card(pg, 'Gemma 4 E4B').locator('.in-use').count() === 1 && await ob.locator('button').count() === 2, 'Use on the E4B; the 12B then has Use and Remove');
  await both(pc, 'laptop8_e4b');
  await ob.locator('button', { hasText: /^Use$/ }).click(); await pg.waitForTimeout(900);
  check(pc.settings().alt === B.id && await ob.locator('.in-use').count() === 1, 'the 12B can still be used');
  check(!pg.errs.length, `page errors: ${pg.errs.join(' | ') || 'none'}`);
  await pg.context().close(); await pc.stop();
}
async function newCard() {
  // From a 6 GB to a 12 GB card: Qwen 4 is the model again, and the E4B left behind can be removed.
  const pc = await computer({ ram: 63.9, card: 11.3, models: [setup.GEMMA_SMALL.id, Q.id], settings: {} });
  await both(pc, 'new_card'); const pg = await open(pc), ob = pg.locator('#other-model');
  check(await card(pg, 'Qwen 4').locator('.in-use').count() === 1 && await card(pg, 'Gemma 4 12B').count() === 1 && await card(pg, 'Gemma 4 E4B').count() === 0, 'bigger card: Qwen 4 in use, Gemma is the 12B');
  check(/Also on this computer: Gemma 4 E4B Q4_0, the other size/.test(await text(ob)) && await ob.locator('button').count() === 2, 'the E4B left behind can be removed');
  await pg.context().close(); await pc.stop();
}
async function off() {
  // The engine is off: nobody knows what is downloaded, so one line with a Start button and no buttons in the cards.
  const pc = await computer({ ram: 63.9, card: 11.3, models: [], settings: {}, engine: false });
  await both(pc, 'off'); const pg = await open(pc);
  check(/The engine is off/.test(await text(pg.locator('#model-note'))) && await pg.locator('#model-note button', { hasText: 'Start the engine' }).count() === 1, 'engine off: one line with Start the engine');
  check(await pg.locator('#picks .m-foot button').count() === 0 && await pg.locator('#picks .m-card.on').count() === 0, 'engine off: nothing to press in the cards');
  await pg.context().close(); await pc.stop();
}
// The computers have their own Core, engine and data folder, so they run at the same time.
(async () => {
  const all = { mine, mem16, mem16gemma, mem16e4b, fromNano, fresh, small, laptop, laptop8, newCard, off, from1050 };
  await Promise.all(Object.keys(all).filter(k => !process.env.ONLY || process.env.ONLY.split(',').includes(k)).map(k => all[k]()));
  await (await b0).close(); console.log(bad ? `${bad} failed` : 't105_cards_ui: ok', OUT); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); kidsAll.forEach(k => k.kill()); process.exit(1); });
