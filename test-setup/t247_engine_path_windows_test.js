// 2.217: Nvidia CUDA was installed while Oakbloom ran. The engine's CUDA build needs a file from CUDA's folder to start, and Oakbloom's own PATH does not
// have that folder yet: Oakbloom must still learn which options the engine knows. A made-up engine that only answers when the folder is in its PATH.  Needs Windows.
'use strict';
const assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const engine = require('../app/core/lib/engine');
const ps = t => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from('$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"; ' + t, 'utf16le').toString('base64')], { encoding: 'utf8' }).trim();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't247-')), exe = path.join(dir, 'llama.exe'), folder = path.join(dir, 'cuda-files');
(async () => {
  const before = ps("[Environment]::GetEnvironmentVariable('Path', 'User')");
  try {
    ps(`Add-Type -OutputType ConsoleApplication -OutputAssembly '${exe}' -TypeDefinition 'using System; class P { static int Main() { if (!Environment.GetEnvironmentVariable("PATH").Contains("cuda-files")) return 53; Console.WriteLine("--ctx-size --fit-ctx draft-mtp ngram-mod version: 1.1.0-dev (build 12970, commit x)"); return 0; } }'`);
    engine.state.exe = exe; const st = fs.statSync(exe); engine.state.verified = { key: `${st.size}:${st.mtimeMs}`, ok: true };
    assert.equal((await engine.supports()).fitCtx, false, 'the folder is nowhere: no answer');
    ps(`[Environment]::SetEnvironmentVariable('Path', '${folder};' + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')`);
    assert(!process.env.PATH.includes('cuda-files'), 'not in the PATH of this program');
    const s = await engine.supports(); assert(s.fitCtx && s.draftMtp && s.ngramMod, JSON.stringify(s));
    assert.equal((await engine.status()).version, 'b12970');
    console.log('T247 ENGINE PATH PASSED');
  } finally { ps(`[Environment]::SetEnvironmentVariable('Path', '${before.replace(/'/g, "''")}', 'User')`); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})().catch(e => { console.error(e); process.exit(1); });
