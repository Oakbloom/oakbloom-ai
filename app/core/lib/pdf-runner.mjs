// Oakbloom - reads the text of a PDF with Mozilla's pdf.js (vendor/pdfjs). Runs as its own Node process
// with --permission, allowed to read only the pdf.js folder: the PDF arrives on stdin, the text leaves on
// stdout as JSON. A broken or hostile PDF can therefore not touch files, start programs or use the network.
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const MAX_PAGES = 3000, MAX_TEXT = 4_000_000;   // a whole manual; big documents are searched, not pasted
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'pdfjs');

// pdf.js mentions an optional drawing package and font polyfills; they are not needed for text.
console.warn = () => {}; console.log = () => {};

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const data = new Uint8Array(Buffer.concat(chunks));
const out = msg => { process.stdout.write(JSON.stringify(msg)); };

try {
  const pdfjs = await import(pathToFileURL(path.join(dir, 'pdf.min.mjs')).href);
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(dir, 'pdf.worker.min.mjs')).href;
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false,
    stopAtErrors: false, verbosity: 0 }).promise;
  const pages = Math.min(doc.numPages, MAX_PAGES);
  let text = '', empty = 0, cut = false, read = 0;
  for (let i = 1; i <= pages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    let page = '';
    let lastY = null;
    for (const t of tc.items) {
      if (!('str' in t)) continue;
      const y = t.transform ? t.transform[5] : null;
      if (lastY != null && y != null && Math.abs(y - lastY) > 2 && !page.endsWith('\n')) page += '\n';
      page += t.str + (t.hasEOL ? '\n' : '');
      lastY = y;
    }
    page = page.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!page) empty++;
    text += `--- Page ${i} ---\n${page || '(no text on this page)'}\n\n`;
    read = i;
    if (text.length > MAX_TEXT) { cut = true; break; }
  }
  out({ ok: true, pages: doc.numPages, read, empty, cut, text: text.slice(0, MAX_TEXT) });
} catch (e) {
  const name = e && e.name;
  out({ ok: false, error: name === 'PasswordException' ? 'it is protected with a password' : name === 'InvalidPDFException' ? 'it is not a valid PDF' : String(e && e.message || e) });
}
