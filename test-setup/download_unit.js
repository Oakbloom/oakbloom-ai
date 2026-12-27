// Downloading a model whose settings section exists while its files do not (2.34.2).  node test-setup/download_unit.js
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const S = require(path.join(__dirname, '../app/core/lib/setup.js'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak-dl-')), ini = path.join(dir, 'models.ini'), ID = 'a/b-GGUF:Q4';
const TEXT = '[*]\r\nflash-attn = off\r\n\r\n; added by Oakbloom setup\r\n[a/b-GGUF:Q4]\r\nctx-size = 32768\r\n\r\n[c/d:Q8]\r\ntemp = 1\r\n';
let known, sse, posts, always = false;
const read = () => { known = fs.readFileSync(ini, 'utf8').includes(`[${ID}]`); };
const srv = http.createServer((q, r) => {
  if (q.url === '/models/sse') { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.write(':\n\n'); sse = r; return; }
  if (q.url.startsWith('/models?reload')) { read(); return r.end('{}'); }
  posts++;
  if (known || always) { r.writeHead(400); return r.end(`{"error":{"message":"model '${ID}' already exists"}}`); }
  r.end('{}'); setTimeout(() => sse.end(`data: {"event":"download_progress","model":"${ID}","data":{"progress":{"u":{"done":5,"total":9}}}}\n\ndata: {"event":"download_finished","model":"${ID}"}\n\n`), 30);
}).listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  const go = async text => { fs.writeFileSync(ini, text); read(); posts = 0; const p = []; await S.downloadModel(base, ID, new AbortController().signal, x => p.push(x), ini); return p; };
  try {
    assert.deepStrictEqual(await go(TEXT), [{ done: 5, total: 9 }]); assert.strictEqual(posts, 2);
    assert.strictEqual(fs.readFileSync(ini, 'utf8'), TEXT, 'the settings are back, unchanged');
    await go('[*]\r\nx = 1\r\n'); assert.strictEqual(posts, 1, 'no section: one request');
    always = true; await assert.rejects(go(TEXT), /already exists/); assert.strictEqual(fs.readFileSync(ini, 'utf8'), TEXT, 'restored after a refusal');
    console.log('download unit passed');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.closeAllConnections(); srv.close(); fs.rmSync(dir, { recursive: true, force: true });
});
