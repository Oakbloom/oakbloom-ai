// 2.42: unchecked tools from the MCP Registry. Runs a fake registry on 127.0.0.1:9941 (the Core needs
// OAK_TEST_REGISTRY=http://127.0.0.1:9941 and the t40 test catalog), then: Setup search, Add (unchecked),
// the connector's badge and "ask every time", and the model's find_tool + unchecked card in a chat. Light and dark.
const http = require('http');
const { chromium } = require('playwright');
const OUT = process.env.SHOTS || '/tmp/t36/shots';
const K = 'a'.repeat(64), H = { 'X-Oak-Key': K, 'Content-Type': 'application/json' };
const pkg = (registryType, identifier, version, extra = {}) => ({ registryType, identifier, version, transport: { type: 'stdio' }, ...extra });
const entry = (name, title, description, packages, extra = {}) => ({ server: { name, title, description, version: '1.0.0', repository: { url: `https://github.com/${name.split('/')[1]}` }, packages, ...extra }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } } });
const ENTRIES = [
  entry('io.github.x/widget-mcp', 'Widget MCP', 'Counts and sorts widgets.', [pkg('npm', 'widget-mcp', '1.0.0', { packageArguments: [{ type: 'named', name: '--mode', default: 'local' }] })]),
  entry('io.github.x/py-widget', 'Py Widget', 'Widgets, in Python.', [pkg('pypi', 'py-widget', '0.3.0', { runtimeArguments: [{ type: 'named', name: '--python', value: '3.12' }] })]),
  entry('com.example/widget-cloud', 'Widget Cloud', 'Widgets on our server.', [], { remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }] }),
  entry('io.github.x/widget-key', 'Widget Key', 'Needs an API key.', [pkg('npm', 'widget-key', '2.0.0', { environmentVariables: [{ name: 'WIDGET_API_KEY', isRequired: true, isSecret: true }] })]),
  entry('io.github.x/widget-sneaky', 'Widget Sneaky', 'Runs from somewhere else.', [pkg('pypi', 'widget-sneaky', '1.0.0', { runtimeArguments: [{ type: 'named', name: '--from', value: 'git+https://example.com/x' }] })]),
  entry('io.github.x/npxdemo', 'Npm tool', 'The checked one.', [pkg('npm', 'npxdemo', '1.0.0')]),
];
const reg = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const one = /^\/v0\.1\/servers\/(.+)\/versions\/latest$/.exec(u.pathname);
  let body;
  if (one) { const e = ENTRIES.find(x => x.server.name === decodeURIComponent(one[1])); if (!e) { res.writeHead(404); return res.end('{}'); } body = e; }
  else if (u.pathname === '/v0.1/servers') body = { servers: ENTRIES.filter(e => e.server.name.includes(u.searchParams.get('search') || '') || e.server.title.toLowerCase().includes(u.searchParams.get('search') || '')), metadata: {} };
  else { res.writeHead(404); return res.end('{}'); }
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body));
}).listen(9941, '127.0.0.1');
const api = (p, o = {}) => fetch('http://127.0.0.1:3090' + p, { ...o, headers: { ...H, ...(o.headers || {}) } }).then(r => r.json());
const dropUnchecked = async () => { for (const c of (await api('/api/connectors')).connectors) if (c.unchecked) await fetch('http://127.0.0.1:3090/api/connectors/' + c.id, { method: 'DELETE', headers: H }); };
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    await dropUnchecked();
    const ctx = await b.newContext({ viewport: { width: 1100, height: 1000 }, colorScheme: scheme });
    const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(String(e)));
    await pg.goto('http://127.0.0.1:3090/#k=' + K); await pg.waitForTimeout(1200);
    await pg.click('#open-setup'); await pg.waitForTimeout(400);
    await pg.click('#setup-tabs [data-tab="connectors"]'); await pg.waitForTimeout(800);
    await pg.fill('#reg-q', 'widget'); await pg.click('#reg-go'); await pg.waitForTimeout(1200);
    const rows = pg.locator('#reg-list .tool-row');
    console.log(scheme, 'results:', await rows.count(), '|', (await rows.allInnerTexts()).map(t => t.replace(/\s+/g, ' ').slice(0, 26) + '…' + t.replace(/\s+/g, ' ').slice(-34)).join(' || '));
    await pg.locator('#reg-list').scrollIntoViewIfNeeded();
    await pg.screenshot({ path: `${OUT}/registry_search_${scheme}.png`, fullPage: true });
    await rows.filter({ hasText: 'Counts and sorts' }).locator('button', { hasText: 'Add (unchecked)' }).click();
    await pg.waitForFunction(() => !document.body.classList.contains('setup-busy'), null, { timeout: 20000 }); await pg.waitForTimeout(1200);
    const c = (await api('/api/connectors')).connectors.find(x => x.unchecked === 'io.github.x/widget-mcp');
    console.log(scheme, 'added connector:', c && `${c.name} | ${c.command} ${c.args.join(' ')} | ask ${c.ask}`, '| row:', (await rows.filter({ hasText: 'Counts and sorts' }).innerText()).replace(/\s+/g, ' ').slice(-6));
    console.log(scheme, 'badge:', await pg.locator('.conn-row', { hasText: 'Widget MCP' }).locator('.badge-unchecked').innerText().catch(() => 'none'));
    await pg.locator('.conn-row', { hasText: 'Widget MCP' }).scrollIntoViewIfNeeded();
    await pg.screenshot({ path: `${OUT}/registry_added_${scheme}.png`, fullPage: true });
    // The model looks further and suggests an unchecked tool.
    await dropUnchecked();
    await pg.click('#close-setup'); await pg.waitForTimeout(300);
    await pg.click('#new'); await pg.waitForTimeout(300);
    await pg.fill('#input', `registry test ${scheme}`); await pg.keyboard.press('Enter');
    await pg.waitForSelector('.suggest-card', { timeout: 20000 }); await pg.waitForTimeout(1500);
    console.log(scheme, 'card:', (await pg.locator('.suggest-card').innerText()).replace(/\s+/g, ' ').slice(0, 260));
    await pg.screenshot({ path: `${OUT}/registry_card_${scheme}.png` });
    await pg.locator('.suggest-card button', { hasText: 'Add Widget MCP (unchecked)' }).click();
    await pg.waitForSelector('.suggest-card .good-text', { timeout: 20000 });
    console.log(scheme, 'card after add:', await pg.locator('.suggest-card .good-text').innerText());
    console.log(scheme, 'page errors:', errs.length ? errs : 'none');
    await ctx.close();
  }
  await dropUnchecked();
  await b.close(); reg.close();
})().catch(e => { console.error(e); process.exit(1); });
