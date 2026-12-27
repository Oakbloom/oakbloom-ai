// Oakbloom Core - text files that are not UTF-8 (2.180.1). Older Windows programs save text as Windows-1252 ("ANSI") or
// UTF-16; read as UTF-8, every å, ä and ö in such a file was lost, and edit_file then wrote the file back without them.
'use strict';

function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2, 2 + ((buf.length - 2) & ~1)).toString('utf16le'), encoding: 'utf16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1))).swap16().toString('utf16le'), encoding: 'utf16be' };
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.toString('utf8', 3), encoding: 'utf8bom' };
  const text = buf.toString('utf8');
  if (!text.includes('\ufffd') || buf.includes('\ufffd')) return { text, encoding: 'utf8' };
  // Cut in the middle of a letter (only the start of a long file was read): still UTF-8.
  if (!text.slice(0, -1).includes('\ufffd')) return { text: text.slice(0, -1), encoding: 'utf8' };
  return { text: new TextDecoder('windows-1252').decode(buf), encoding: 'windows-1252' };
}

let bytes = null;                     // letter -> its byte in Windows-1252
function encode(text, encoding) {
  if (encoding === 'utf16le') return Buffer.from('\ufeff' + text, 'utf16le');
  if (encoding === 'utf16be') return Buffer.from('\ufeff' + text, 'utf16le').swap16();
  if (encoding === 'utf8bom') return Buffer.from('\ufeff' + text, 'utf8');
  if (encoding !== 'windows-1252') return Buffer.from(text, 'utf8');
  if (!bytes) bytes = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((c, i) => [c, i]));
  const out = [];
  for (const c of text) { const b = bytes.get(c); if (b === undefined) return Buffer.from(text, 'utf8'); out.push(b); }   // a letter it does not have: UTF-8
  return Buffer.from(out);
}

module.exports = { decode, encode };
