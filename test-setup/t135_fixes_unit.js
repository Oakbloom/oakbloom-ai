// 2.135: faults found with the real programs on Windows: listening after Remove, a voice engine left running, slow picture
// changes, a fact that was only said to be saved, PDFs on the web, and the words on a CAD step.  node t135_fixes_unit.js
'use strict';
const a = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), { spawn } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak131-')), lib = n => require(`../app/core/lib/${n}`);
const log = console.log;

// A small real PDF, one line of text on each page.
function pdf(lines) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${lines.length} /Kids [${lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [i, l] of lines.entries()) {
    const s = l ? `BT /F1 9 Tf ${[].concat(l).map((x, k) => `1 0 0 1 20 ${190 - k * 4} Tm (${x}) Tj`).join(' ')} ET` : '';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 200] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), x = out.length;
  return Buffer.from(`${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`, 'latin1');
}

async function pdfs() {
  const real = globalThis.fetch, base = 'https://93.184.216.34/', asked = [];
  const files = { 'report.pdf': ['application/pdf', pdf(['Heat pumps use R32.', 'x'.repeat(90), 'The price is 8200.'])], 'scan.pdf': ['application/pdf', pdf([''])], 'file.pdf': ['application/octet-stream', pdf(['Sent as a plain file.'])],
    'fake.pdf': ['application/pdf', Buffer.from('<html><title>Sign in</title><body>Please sign in to read this report, it is only for members.</body></html>')], 'prog.bin': ['application/octet-stream', Buffer.from('MZ')] };
  globalThis.fetch = async u => { const n = new URL(u).pathname.slice(1); asked.push(n); return new Response(files[n][1], { headers: { 'content-type': files[n][0] } }); };
  const t = lib('tools').makeTools({ web: true, pageChars: 60 }), read = p => t.execute('read_web_page', { url: base + p });
  let r = await read('report.pdf');
  a.ok(r.ok, r.text); a.match(r.text, /^PDF: report\.pdf \(3 pages\)\nAddress: https:\/\/93\.184\.216\.34\/report\.pdf\n\n## PDF page 1\nHeat pumps use R32\.\n\n\[To find words in the whole PDF, open https:\/\/93\.184\.216\.34\/report\.pdf#search=words\. To read on, open https:\/\/93\.184\.216\.34\/report\.pdf#page=2\]$/); a.equal(r.summary, 'report.pdf, page 1 of 3');
  r = await read('report.pdf#page=2'); a.ok(/xxx…\n\n\[To find words \S.*#page=3\]$/.test(r.text), 'a long page is cut, and the next one offered');
  r = await read('report.pdf#page=3'); a.match(r.text, /## PDF page 3\nThe price is 8200\.\n\n\[To find words in/); a.deepEqual(r.sources, [{ title: 'report.pdf', url: `${base}report.pdf#page=3` }]);
  r = await read('report.pdf#search=price%20R32'); a.ok(r.ok && /The price is 8200/.test(r.text) && /Heat pumps use R32/.test(r.text) && !/read_document/.test(r.text), r.text); a.match(r.summary, /2 pages with price R32/); a.match(r.sources[0].url, /#page=[13]$/);
  a.match((await read('report.pdf#search=banana')).text, /No pages of "report\.pdf" contain "banana"/);
  // A page that does not fit is begun (when there is room for more than a few lines), and comes whole with its own address.
  const wide = lib('tools').makeTools({ web: true, pageChars: 1000 });
  files['big.pdf'] = ['application/pdf', pdf(['Title', Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the list of contents`)])];
  r = await wide.execute('read_web_page', { url: base + 'big.pdf' }); a.match(r.text, /## PDF page 1\n/); a.match(r.text, /## PDF page 2\nLine 1 [\s\S]*…\n\n\[To find words .*#page=2\]$/, r.text.slice(-300)); a.equal(r.summary, 'big.pdf, page 1–2 of 2'); asked.pop();
  a.match((await read('report.pdf#page=9')).text, /has 3 pages/); a.deepEqual(asked, ['report.pdf'], 'downloaded once');
  // Dotted lines go; page numbers printed one lower than the PDF's own are explained; none, or agreeing ones, are not.
  files['nums.pdf'] = ['application/pdf', pdf(['Cover', ...Array.from({ length: 7 }, (_, i) => [`Pins ${'. '.repeat(30)} 12`, `Data sheet ${i + 1}`])])];
  r = await wide.execute('read_web_page', { url: base + 'nums.pdf' }); a.match(r.text, /^PDF: nums\.pdf \(8 pages; the page numbers printed in it are 1 lower: PDF page 8 is printed 7\)\n/); a.match(r.text, /Pins … 12/); asked.pop();
  files['same.pdf'] = ['application/pdf', pdf(Array.from({ length: 6 }, (_, i) => `${i + 1}`))]; a.match((await wide.execute('read_web_page', { url: base + 'same.pdf' })).text, /^PDF: same\.pdf \(6 pages\)\n/); asked.pop();
  r = await read('scan.pdf'); a.equal(r.ok, false); a.match(r.text, /has no text in it: it is probably scanned pages \(pictures\)\.$/);
  a.match((await read('file.pdf')).text, /Sent as a plain file/); a.match((await read('fake.pdf')).text, /Please sign in/); a.match((await read('prog.bin')).text, /not a web page/);
  globalThis.fetch = real;
}

async function listening() {
  const L = lib('listen'), l = L.make({ dataDir: dir, logDir: dir, toolbox: {}, platform: 'linux' }), key = path.join(l.dir, 'key');
  process.env.OAK_LISTEN_URL = '';
  const setUp = () => { fs.mkdirSync(path.join(l.dir, 'models'), { recursive: true }); fs.mkdirSync(path.join(l.dir, 'env', 'bin'), { recursive: true });
    for (const f of L.FILES) { fs.writeFileSync(path.join(l.dir, 'models', f.name), ''); fs.truncateSync(path.join(l.dir, 'models', f.name), f.bytes); }
    // A stand-in listener: it ends at once without its key file, as the real one does.
    fs.writeFileSync(path.join(l.dir, 'env', 'bin', 'python'), `#!${process.execPath}\nconst v = process.argv, k = require('fs').readFileSync(v[v.indexOf('--key-file') + 1], 'utf8');\nrequire('http').createServer((q, s) => s.end(k)).listen(Number(v[v.indexOf('--port') + 1]), '127.0.0.1');\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(l.dir, 'env', 'oakbloom-ok.txt'), L.PKG); };
  setUp(); a.equal(l.status().installed, true); a.equal((await l.start()).ok, true); const first = fs.readFileSync(key, 'utf8');
  await l.remove(); a.equal(fs.existsSync(l.dir), false); a.equal(l.status().installed, false);
  setUp(); a.equal((await l.start()).ok, true, 'starts again after Remove and Set up'); a.notEqual(fs.readFileSync(key, 'utf8'), first);
  // Files still in use: a clear message, and not "Installed" any more.
  const rm = fs.promises.rm; fs.promises.rm = async () => { throw Object.assign(new Error('EPERM, Permission denied: \\\\?\\C:\\a\\very\\long\\path'), { code: 'EPERM' }); };
  await a.rejects(l.remove(), /^Error: Some files are still in use\. Press Remove again in a moment\.$/); a.equal(l.status().installed, false);
  fs.promises.rm = rm; await l.remove(); a.equal(fs.existsSync(l.dir), false);
}

async function oldVoice() {
  const code = `require('http').createServer((q, s) => s.end('{"status":"ok"}')).listen(9934, '127.0.0.1', () => console.log('up'))`;
  const kid = spawn(process.execPath, ['-e', code, 'llama'], { stdio: ['ignore', 'pipe', 'inherit'], detached: true }); process.on('exit', () => { try { kid.kill(); } catch {} });
  const gone = new Promise(r => kid.on('exit', r));
  await new Promise((r, no) => { kid.stdout.once('data', r); kid.once('exit', () => no(new Error('the stand-in voice engine did not start'))); });
  const E = lib('engine'), file = path.join(dir, 'voice.pid'); E.configure({ presetsFile: path.join(dir, 'models.ini'), logDir: dir, pidFile: path.join(dir, 'engine.pid') });
  fs.writeFileSync(file, String(kid.pid)); await E.stopVoice();
  await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error('the old voice engine still runs')), 3000))]); a.equal(fs.existsSync(file), false);
  // Its number may belong to another program by now: without a voice engine on the port nothing is ended.
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  fs.writeFileSync(file, String(other.pid)); await E.stopVoice(); await new Promise(r => setTimeout(r, 200)); a.equal(other.exitCode, null); a.equal(other.signalCode, null); other.kill();
}

async function memory() {
  const G = lib('agent');
  async function chat(ask, saves) {
    const rows = [{ id: 1, role: 'user', content: ask, data: {} }], saved = []; let calls = 0;
    const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: rows.length + 1, role, content, data: data || {} }); return rows.length; }, getChat: () => null };
    const tools = { definitions: () => [{ type: 'function', function: { name: 'remember', description: '', parameters: { type: 'object', properties: {} } } }], label: n => n, execute: async (n, x) => { saved.push(x.fact); return { ok: true, text: 'Saved.', summary: '', sources: [] }; } };
    const llama = { settle: async () => true, streamChat: async ({ onEvent }) => { calls++;
      const call = saves && calls === 2; const content = call ? '' : 'I have saved that.'; if (content) onEvent({ type: 'text', text: content });
      return { content, thinking: '', toolCalls: call ? [{ id: 'x', name: 'remember', arguments: '{"fact":"Drives a red Volvo V70"}' }] : [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
    await G.run({ llama, store, tools, connectors: null, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
    return { saved, rows, calls };
  }
  let r = await chat('Remember that I drive a red Volvo V70.'); a.deepEqual(r.saved, ['The user said: "Remember that I drive a red Volvo V70."']); a.equal(r.calls, 3); a.equal(r.rows.filter(x => x.role === 'assistant' && x.content).length, 1);
  r = await chat('Remember that I drive a red Volvo V70.', true); a.deepEqual(r.saved, ['Drives a red Volvo V70']);
  r = await chat('What do I drive?'); a.deepEqual(r.saved, []); a.equal(r.calls, 1);
}

async function addresses() {
  const G = lib('agent'), un = (t, ...more) => G.unopenedAddress([{ role: 'user', content: t, data: {} }, ...more]), u = 'https://a.example/x.pdf';
  for (const t of [`What does section 4.8 of ${u} say?`, `${u}: which pins have pull-ups?`, `Sammanfatta ${u}.`, `Can you read this (see ${u})?`]) a.equal(un(t), u, t);
  for (const t of [`My site is ${u}`, 'What is a pull-up?', `Why does fetch("${u}") fail?`, 'Why?\n```\ncurl ' + u + '\n```']) a.equal(un(t), '', t);
  a.equal(un(`What does ${u} say?`, { role: 'tool', content: '', data: { args: {} } }), '');
  a.equal(G.unopenedAddress([{ role: 'user', content: 'x' }, { role: 'tool', data: { args: { url: u } } }, { role: 'user', content: `And what else does ${u} say?` }]), '');
  // Through a whole answer: opened once, then the model answers again; a second answer without steps stands.
  const rows = [{ id: 1, role: 'user', content: `What does ${u} say about pins?`, data: {} }], opened = []; let calls = 0;
  const store = { messages: () => rows, addMessage: (c, role, content, data) => { rows.push({ id: rows.length + 1, role, content, data: data || {} }); return rows.length; }, getChat: () => null };
  const tools = { definitions: () => [{ type: 'function', function: { name: 'read_web_page', description: '', parameters: { type: 'object', properties: {} } } }], label: n => n, execute: async (n, x) => { opened.push(x.url); return { ok: true, text: 'Pins: 24.', summary: '', sources: [] }; } };
  const llama = { settle: async () => true, streamChat: async ({ onEvent }) => { const content = calls++ ? 'Pin 24.' : 'It has no such section.'; onEvent({ type: 'text', text: content }); return { content, thinking: '', toolCalls: [], finishReason: 'stop', stats: {}, requestChars: 1, promptTokens: 1 }; } };
  await G.run({ llama, store, tools, connectors: null, chatId: 'c', model: 'm', signal: new AbortController().signal, emit: () => {}, dataUrl: null });
  a.deepEqual(opened, [u]); a.equal(calls, 2); a.deepEqual(rows.filter(r => r.role === 'assistant' && r.content).map(r => r.content), ['Pin 24.']);
}

async function timeLeft() {
  const src = /function timeLeft\(\) \{[\s\S]*?\n\}\n/.exec(fs.readFileSync(path.join(__dirname, '../app/core/ui/setup.js'), 'utf8'))[0]; let now = 1000;
  const left = new Function('Date', `${src}return timeLeft();`)({ now: () => now }), MB = 1e6;
  now += 60000; a.equal(left({ done: 0, total: 400 * MB }), '');                 // a minute of setting up first
  now += 1000; a.equal(left({ done: 10 * MB, total: 400 * MB }), ''); now += 9000; a.equal(left({ done: 100 * MB, total: 400 * MB }), ' · about 30 s left');
  a.equal(left({ done: 5 * MB, total: 900 * MB }), '', 'another download starts over');
}

(async () => {
  console.log = () => {};
  for (const f of [pdfs, addresses, listening, oldVoice, memory, timeLeft]) { await f(); log('ok  ', f.name); }
  console.log = log; fs.rmSync(dir, { recursive: true, force: true }); console.log('t135 fixes unit passed'); process.exit(0);
})().catch(e => { console.log = log; console.error(e); process.exit(1); });
