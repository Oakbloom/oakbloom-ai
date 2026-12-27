// Oakbloom Core - 2.27/2.29: updates from Oakbloom's GitHub repo (Setup → Engine → Oakbloom version).
// 2.29: the repo is public, so checks need no token (GitHub allows 60 unauthenticated API calls an hour per address;
// Oakbloom checks every few hours). They can be switched off (cfg.auto = false). A token is optional, for a private
// repo or fork: a fine-grained token that can only read that repo (Contents: Read-only). It is kept in
// data/github.json on this PC, sent only to api.github.com, and never shown again or written to a log.
// 2.29: a downloaded zip must match the SHA-256 digest GitHub reports for the asset, when GitHub reports one.
// A release counts when it has an asset named oakbloom-<version>.zip; downloading it hands the zip to the same
// checks as "Update from a file…" (lib/update.js), so nothing is installed without the usual Update and restart.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { newer } = require('./update');
const safefile = require('./safefile');

const API = 'https://api.github.com';
const DEFAULT_REPO = 'oakbloom/oakbloom-ai';
const DAY = 24 * 3600 * 1000;
const MAX_ZIP = 30 * 1024 * 1024;
const ASSET = /^oakbloom-(\d+\.\d+\.\d+)\.zip$/i;
const TOKEN = /^(github_pat_[A-Za-z0-9_]{40,}|gh[pousr]_[A-Za-z0-9]{30,})$/;

function make({ dataDir, currentVersion, updater, log = () => {}, fetchImpl = (...a) => fetch(...a), apiBase = API }) {
  const file = path.join(dataDir, 'github.json');
  let cfg = {};
  cfg = safefile.readJson(file, {}) || {};
  const save = () => { try { safefile.write(file, JSON.stringify(cfg, null, 1), { mode: 0o600 }); } catch (e) { log(`[github] could not save settings: ${e.message}`); } };
  const repo = () => cfg.repo || DEFAULT_REPO;
  let checking = null;

  async function gh(p, { token = cfg.token, accept = 'application/vnd.github+json', timeout = 20000 } = {}) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const headers = { 'Accept': accept, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Oakbloom-updater' };
      if (token) headers.Authorization = `Bearer ${token}`;
      return await fetchImpl(apiBase + p, { signal: ctl.signal, redirect: 'manual', headers });
    } catch (e) { throw new Error(ctl.signal.aborted ? 'GitHub did not answer in time' : `could not reach GitHub (${e.cause && e.cause.code || e.message})`); }
    finally { clearTimeout(t); }
  }
  const why = (status, what) => (status === 401 || status === 404) && !cfg.token ? `GitHub found no public ${what} at ${repo()}. If the repository is private, add a read-only token.`
    : status === 401 ? 'GitHub did not accept the token (wrong, expired or revoked). Make a new one, or remove the token.'
    : (status === 403 || status === 429) && !cfg.token ? 'GitHub\'s hourly limit for checks is reached on this network. Oakbloom tries again later.'
    : status === 403 || status === 429 ? 'GitHub refused: the token may not have Contents read access to this repository, or the hourly limit is reached.'
    : status === 404 ? `GitHub found no ${what} that this token can see. Check that the token has access to ${repo()}.`
    : `GitHub answered ${status}.`;
  const auto = () => cfg.auto !== false;

  function status() {
    // "newer" is worked out against the running version each time: a check saved before an update still called the
    // version that is now installed newer, and offered to download it again (2.32.6).
    const last = cfg.last && cfg.last.version ? { ...cfg.last, newer: newer(cfg.last.version, currentVersion) } : cfg.last || null;
    return { repo: repo(), auto: auto(), hasToken: !!cfg.token, tokenEnd: cfg.token ? cfg.token.slice(-4) : null, last };
  }

  async function setToken(token, newRepo) {
    token = String(token || '').trim();
    const r = String(newRepo || repo()).trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(r)) throw new Error('The repository should look like owner/name.');
    if (!TOKEN.test(token)) throw new Error('That does not look like a GitHub token (it starts with github_pat_).');
    const res = await gh(`/repos/${r}`, { token });
    if (!res.ok) throw new Error(why(res.status, 'repository'));
    cfg = { repo: r, token, auto: cfg.auto, last: null }; save();
    log(`[github] token saved for ${r}`);
    return check(true);
  }
  function clearToken() { cfg = { repo: cfg.repo, auto: cfg.auto }; save(); log('[github] token removed'); return status(); }
  function setAuto(on) { cfg.auto = !!on; save(); log(`[github] automatic checks ${on ? 'on' : 'off'}`); return status(); }

  // The newest release with an oakbloom-<version>.zip asset (drafts and pre-releases are not used).
  async function check(force = false) {
    if (!force && !auto()) return status();
    if (!force && cfg.last && cfg.last.at && Date.now() - Date.parse(cfg.last.at) < (cfg.last.error ? DAY / 96 : DAY / 4)) return status();
    if (checking) return checking;
    checking = (async () => {
      const last = { at: new Date().toISOString() };
      try {
        const res = await gh(`/repos/${repo()}/releases?per_page=10`);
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
    let res = await gh(`/repos/${repo()}/releases/assets/${l.id}`, { accept: 'application/octet-stream', timeout: 120000 });
    // GitHub sends the file from a short-lived signed address on another host: follow it WITHOUT the token.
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

  return { status, setToken, clearToken, setAuto, check, download };
}

module.exports = { make, ASSET, TOKEN };
