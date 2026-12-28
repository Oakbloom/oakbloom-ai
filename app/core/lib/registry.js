// Oakbloom Core - 2.42: the second layer of the tool list. Looks tools up in the official MCP Registry
// (registry.modelcontextprotocol.io). Listing there is NOT a check: these are shown as unchecked, run on this
// computer only (npm or PyPI packages over stdio; servers that run elsewhere are left out), are pinned to the
// version the registry names, and ask before every action. Nothing is added without the user's click.
'use strict';

const BASE = process.env.OAK_TEST_REGISTRY || 'https://registry.modelcontextprotocol.io';
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();   // url -> { at, data }

async function getJson(url) {
  const c = cache.get(url);
  if (c && Date.now() - c.at < CACHE_MS) return c.data;
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': 'Oakbloom', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }); }
  catch { throw new Error('could not reach the MCP Registry'); }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`the MCP Registry answered HTTP ${r.status}`);
  const data = await r.json();
  cache.set(url, { at: Date.now(), data });
  return data;
}

// One registry entry -> what Oakbloom can do with it. plan.ok = can be added with one click.
function describe(entry, catalog = []) {
  const s = entry && entry.server; if (!s || !s.name) return null;
  const meta = ((entry._meta || {})['io.modelcontextprotocol.registry/official']) || {};
  if (meta.status && meta.status !== 'active') return null;
  const pkgs = (s.packages || []).filter(p => p && ['npm', 'pypi'].includes(p.registryType) && p.identifier && (!p.transport || p.transport.type === 'stdio'));
  const pkg = pkgs.find(p => p.registryType === 'npm') || pkgs[0];
  const base = {
    name: s.name, title: String(s.title || s.name.split('/').pop()).slice(0, 60), description: String(s.description || '').slice(0, 300),
    version: String((pkg && pkg.version) || s.version || ''), website: s.websiteUrl || '', repo: (s.repository && s.repository.url) || '',
  };
  if (!pkg) return { ...base, knownId: null, local: false, ok: false, why: (s.remotes || []).length ? 'It runs on someone else\'s server, not on this computer.' : 'It has no npm or PyPI package Oakbloom can run.' };
  const kind = pkg.registryType === 'npm' ? 'npx' : 'uvx';
  // 2.72: a registry tool that Oakbloom knows how to set up (Playwright, FreeCAD) is added with its settings.
  const known = catalog.find(t => t.offer === 'registry' && !t.helper && (t.registryName === s.name || (t.source && (t.source.type === 'npm' || t.source.type === 'pypi') && t.source.pkg === pkg.identifier)));
  const plan = { ...base, local: true, kind, pkg: pkg.identifier, registry: pkg.registryType === 'npm' ? 'npm' : 'PyPI', knownId: known ? known.id : null, args: [], env: {}, needs: [] };
  if (!/^[@a-z0-9][\w.\-/@]*$/i.test(pkg.identifier) || !/^[\w.\-+]+$/.test(plan.version)) return { ...plan, ok: false, why: 'Its package name or version looks unusual.' };
  // Runtime arguments (for npx/uvx themselves): only "-y" and a Python version are taken; anything else (another
  // source such as --from git+…) would run something other than the listed package.
  for (const a of pkg.runtimeArguments || []) {
    if (a.type === 'positional' && a.value === '-y') continue;
    if (kind === 'uvx' && a.type === 'named' && a.name === '--python' && /^[\d.]+$/.test(String(a.value || ''))) { plan.args.unshift('--python', String(a.value)); continue; }
    return { ...plan, ok: false, why: `It needs a setting Oakbloom can't check (${String(a.name || a.value || 'a runtime option').slice(0, 40)}); add it by hand in Setup → Tools & programs if you trust it.` };
  }
  const pkgArgs = [];
  for (const a of pkg.packageArguments || []) {
    const v = a.value != null ? a.value : a.default;
    if (v == null || v === '') { if (a.isRequired) plan.needs.push(a.name || a.description || 'an argument'); continue; }
    if (a.type === 'named') pkgArgs.push(String(a.name), String(v)); else pkgArgs.push(String(v));
  }
  for (const e of pkg.environmentVariables || []) {
    if (!e || !/^[A-Z0-9_]{1,60}$/i.test(e.name || '') || /^OAK_/i.test(e.name)) continue;
    if (e.value != null) plan.env[e.name] = String(e.value);
    else if (e.isRequired) plan.needs.push(e.name);
  }
  plan.pkgArgs = pkgArgs;
  if (plan.needs.length) return { ...plan, ok: false, why: `It needs settings you fill in yourself (${plan.needs.slice(0, 3).join(', ')}); add it by hand in Setup → Tools & programs if you trust it.` };
  return { ...plan, ok: true };
}

async function search(q, catalog) {
  const query = String(q || '').trim().slice(0, 60);
  if (!query) return [];
  const j = await getJson(`${BASE}/v0.1/servers?search=${encodeURIComponent(query)}&limit=60&version=latest`);
  const seen = new Set(), out = [];
  for (const e of (j && j.servers) || []) {
    const d = describe(e, catalog);
    if (!d || seen.has(d.name)) continue;
    seen.add(d.name); out.push(d);
  }
  // Ones Oakbloom sets up first (2.72), then ones that run here, then ones that can be added with a click.
  return out.sort((a, b) => (!!b.knownId - !!a.knownId) || (b.local - a.local) || (b.ok - a.ok)).slice(0, 20);
}
async function get(name, catalog) {
  if (!/^[\w.\-]+\/[\w.\-]+$/.test(String(name || ''))) return null;
  const [ns, n] = name.split('/');
  return describe(await getJson(`${BASE}/v0.1/servers/${encodeURIComponent(ns + '/' + n)}/versions/latest`), catalog);
}
// The connector for a plan (pinned to the version the registry names; asks before every action).
function connectorFor(p, uvx) {
  const args = p.kind === 'npx' ? ['-y', `${p.pkg}@${p.version}`, ...p.pkgArgs] : [...p.args, `${p.pkg}==${p.version}`, ...p.pkgArgs];
  return { name: p.title.replace(/[^\w .\-()]/g, '').trim().slice(0, 40) || p.pkg.slice(0, 40), command: p.kind === 'npx' ? 'npx' : uvx(), args, env: p.env,
    ask: 'always', unchecked: p.name, toolVersion: p.version,
    notes: `Unchecked tool from the MCP Registry (${p.name}). ${p.description}`.slice(0, 600) };
}

module.exports = { search, get, describe, connectorFor };
