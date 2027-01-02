// Oakbloom Core - the model's tools: web_search (DuckDuckGo) and read_web_page. No packages.
'use strict';

const dns = require('node:dns').promises;
const { cut } = require('./plainsteps');
const net = require('node:net');
const { htmlToText, decode } = require('./html2text');
const textfile = require('./textfile');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0';
const TIMEOUT_MS = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PDF = 30 * 1024 * 1024, PDF_MS = 60000;

const DEFS = [
  { type: 'function', function: {
    name: 'web_search',
    description: 'Search the web: returns titles, links and short snippets.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'A few words' },
      max_results: { type: 'integer', description: '1-10, default 6' },
    }, required: ['query'] } } },
  { type: 'function', function: {
    name: 'read_web_page',
    description: 'Open a web page and return its main text. For a YouTube video: title, description and transcript when there is one.',
    parameters: { type: 'object', properties: {
      url: { type: 'string', description: 'Full http(s) address' },
    }, required: ['url'] } } },
];

// ---- network safety: only public internet addresses (protects Llama, the Core and the home network) ----
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = ip.toLowerCase();
  // An IPv4 address inside an IPv6 one: ::ffff:127.0.0.1, which new URL() writes as ::ffff:7f00:1, and the older forms.
  const v4 = /^(?:::ffff:|::ffff:0:|64:ff9b::|::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(s);
  if (v4) { const a = parseInt(v4[2], 16), b = parseInt(v4[3], 16); return privateIp(v4[1] || [a >> 8, a & 255, b >> 8, b & 255].join('.')); }
  return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') ||
    s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb') || s.startsWith('ff');
}

async function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new Error('that is not a valid web address. For a file on this computer use read_file (text) or view_part (pictures and 3D parts)'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http and https addresses can be opened. For a file on this computer use read_file (text) or view_part (pictures and 3D parts)');
  if (u.username || u.password) throw new Error('addresses with a user name or password are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$|\.lan$|\.home$/i.test(host)) throw new Error('local network addresses are blocked');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => { throw new Error(`could not find ${host}`); });
  if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error('local network addresses are blocked');
  return u;
}

const isPdf = (type, url) => /application\/(x-)?pdf/i.test(type) || (/octet-stream/i.test(type) && /\.pdf$/i.test(new URL(url).pathname));
// 2.180.1: the letters of a page: as its server says, else as the page itself says at its top, else UTF-8, and Windows-1252
// when it is not that (older Swedish pages lost every å, ä and ö).
function pageText(type, buf) {
  const said = (/charset\s*=\s*["']?([\w-]+)/i.exec(type) || /<(?:meta|\?xml)\b[^>]*?(?:charset|encoding)\s*=\s*["']?([\w-]+)/i.exec(buf.toString('latin1', 0, 4096)) || [])[1];
  if (said) try { return new TextDecoder(said.toLowerCase()).decode(buf); } catch { /* a name nobody knows */ }
  return textfile.decode(buf).text;
}
// fetch with timeout, size cap and manual redirects (each hop is checked again)
async function safeFetch(raw, { signal, method = 'GET', body, headers = {} } = {}) {
  let url = await checkUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    const ctl = new AbortController();
    let timer = setTimeout(() => ctl.abort(new Error('timed out')), TIMEOUT_MS);
    const onAbort = () => ctl.abort(new Error('stopped'));
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    try {
      const res = await fetch(url, {
        method, body, redirect: 'manual', signal: ctl.signal,
        headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8,sv;q=0.6', ...headers },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        url = await checkUrl(new URL(res.headers.get('location'), url).href);
        method = 'GET'; body = undefined;
        continue;
      }
      const type = res.headers.get('content-type') || '', pdf = res.ok && isPdf(type, url.href), most = pdf ? MAX_PDF : MAX_BYTES;
      if (pdf) { clearTimeout(timer); timer = setTimeout(() => ctl.abort(new Error('timed out')), PDF_MS); }
      const chunks = []; let size = 0;
      if (res.body) {
        for await (const c of res.body) {
          size += c.length;
          if (pdf && size > most) throw new Error('the PDF is larger than 30 MB');
          if (size > most) { chunks.push(c.subarray(0, c.length - (size - most))); break; }
          chunks.push(c);
        }
      }
      const buf = Buffer.concat(chunks);
      if (pdf && buf.subarray(0, 1024).includes('%PDF')) return { status: res.status, ok: true, type: 'application/pdf', text: '', pdf: buf, url: url.href };
      const text = pageText(type, buf);
      return { status: res.status, ok: res.ok, type, text, url: url.href };
    } catch (e) {
      throw new Error(ctl.signal.reason && ctl.signal.reason.message || e.message);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
  throw new Error('too many redirects');
}

// ---- web_search ----
function stripTags(s) { return decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); }

function realLink(href) {
  try {
    const u = new URL(decode(href), 'https://duckduckgo.com');
    const target = u.searchParams.get('uddg');
    return target || u.href;
  } catch { return null; }
}

function parseDdgHtml(html) {
  const out = [];
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = realLink(m[1]);
    if (!url || /duckduckgo\.com\/y\.js|[?&]ad_domain=/.test(url)) continue;     // skip ads
    const rest = html.slice(re.lastIndex, re.lastIndex + 3000);
    const sn = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/i.exec(rest);
    out.push({ title: stripTags(m[2]), url, snippet: sn ? stripTags(sn[1]) : '' });
  }
  return out;
}

function parseDdgLite(html) {
  const out = [];
  const re = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = realLink(m[1]);
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const rest = html.slice(re.lastIndex, re.lastIndex + 2000);
    const sn = /class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i.exec(rest);
    out.push({ title: stripTags(m[2]), url, snippet: sn ? stripTags(sn[1]) : '' });
  }
  return out;
}

// The search engine asks for a pause when searches come too fast (research mode on a test PC: 15 failed searches
// in a row, each one a wasted round). So searches are spaced out, a pause is waited out once, and while the
// engine still wants a pause the model is told at once to work with what it has instead of searching again.
const SEARCH_GAP_MS = 2500, PAUSE_WAIT_MS = 20000, COOLDOWN_MS = 60000;
const pacing = { last: 0, coolUntil: 0 };
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(new Error('stopped'));
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('stopped')); }, { once: true });
});
async function webSearch(args, signal) {
  const left = pacing.coolUntil - Date.now();
  if (left > 0) {
    const secs = Math.ceil(left / 1000);
    return { ok: false, summary: `search engine pause, ${secs} s left`,
      text: `Search not done: the search engine has asked Oakbloom to pause searching for about ${secs} more seconds. ` +
        'Do not call web_search again now. Answer with what you have found, or read pages from the earlier results with read_web_page.' };
  }
  const wait = pacing.last + SEARCH_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait, signal);
  pacing.last = Date.now();
  let r = await searchOnce(args, signal);
  if (r.paused && !(signal && signal.aborted)) {
    await sleep(PAUSE_WAIT_MS, signal);                 // one polite wait, then one more try
    pacing.last = Date.now();
    r = await searchOnce(args, signal);
    if (r.paused) pacing.coolUntil = Date.now() + COOLDOWN_MS;
  }
  delete r.paused;
  return r;
}
async function searchOnce({ query, max_results }, signal) {
  query = String(query || '').trim().slice(0, 300);
  if (!query) return { ok: false, text: 'Error: the query was empty.', summary: 'empty query' };
  const n = Math.min(10, Math.max(1, parseInt(max_results, 10) || 6));
  let results = [];
  let lastErr = null, paused = false;
  for (const [endpoint, parse] of [['https://html.duckduckgo.com/html/', parseDdgHtml], ['https://lite.duckduckgo.com/lite/', parseDdgLite]]) {
    try {
      const r = await safeFetch(endpoint, {
        signal, method: 'POST', body: new URLSearchParams({ q: query, kl: 'wt-wt' }).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': endpoint },
      });
      results = parse(r.text);
      if (results.length) break;
      if (r.status === 202 || /anomaly|captcha/i.test(r.text)) { paused = true; lastErr = new Error('the search engine asked for a pause'); }
    } catch (e) { lastErr = e; if (signal && signal.aborted) break; }
  }
  // de-duplicate by address
  const seen = new Set();
  results = results.filter(r => !seen.has(r.url) && seen.add(r.url)).slice(0, n);
  if (!results.length) {
    const why = lastErr ? lastErr.message : 'no results';
    return { ok: !lastErr, paused, text: lastErr ? `Search failed: ${why}.` : `No results for "${query}".`, summary: why, sources: [] };
  }
  const text = `Search results for "${query}":\n\n` + results.map((r, i) =>
    `[${i + 1}] ${r.title}\n${r.url}\n${r.snippet}`).join('\n\n');
  return { ok: true, text, summary: `${results.length} result${results.length > 1 ? 's' : ''}`, sources: results.map(r => ({ title: r.title, url: r.url })) };
}

// ---- read_web_page ----
const youtube = require('./youtube');
// Pages that only say "checking your browser" (Cloudflare, Anubis, DDoS-Guard, ...) are not content.
const BOT_TITLES = /just a moment|making sure you('|’)re not a bot|attention required|checking your browser|ddos-guard|are you a robot|verify you are human|access denied|please enable (javascript|cookies)|captcha/i;
function isBotCheck(title, text) {
  if (BOT_TITLES.test(title || '')) return true;
  return text.length < 2500 && /(enable javascript|checking (if the site connection is secure|your browser)|verify (you are|that you are) (a )?human|complete the (security )?check|anubis|proof[- ]of[- ]work)/i.test(text);
}

// 2.135: a PDF on the web (reports and data sheets are often the best source): its text, from page 1 or from the page in the
// address (…/report.pdf#page=12). The last few are kept, so reading on does not download them again.
const pdfs = new Map();
// The dotted lines of a contents page were 3,500 of the 4,800 tokens of a data sheet's first pages.
const tidyPages = pages => pages.map(p => ({ n: p.n, text: p.text.replace(/(?:[ \t]*[.·…_]){4,}[ \t]*/g, ' … ') }));
// How much higher the PDF's own page number is than the one printed on the page (Qwen 4 gave the printed one as "page 23 of
// the PDF", 4 times of 6): the number that most first or last lines begin or end with. 0 when they agree or there is none.
function printedOff(pages) {
  const seen = new Map(); let with_ = 0;
  for (const p of pages) {
    const lines = p.text.split('\n').map(l => l.trim()).filter(Boolean), offs = new Set();
    for (const l of [lines[0], lines[lines.length - 1]]) for (const m of [/^(\d{1,4})(?![\d.,:/-])/.exec(l || ''), /(?:^|[^\d.,:/-])(\d{1,4})$/.exec(l || '')]) if (m) offs.add(p.n - Number(m[1]));
    if (offs.size) with_++;
    for (const o of offs) seen.set(o, (seen.get(o) || 0) + 1);
  }
  const [off, times] = [...seen].sort((x, y) => y[1] - x[1])[0] || [0, 0];
  return times >= 4 && times > with_ * 0.6 && Math.abs(off) < pages.length ? off : 0;
}
async function readPdf(url, buf, PAGE_CHARS) {
  const at = url.split('#')[0];
  if (buf) { const pages = tidyPages(await require('./docs').pdfPages('the PDF', buf)); pdfs.set(at, { pages, off: printedOff(pages) }); while (pdfs.size > 4) pdfs.delete(pdfs.keys().next().value); }
  const { pages, off } = pdfs.get(at), last = pages[pages.length - 1].n, from = Math.max(1, Number((/#(?:.*&)?page=(\d+)/i.exec(url) || [])[1]) || 1);
  if (from > last) return { ok: false, text: `Could not read page ${from}: the PDF ${at} has ${last} pages.`, summary: `only ${last} pages`, sources: [] };
  let file = new URL(at).pathname.split('/').pop() || ''; try { file = decodeURIComponent(file); } catch { /* as it is */ }
  const name = file || hostOf(at), about = off ? `; the page numbers printed in it are ${Math.abs(off)} ${off > 0 ? 'lower' : 'higher'}: PDF page ${last} is printed ${last - off}` : '', top = `PDF: ${name} (${last} page${last === 1 ? '' : 's'}${about})\nAddress: ${at}`;
  const words = (/#(?:.*&)?search=([^&]+)/i.exec(url) || [])[1];
  if (words && last > 1) {
    let q = words; try { q = decodeURIComponent(words); } catch { /* as it is */ }
    const r = require('./docs').searchIn(name, { pdf: true, list: pages }, q.replace(/["+]/g, ' '), 5, `with ${at}#page=…`);
    return { ok: true, text: `${top}\n\n${r.text}`, summary: `${name}, ${r.count} page${r.count === 1 ? '' : 's'} with ${cut(q, 40)}`, sources: [{ title: name, url: r.best ? `${at}#page=${r.best}` : at }] };
  }
  // The page that does not fit whole is begun: a data sheet's list of contents was left out, and with it the way to the answer.
  let text = '', to = from, next = 0;
  for (const p of pages.filter(x => x.n >= from)) {
    const add = `\n\n## PDF page ${p.n}\n${p.text || '(no text)'}`, room = PAGE_CHARS - text.length;
    if (add.length > room) { if (!text || room > 600) { text += `${add.slice(0, room)}…`; to = p.n; } next = text.includes(`## PDF page ${p.n}\n`) && p.n === from ? p.n + 1 : p.n; break; }
    text += add; to = p.n;
  }
  const on = next && next <= last ? `${at}#page=${next}` : '';
  const hint = last > 1 && (next || from > 1) ? `\n\n[To find words in the whole PDF, open ${at}#search=words${on ? `. To read on, open ${on}` : ''}]` : '';
  return { ok: true, text: `${top}${text}${hint}`,
    summary: `${name}, page ${from}${to > from ? `–${to}` : ''} of ${last}`, sources: [{ title: name, url: from > 1 ? `${at}#page=${from}` : at }] };
}

async function readWebPage({ url }, signal, PAGE_CHARS = 12000) {
  try {
    if (pdfs.has(String(url).split('#')[0])) return await readPdf(String(url), null, PAGE_CHARS);
    // 2.26: a YouTube video: its title, description and transcript (see youtube.js).
    if (youtube.videoId(url)) { const y = await youtube.read(url, u => safeFetch(u, { signal }), PAGE_CHARS); if (y) return y; }
    const r = await safeFetch(url, { signal });
    if ([401, 403, 429, 451].includes(r.status)) {
      return { ok: false, text: `Could not open ${url}: the site blocks automated reading (HTTP ${r.status}). Use another source.`, summary: 'the site blocks automated reading', sources: [] };
    }
    if (!r.ok) return { ok: false, text: `Could not open ${url}: the site answered ${r.status}.`, summary: `HTTP ${r.status}`, sources: [] };
    if (r.pdf) {
      const page = (/#.*/.exec(String(url)) || [''])[0];
      try { return await readPdf(r.url.split('#')[0] + page, r.pdf, PAGE_CHARS); }
      catch (e) { return { ok: false, text: `Could not read ${url}: ${e.message.replace(/ Add the pages as images.*$/, '')}`, summary: 'the PDF could not be read', sources: [] }; }
    }
    let title = '', text;
    if (/html|xml/i.test(r.type) || /^\s*</.test(r.text)) ({ title, text } = htmlToText(r.text, PAGE_CHARS));
    else if (/^text\/|json/i.test(r.type)) text = r.text.length > PAGE_CHARS ? r.text.slice(0, PAGE_CHARS) + '\n\n[page shortened]' : r.text;
    else return { ok: false, text: `Could not read ${url}: it is not a web page (${r.type || 'unknown type'}).`, summary: 'not a web page', sources: [] };
    if (!text.trim()) return { ok: false, text: `The page ${url} had no readable text (it may need JavaScript).`, summary: 'no readable text', sources: [], needsBrowser: true };
    if (isBotCheck(title, text)) {
      return { ok: false, text: `Could not read ${url}: the site showed a bot check instead of its content. Use another source.`, summary: 'the site shows a bot check', sources: [] };
    }
    const host = new URL(r.url).hostname.replace(/^www\./, '');
    return {
      ok: true,
      text: `Page: ${title || host}\nAddress: ${r.url}\n\n${text}`,
      summary: `${title || host} (${Math.round(text.length / 100) / 10}k characters)`,
      sources: [{ title: title || host, url: r.url }],
    };
  } catch (e) {
    return { ok: false, text: `Could not open ${url}: ${e.message}.`, summary: e.message, sources: [] };
  }
}

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u || '').slice(0, 60); } }

// 2.22: Word and Excel files (2.33: PowerPoint, 2.178: PDF too), written into a workspace folder (the light one also when no code can run).
const office = require('./office'), ics = require('./ics'), proof = require('./proof');
const dirs = require('./projectdirs');
async function createDocument(args, folder, signal) {
  // 2.224: a table that does not add up, or a day that is another weekday (lib/proof.js); in a workbook office.js looks at that itself.
  const md = args && (args.markdown ? 'markdown' : args.content ? 'content' : ''), doubt = md && typeof args[md] === 'string' && /\.(docx|pdf|pptx)$/i.test(String(args.path || '').trim()) ? proof.inDocument(args[md]) : null;
  if (doubt && doubt.text !== args[md]) args = { ...args, [md]: doubt.text };
  let pics; try { pics = await office.picturesFor(args, folder.readBytes); } catch (e) { return { ok: false, text: `Error: ${e.message}.`, summary: e.message, sources: [] }; }
  const b = office.build(args || {}, pics);
  if (b.error) return { ok: false, text: `Error: ${b.error}.`, summary: b.error, sources: [] };
  if (b.buffer.length > (pics.size ? 110 : 30) * 1024 * 1024) return { ok: false, text: `Error: the file would be larger than ${pics.size ? 110 : 30} MB.`, summary: 'too large', sources: [] };
  let rel;
  try { rel = await folder.writeBytes(String(args.path).trim(), b.buffer, signal, args); } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message, sources: [] }; }
  const size = `${b.summary}, ${Math.max(1, Math.round(b.buffer.length / 1024))} KB`;
  return dirs.marked({ ok: true, text: (folder.question ? `Saved ${rel} (${size}).` : `Created ${rel} (${size}). It is shown in the chat with an Open button, so the user can open it${{ word: ' in Word', excel: ' in Excel', powerpoint: ' in PowerPoint' }[b.kind] || ''}.`) + `${b.note ? '\n' + b.note : ''}${doubt && doubt.note ? '\n' + doubt.note : ''}${folder.copied ? folder.copied() : ''}`,
    summary: b.summary, file: rel, sources: [] });
}

// (run_python and the file-writing tools too: on a test PC the model spent 7 of 15 minutes measuring a scan again in Python
// after find_features had already given every size.)
const LEAN_DROP = new Set(['create_document', 'make_reminder', 'look_at_page', 'find_tool', 'make_picture', 'edit_picture', 'make_video', 'make_speech', 'make_music', 'run_python', 'run_javascript', 'run_command', 'write_file', 'edit_file', 'list_files', 'use_workspace']);
// 2.49: with "workspace on demand" a chat that has not used the workspace gets this one small tool instead of the workspace's
// seven tools and its rules. The model switches it on when the task needs files or running code; it then stays on in that chat.
const WS_NAMES = new Set(['run_python', 'run_javascript', 'run_command', 'write_file', 'edit_file', 'read_file', 'list_files', 'look_at_page']);
const USE_WORKSPACE = { type: 'function', function: { name: 'use_workspace',
  description: 'Switch on the workspace: a private folder where you write files and run Python and JavaScript. Call it before you make a program, game, web page, drawing file, chart or data file, ' +
    'test code, or do exact calculations or data work, instead of pasting code into the chat. Its tools appear after the call.',
  parameters: { type: 'object', properties: {} } } };
function makeTools({ web = true, wsAsleep = false, workspace = null, memory = null, chatId = null, docs = null, docIds = [], picIds = [], pageChars = 12000, files = null, past = null, folders = null, pictures = null, connectors = null, suggest = null, parts = null, browser = null, lean = false } = {}) {
  const withDocs = !!(docs && docIds.length), withPics = !!(docs && picIds.length);
  const folder = workspace || files;   // where create_document saves
  // 2.47: a chat that works on a 3D file with a connected CAD program leaves out the tools that job never needs,
  // so that the fixed text stays small (they still run if the model calls one).
  let asleep = !!(workspace && wsAsleep), version = 0;
  const wake = () => { if (asleep) { asleep = false; version++; } };
  const keep = defs => (lean ? defs.filter(d => !LEAN_DROP.has(d.function.name)) : defs);
  return {
    round: () => { if (pictures && pictures.round) pictures.round(); },     // a new round of the model's steps begins
    definitions: () => keep([...(web ? DEFS : []), ...(withDocs ? docs.DEFS : []), ...(withPics ? docs.PIC_DEFS : []), ...(workspace && !asleep ? workspace.definitions() : []), ...(asleep ? [USE_WORKSPACE] : []), ...(folder && folder.writeBytes && folder.documents !== false ? [office.DEF] : []), ...(folder && folder.writeBytes && folder.reminders !== false ? [ics.DEF] : []), ...(memory ? memory.DEFS : []), ...(past ? past.DEFS : []), ...(folders ? folders.DEFS : []), ...(pictures ? pictures.definitions() : []), ...(connectors ? connectors.DEFS : []), ...(parts ? parts.DEFS : []), ...(suggest ? suggest.DEFS : []), ...(browser ? browser.DEFS : [])]),
    // Saved facts about the user, read once per answer for the system prompt (null when memory is off).
    memories: () => (memory ? memory.promptLines() : null),
    // 2.174: the tools work on the computer itself (lib/computer.js): its rules, and what the user is asked before a step.
    computer: workspace && workspace.question ? workspace : null,
    get hasWorkspace() { return !!workspace && !asleep; },
    get version() { return version + (browser ? browser.version : 0) + ((workspace && workspace.version) || 0); },
    browser,
    // Does this file already exist in the workspace? (null when it cannot be told)
    listNames: async () => { try { return folder && folder.listNames ? await folder.listNames() : null; } catch { return null; } },
    // 2.215: a calendar file that a program or an edit wrote is read once more (agent.js, ics.js)
    readBytes: async p => (folder && folder.readBytes ? folder.readBytes(p) : null), writeBytes: async (p, b) => (folder && folder.writeBytes && !(workspace && workspace.question) ? folder.writeBytes(p, b) : null),
    fileExists: async p => { try { return folder && folder.fileExists ? await folder.fileExists(p) : null; } catch { return null; } },
    label(name, args) {
      if (name === 'tool_help') return `Reading tool details: ${[].concat((args && args.names) || []).join(', ').slice(0, 60)}`;
      if (name === 'oakbloom_help') return 'Looking up how Oakbloom works';
      if (name === 'use_workspace') return 'Switching on the workspace';
      if (withPics && name === 'view_picture') return `Looking at picture ${args.number}`;
      if (name === 'read_result') return `Reading more of an earlier result${args && args.find ? ': ' + String(args.find).slice(0, 40) : ''}`;
      if (name === 'web_search') return `Searching: ${String(args.query || '').slice(0, 80)}`;
      if (name === 'read_web_page') return youtube.videoId(args.url) ? 'Reading a YouTube video' : `Reading: ${hostOf(args.url)}`;
      if (name === 'create_document') return `Making: ${String(args.path || '').slice(0, 90)}`;
      if (name === 'make_reminder') return 'Making a calendar file';
      if (pictures && pictures.has(name)) return pictures.label(name, args);
      if (connectors && connectors.has(name)) return connectors.label(name, args);
      if (suggest && suggest.has(name)) return suggest.label(name, args);
      if (parts && parts.has(name)) return parts.label(name, args);
      if (browser && browser.has(name)) return browser.label(name, args);
      return (folders && folders.label(name, args)) || (past && past.label(name, args)) || (withDocs && docs.toolLabel(name, args)) || (memory && memory.label(name, args)) || (workspace && workspace.label(name, args)) || `Using ${name}`;
    },
    async execute(name, args, signal, onProgress) {
      if (workspace && name === 'use_workspace') {
        wake();
        return { ok: true, text: `The workspace is on. You now have: ${workspace.definitions().map(d => d.function.name).join(', ')}.${workspace.attached ? workspace.attached() : ''}`, summary: 'on', sources: [] };
      }
      // A workspace tool called by name while the workspace is asleep still runs, and switches it on.
      if (asleep && WS_NAMES.has(name)) wake();
      if (pictures && pictures.has(name)) return pictures.execute(name, args, signal, onProgress);
      if (connectors && connectors.has(name)) return connectors.execute(name, args, signal);
      if (suggest && suggest.has(name)) return suggest.execute(name, args, signal);
      if (parts && parts.has(name)) return parts.execute(name, args, chatId);
      if (web && name === 'web_search') return webSearch(args, signal);
      if (web && name === 'read_web_page') {
        const r = await readWebPage(args, signal, pageChars);
        // 2.110: a page without text until its scripts run: the browser pane can open it. (Not for sites that refuse
        // automated reading or ask whether you are human: those stay closed.)
        if (r.needsBrowser && browser && browser.wake()) r.text += ' You now have a browser next to the chat: open the page there with browser_open.';
        return r;
      }
      if (browser && browser.has(name)) return browser.execute(name, args, signal);
      if (withPics && name === 'view_picture') return docs.viewPicture(args, picIds);
      if (withDocs && (name === 'search_document' || name === 'read_document')) return docs.toolExecute(name, args, docIds);
      if (memory && (name === 'remember' || name === 'forget')) return memory.execute(name, args, chatId);
      if (past && (name === 'search_chats' || name === 'read_chat')) return past.execute(name, args);
      if (folders && ['list_folder', 'search_folders', 'read_local_file'].includes(name)) return folders.execute(name, args, signal);
      // 2.209: a drawing or a page with a heading, a ``` fence and words around it is a file nothing can show (seen: a floor plan as a broken picture).
      if (/^(create_document|write_file)$/.test(name) && args && /\.(svg|html?)$/i.test(String(args.path || '').trim())) {
        const key = typeof args.content === 'string' ? 'content' : 'markdown', t = args[key];
        if (typeof t === 'string') {
          const svg = /\.svg$/i.test(String(args.path).trim()), whole = svg ? (/<svg[\s>][\s\S]*<\/svg>/i.exec(t) || /<svg\s[^>]*\/>/i.exec(t)) : /^[ \t]*```/m.test(t) && !/^\s*</.test(t) ? /(?:<!doctype html|<html)[\s\S]*<\/html>/i.exec(t) : null;
          if (svg && !whole) return { ok: false, text: 'Error: not written. An .svg file is one whole <svg …>…</svg> and nothing else; this has none, or it is not finished.', summary: 'not a whole drawing', sources: [] };
          if (whole && (svg ? !/^\s*(?:<\?xml|<!--|<!doctype|<svg)/i.test(t) || !/(?:<\/svg>|\/>)\s*$/i.test(t) : true)) args = { ...args, [key]: whole[0] };
        }
      }
      // 2.216: the calendar file of make_reminder (agent.js gives it as this step): saved as a document is, and the workspace may stay asleep.
      if (name === 'create_document' && args && /\.ics$/i.test(String(args.path || '').trim()) && typeof args.content === 'string') {
        if (workspace && workspace.question) return workspace.execute('write_file', { path: args.path, content: args.content }, signal);
        if (folder && folder.writeBytes) try {
          const rel = await folder.writeBytes(String(args.path).trim(), Buffer.from(args.content), signal, args), n = (args.content.match(/^BEGIN:VEVENT/gm) || []).length, summary = `Calendar file, ${n} event${n === 1 ? '' : 's'}`;
          return dirs.marked({ ok: true, text: `Created ${rel} (${summary}). It is shown in the chat with an Open button. Nothing rings until the user has opened it and their calendar has taken it.`, summary, file: rel, sources: [] });
        } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message, sources: [] }; }
      }
      // 2.49: a page, drawing or script asked for through create_document (seen three times with the workspace asleep) is
      // written as the text file it is, and the workspace is switched on, instead of an error the model answers by pasting code.
      if (name === 'create_document' && workspace && args && /\.(html?|svg|css|js|mjs|py|txt|md|json|csv)$/i.test(String(args.path || '')) && typeof (args.markdown ?? args.content) === 'string') {
        wake();
        return workspace.execute('write_file', { path: args.path, content: args.markdown ?? args.content }, signal);
      }
      if (name === 'create_document' && folder && folder.writeBytes) return createDocument(args, folder, signal);
      // A Word or Excel file written as text would not open: point the model to create_document.
      if (name === 'write_file' && args && /\.(docx|xlsx|pptx|xls|doc|pdf)$/i.test(String(args.path || '').trim())) {
        if (workspace && workspace.wantDocuments) workspace.wantDocuments();
        return { ok: false, text: 'Error: write_file only makes text files, and a Word, Excel, PowerPoint or PDF file written as text would not open. Use create_document for .docx, .xlsx, .pptx and .pdf files.', summary: 'use create_document', sources: [] };
      }
      if (workspace) { const r = await workspace.execute(name, args, signal, onProgress); if (r) return r; }
      const names = this.definitions().map(d => d.function.name).join(', ') || 'none';
      return { ok: false, text: `Error: there is no tool called ${name}. Available: ${names}.`, summary: 'unknown tool', sources: [] };
    },
  };
}

module.exports = { makeTools, WS_NAMES, USE_WORKSPACE, checkUrl, privateIp, parseDdgHtml, parseDdgLite, safeFetch, pageText };
