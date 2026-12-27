// Oakbloom Core - small files that must not be lost (2.180.1): settings, engine settings, records of what is installed.
// - write: the new text is written beside the file and put in its place in one step, so a power cut or a full disk leaves
//   the old file whole instead of half a new one.
// - readJson: a file that is there but cannot be read as JSON is copied to <file>.broken before the defaults take its
//   place, so what the user had chosen can still be got back.
'use strict';
const fs = require('node:fs');

function write(file, text, options) {
  let to = file; try { to = fs.realpathSync(file); } catch { /* a new file */ }
  const fresh = `${to}.new`;
  try { fs.writeFileSync(fresh, text, options); }
  catch (e) { try { fs.rmSync(fresh, { force: true }); } catch {} throw e; }
  try { fs.renameSync(fresh, to); }
  catch {                                       // Windows: another program (a virus scanner) holds the file for a moment
    fs.writeFileSync(to, text, options);
    try { fs.rmSync(fresh, { force: true }); } catch {}
  }
}

function readJson(file, fallback = null) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch (e) {
    const copy = `${file}.broken`;
    let same = false; try { same = fs.readFileSync(copy, 'utf8') === text; } catch {}
    if (!same && text.trim()) { try { fs.writeFileSync(copy, text); console.log(`[files] ${file} could not be read (${e.message}); a copy is kept in ${copy}`); } catch {} }
    return fallback;
  }
}

module.exports = { write, readJson };
