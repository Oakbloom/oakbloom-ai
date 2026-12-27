// Oakbloom Core - 2.27/2.29: updates from Oakbloom's GitHub repo (Setup → Engine → Oakbloom version).
// The repo is public, so checks need no sign-in (GitHub allows 60 such API calls an hour per address; Oakbloom checks
// every few hours). They can be switched off (cfg.auto = false).
// 2.193.1: the optional token is gone. One saved by an earlier version is removed from data/github.json at the start: it
// lay there in plain text, and GitHub refuses a deleted or expired token even for a public repo.
// 2.29: a downloaded zip must match the SHA-256 digest GitHub reports for the asset, when GitHub reports one.
// A release counts when it has an asset named oakbloom-<version>.zip; downloading it hands the zip to the same
// checks as "Update from a file…" (lib/update.js), so nothing is installed without the usual Update and restart.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { newer } = require('./update');
const safefile = require('./safefile');

const API = 'https://api.github.com';
const REPO = 'oakbloom/oakbloom-ai';
const DAY = 24 * 3600 * 1000;
const MAX_ZIP = 30 * 1024 * 1024;
const ASSET = /^oakbloom-(\d+\.\d+\.\d+)\.zip$/i;

function make({ dataDir, currentVersion, updater, log = () => {}, fetchImpl = (...a) => fetch(...a), apiBase = API }) {
  const file = path.join(dataDir, 'github.json');
  let cfg = {};
  cfg = safefile.readJson(file, {}) || {};
  const save = () => { try { safefile.write(file, JSON.stringify(cfg, null, 1), { mode: 0o600 }); } catch (e) { log(`[github] could not save settings: ${e.message}`); } };
  // The repo was only ever saved together with a token; the last check may be that token's error.
  if ('token' in cfg || 'repo' in cfg) { cfg = { auto: cfg.auto }; save(); log('[github] the saved GitHub token was removed: it is no longer needed'); }
  let checking = null;

  async function gh(p, { accept = 'application/vnd.github+json', timeout = 20000 } = {}) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const headers = { 'Accept': accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Oakbloom-updater' };
      return await fetchImpl(apiBase + p, { signal: ctl.signal, redirect: 'manual', headers });
    } catch (e) { throw new Error(ctl.signal.aborted ? 'GitHub did not answer in time' : `could not reach GitHub (${e.cause && e.cause.code || e.message})`); }
    finally { clearTimeout(t); }
  }
  const why = (status, what) => status === 403 || status === 429 ? 'GitHub\'s hourly limit for checks is reached on this network. Oakbloom tries again later.'
    : status === 404 ? `GitHub found no ${what} at ${REPO}.`
    : `GitHub answered ${status}.`;
  const auto = () => cfg.auto !== false;

  function status() {
    // "newer" is worked out against the running version each time: a check saved before an update still called the
    // version that is now installed newer, and offered to download it again (2.32.6).
    const last = cfg.last && cfg.last.version ? { ...cfg.last, newer: newer(cfg.last.version, currentVersion) } : cfg.last || null;
    return { repo: REPO, auto: auto(), last };
  }

  function setAuto(on) { cfg.auto = !!on; save(); log(`[github] automatic checks ${on ? 'on' : 'off'}`); return status(); }

  // The newest release with an oakbloom-<version>.zip asset (drafts and pre-releases are not used).
  async function check(force = false) {
    if (!force && !auto()) return status();
    if (!force && cfg.last && cfg.last.at && Date.now() - Date.parse(cfg.last.at) < (cfg.last.error ? DAY / 96 : DAY / 4)) return status();
    if (checking) return checking;
    checking = (async () => {
      const last = { at: new Date().toISOString() };
      try {
        const res = await gh(`/repos/${REPO}/releases?per_page=10`);
        if (!res.ok) throw new Error(why(res.status, 'repository'));
        const list = (await res.json()).filter(x => !x.draft && !x.prerelease);
        let best = null;
        for (const rel of list) for (const a of rel.assets || []) {
          const m = ASSET.exec(a.name || '');
          if (m && (!best || newer(m[1], best.version))) best = { version: m[1], name: a.name, id: a.id, size: a.size, digest: /^sha256:[0-9a-f]{64}$/i.test(a.digest || '') ? a.digest.slice(7).toLowerCase() : null, release: rel.name || rel.tag_name || '', notes: String(rel.body || '').slice(0, 1500), published: rel.published_at };
        }
        if (!best) last.message = 'No release with an oakbloom-<version>.zip file yet.';
        else { Object.assign(last, best); last.newer = newer(best.version, currentVersion); }
      } catch (e) { last.error = e.message; }
      cfg.last = last; save();
      if (last.error) log(`[github] check failed: ${last.error}`); else if (last.newer) log(`[github] Oakbloom ${last.version} is available`);
      return status();
    })();
    try { return await checking; } finally { checking = null; }
  }

  // Download the newest release's zip and stage it (the usual checks in lib/update.js).
  async function download() {
    const st = await check(true);
    const l = st.last || {};
    if (l.error) throw new Error(l.error);
    if (!l.newer) throw new Error(l.version ? `Oakbloom ${currentVersion} is already the newest (${l.version} on GitHub).` : (l.message || 'Nothing to download.'));
    if (l.size > MAX_ZIP) throw new Error('The release file is too large to be an Oakbloom update.');
    let res = await gh(`/repos/${REPO}/releases/assets/${l.id}`, { accept: 'application/octet-stream', timeout: 120000 });
    // GitHub sends the file from a short-lived signed address on another host: follow it.
    for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop++) {
      const to = new URL(res.headers.get('location'), apiBase);
      if (to.protocol !== 'https:' && to.protocol !== new URL(apiBase).protocol) throw new Error('GitHub sent the file from an unsafe address.');
      res = await fetchImpl(to.href, { redirect: 'manual', signal: AbortSignal.timeout(10 * 60000), headers: { 'User-Agent': 'Oakbloom-updater', 'Accept': 'application/octet-stream' } });
    }
    if (!res.ok) throw new Error(why(res.status, 'release file'));
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_ZIP) throw new Error('The release file is too large to be an Oakbloom update.');
    if (l.digest && crypto.createHash('sha256').update(buf).digest('hex') !== l.digest) throw new Error('The downloaded file does not match the checksum GitHub reports for it, so it was not used. Try again later.');
    return updater.stage(buf, l.name);
  }

  return { status, setAuto, check, download };
}

module.exports = { make };
