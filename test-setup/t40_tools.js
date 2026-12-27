// 2.40: the checked tool list (Setup → Connectors) and the model's suggest_tool card. Needs the Core with
// OAK_TEST_TOOLS=test-setup/tools_catalog.js and the test zip served on 127.0.0.1:9940.
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64);
const H = { 'X-Oak-Key': K, 'Content-Type': 'application/json' };
const fs = require('fs'), path = require('path');
const SRV = '/tmp/t40/srv', ZIP = 'http://127.0.0.1:9940/demo.zip';
const SUM = '2437c68eb89223b0242cac38f3cd1fb8feeb0c25edd6d5047a9f61eacf386e45';
const put = (p, j) => { fs.mkdirSync(path.dirname(path.join(SRV, p)), { recursive: true }); fs.writeFileSync(path.join(SRV, p), JSON.stringify(j)); };
// What npm, PyPI and GitHub would answer, with the versions given.
function sources(demo, npx, helper = '0.1') {
  put(`github/repos/x/demo/releases/latest`, { tag_name: 'v' + demo, assets: [{ name: `demo-${demo}.zip`, browser_download_url: ZIP, size: 179, digest: 'sha256:' + SUM }] });
  put(`github/repos/x/bad/releases/latest`, { tag_name: 'v1.0', assets: [{ name: 'bad.zip', browser_download_url: ZIP, size: 179, digest: 'sha256:' + '0'.repeat(64) }] });
  put(`github/repos/x/nodig/releases/latest`, { tag_name: 'v1.0', assets: [{ name: 'nodig.zip', browser_download_url: ZIP, size: 179 }] });
  put(`pypi/pypi/helper/json`, { info: { version: helper }, urls: [{ filename: `helper-${helper}-py3-none-win_amd64.whl`, url: ZIP, size: 179, digests: { sha256: SUM } }] });
  put(`pypi/pypi/needer/json`, { info: { version: '2.0' }, urls: [] });
  put(`npm/npxdemo/latest`, { version: npx });
  put(`npm/needsprog/latest`, { version: '1.0' });
}
const api = (p, o = {}) => fetch('http://127.0.0.1:3090' + p, { ...o, headers: { ...H, ...(o.headers || {}) } }).then(r => r.json());
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    sources('1.0.0', '1.0.0');
    fs.rmSync('/tmp/t36/root/tools', { recursive: true, force: true });
    for (const id of ['demo', 'needer', 'helper', 'npxdemo']) await api('/api/tools/' + id, { method: 'DELETE' }).catch(() => {});
    const ctx = await b.newContext({ viewport: { width: 1100, height: 1000 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(800);
    await pg.screenshot({ path: `${OUT}/tools_list_${scheme}.png`, fullPage: true });
    const row = name => pg.locator('.tool-row', { hasText: name });
    const addAndWait = async name => {
      await row(name).locator('button', { hasText: 'Add' }).click();
      await pg.waitForFunction(n => { const r = [...document.querySelectorAll('.tool-row, .inline-job')].find(x => x.textContent.includes(n) || x.classList.contains('inline-job')); return !document.body.classList.contains('setup-busy'); }, name, { timeout: 20000 });
      await pg.waitForTimeout(700);
    };
    await addAndWait('Demo CAD');
    console.log(scheme, 'demo row:', (await row('Demo CAD').innerText()).replace(/\s+/g, ' ').slice(-40), '| connector there:', await pg.locator('.conn-row', { hasText: 'Demo CAD' }).count());
    await row('Broken download').locator('button', { hasText: 'Add' }).click(); await pg.waitForTimeout(2500);
    await pg.waitForTimeout(500);
    console.log(scheme, 'broken:', (await row('Broken download').locator('.tool-err').innerText().catch(() => 'no error shown')).slice(0, 140), '| card at the top:', await pg.locator('#setup-job').isVisible());
    await pg.screenshot({ path: `${OUT}/tools_bad_${scheme}.png`, fullPage: true });
    await row('Needs a program').locator('button', { hasText: 'Add' }).click(); await pg.waitForTimeout(2500);
    console.log(scheme, 'needs program:', (await row('Needs a program').locator('.tool-err').innerText().catch(() => 'no error shown')).slice(0, 140));
    await row('No checksum').locator('button', { hasText: 'Add' }).click(); await pg.waitForTimeout(2500);
    console.log(scheme, 'no checksum:', (await row('No checksum').locator('.tool-err').innerText().catch(() => 'no error shown')).slice(0, 140));
    await addAndWait('Npm tool');
    // A newer version comes out: Update buttons after the next look-up.
    sources('1.1.0', '1.1.0');
    await pg.click('#setup-tabs [data-tab="models"]'); await pg.click('#close-setup'); await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(2500);
    console.log(scheme, 'update buttons:', await pg.locator('.tool-row button', { hasText: 'Update to 1.1.0' }).count());
    await pg.screenshot({ path: `${OUT}/tools_update_${scheme}.png`, fullPage: true });
    await row('Demo CAD').locator('button', { hasText: 'Update' }).click(); await pg.waitForTimeout(3000);
    await row('Npm tool').locator('button', { hasText: 'Update' }).click(); await pg.waitForTimeout(3000);
    const ts = await api('/api/tools');
    const cs = await api('/api/connectors');
    console.log(scheme, 'after update: demo', ts.tools.find(t => t.id === 'demo').version, '| npm connector', (cs.connectors.find(c => c.tool === 'npxdemo') || {}).toolVersion,
      '| old demo folder gone:', !fs.existsSync('/tmp/t36/root/tools/demo/1.0.0'));
    await pg.waitForTimeout(3500);
    await row('A tool that needs the helper').locator('button', { hasText: 'Add' }).click(); await pg.waitForFunction(() => !document.body.classList.contains('setup-busy'), null, { timeout: 20000 }); await pg.waitForTimeout(700);
    console.log(scheme, 'needer:', (await row('A tool that needs the helper').innerText()).replace(/\s+/g, ' ').slice(-30), '| helper:', (await row('Runs the tools').innerText()).replace(/\s+/g, ' ').slice(-30));
    await pg.screenshot({ path: `${OUT}/tools_added_${scheme}.png`, fullPage: true });
    // The helper can't be removed while a tool runs with it; a helper update moves that tool's connector along.
    const del = await fetch('http://127.0.0.1:3090/api/tools/helper', { method: 'DELETE', headers: H });
    console.log(scheme, 'remove helper while used:', del.status, (await del.json()).error);
    sources('1.1.0', '1.1.0', '0.2');
    await pg.click('#setup-tabs [data-tab="models"]'); await pg.click('#close-setup'); await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(2500);
    await row('Runs the tools').locator('button', { hasText: 'Update' }).click(); await pg.waitForTimeout(3000);
    const nc = (await api('/api/connectors')).connectors.find(c => c.tool === 'needer');
    console.log(scheme, 'after helper update: needer runs with', nc.args[2].replace('/tmp/t36/root/tools/', ''), '| old helper gone:', !fs.existsSync('/tmp/t36/root/tools/helper/0.1'));
    const tst = await api('/api/connectors/test', { method: 'POST', body: JSON.stringify({ id: nc.id }) }).catch(e => ({ error: e.message }));
    console.log(scheme, 'needer test:', tst.ok ? `ok, ${tst.tools.length} tools` : JSON.stringify(tst).slice(0, 120));
    await pg.screenshot({ path: `${OUT}/tools_helper_${scheme}.png`, fullPage: true });
    // 2.41: a tool with an add-on shows what is left to do; Remove says what stays.
    await row('Has an add-on inside').locator('button', { hasText: 'Add' }).click(); await pg.waitForFunction(() => !document.body.classList.contains('setup-busy'), null, { timeout: 20000 }); await pg.waitForTimeout(900);
    console.log(scheme, 'add-on row next step:', await row('Has an add-on inside').locator('.tool-next').innerText().catch(() => 'none'));
    await row('Has an add-on inside').scrollIntoViewIfNeeded();
    await pg.screenshot({ path: `${OUT}/tools_addon_${scheme}.png`, fullPage: true });
    const rmb = row('Has an add-on inside').locator('button', { hasText: 'Remove' }); await rmb.click(); await rmb.click(); await pg.waitForTimeout(1200);
    console.log(scheme, 'add-on removed:', await row('Has an add-on inside').locator('.tool-err').innerText().catch(() => 'no message'));
    await pg.click('#close-setup'); await pg.waitForTimeout(300);
    // The model suggests Demo CAD (removed first), the user adds it from the card.
    await api('/api/tools/demo', { method: 'DELETE' });
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.selectOption('#model', 'Qwen4-35B-A3B-IQ4_XS');
    await pg.fill('#input', `suggest test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.suggest-card', { timeout: 15000 }); await pg.waitForTimeout(1500);
    await pg.screenshot({ path: `${OUT}/tools_card_${scheme}.png` });
    await pg.locator('.suggest-card button', { hasText: 'Add Demo CAD' }).click();
    await pg.waitForSelector('.suggest-card .good-text', { timeout: 20000 });
    console.log(scheme, 'card after add:', await pg.locator('.suggest-card .good-text').innerText());
    await pg.screenshot({ path: `${OUT}/tools_card_added_${scheme}.png` });
    await pg.reload(); await pg.waitForTimeout(1500);
    await pg.locator('#chats .chat, #chat-list a, .chat-item').first().click().catch(() => {});
    await pg.waitForTimeout(1500);
    console.log(scheme, 'after reload:', await pg.locator('.suggest-card').first().innerText().catch(() => 'no card').then(t => t.replace(/\s+/g, ' ').slice(-50)));
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
