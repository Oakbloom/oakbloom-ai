// Oakbloom Core - "This computer" (2.197): is this command the same job as one the user already said yes to? A model that draws or
// builds something changes its script and runs it again, each time with another "| tail" behind it (seen: five cards for
// one Blender script). A yes to running a program on a file therefore covers that program on that file for the rest of the chat.
//   The same job: the same program, the same files, the same other words. What may differ: the folder it is started from and
//   commands around it that only look (cd, tail, grep, ls).
//   Never the same job: code written in the command itself (python -c, blender --python-expr), an option this file does not
//   know, and everything that readonly.js cannot split into plain words. Those are asked about as before.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
// The words before the script that may stand there; after it, every word belongs to the script.
const SCRIPTS = [
  [/^(python(3(\.\d+)?)?|py)$/, /^-[uBEs]+$/, /\.py$/i],
  [/^(ba)?sh$/, /^-[eux]+$/, /./],
  [/^node$/, null, /\.[mc]?js$/i],
];
// Blender's options, with how many words follow each. -P and .blend files are what it runs and opens.
const BLENDER = { '-b': 0, '--background': 0, '--factory-startup': 0, '-noaudio': 0, '-a': 0, '--render-anim': 0, '-o': 1, '--render-output': 1, '-f': 1, '--render-frame': 1,
  '-s': 1, '--frame-start': 1, '-e': 1, '--frame-end': 1, '-F': 1, '--render-format': 1, '-x': 1, '--use-extension': 1, '-E': 1, '--engine': 1, '-t': 1, '--threads': 1, '--python-exit-code': 1 };

// One simple command -> { name, files, key }, or null when it is not a known program run on a file.
function runOf(cmd, at) {
  if (cmd.piped || cmd.some(w => w.glob || w.block || w.table)) return null;            // piped: it gets something else each time
  let w = cmd.map(x => x.t);
  if (w[0] === 'timeout' && /^\d+[smh]?$/.test(w[1] || '')) w = w.slice(2);
  if (w[0] === 'flatpak' && w[1] === 'run' && w[2] === 'org.blender.Blender') w = ['blender', ...w.slice(3)];
  const name = (w.shift() || '').replace(/\.exe$/i, ''), file = t => { const f = path.resolve(at, t); return isFile(f) ? fs.realpathSync(f) : null; };
  const job = (files, rest) => ({ name, files, key: JSON.stringify([name, files, rest]) });
  if (name === 'blender') {
    const files = [], rest = [];
    for (let i = 0; i < w.length; i++) {
      if (w[i] === '--') { rest.push(...w.slice(i)); break; }
      const script = w[i] === '-P' || w[i] === '--python';
      if (script || /^[^-].*\.blend$/i.test(w[i])) { const f = file(script ? w[++i] || '' : w[i]); if (!f) return null; files.push(f); continue; }
      const n = Object.prototype.hasOwnProperty.call(BLENDER, w[i]) ? BLENDER[w[i]] : -1; if (n < 0) return null;
      if (/^(-o|--render-output)$/.test(w[i])) { rest.push('-o', path.resolve(at, w[++i] || '')); continue; }      // where the pictures go
      rest.push(...w.slice(i, i + n + 1)); i += n;
    }
    return files.length ? job(files, rest) : null;
  }
  const [, flags, ext] = SCRIPTS.find(([re]) => re.test(name)) || []; if (!ext) return null;
  let i = 0; while (flags && flags.test(w[i] || '')) i++;
  const f = w[i] && !w[i].startsWith('-') && ext.test(w[i]) ? file(w[i]) : null;
  // The script's own words may name files, so they mean the same only in the same folder.
  return f ? job([f], w.length > i + 1 ? [...w.slice(i + 1), at] : []) : null;
}

// A whole command line -> { runs, whole }. whole: besides these runs it only looks, or does what fine() lets through.
function read(command, cwd, { split, looksOnce }, fine = () => false) {
  const cmds = split(command), runs = []; if (!cmds) return { runs, whole: false };
  let at = cwd, whole = true;
  for (const c of cmds) {
    const next = looksOnce(c, at); if (next !== null) { at = next; continue; }
    const r = runOf(c, at); if (r) runs.push(r); else if (!fine(c, at)) whole = false;
  }
  return { runs, whole };
}

// What a script can do beyond making its own files, as far as its words show. Not a fence: a script can hide it. It is there so
// that a changed script which starts to do something new is asked about once more.
const KINDS = [
  [/\b(rmtree|unlink|rmdir|removedirs)\b|\bos\.remove\b|\brm\s+-|\brmSync\b/, 'delete files'],
  [/\b(subprocess|child_process|pexpect|ctypes)\b|\bos\.(system|popen|exec\w*|spawn\w*)\b/, 'start other programs'],
  [/\b(urllib|requests|httpx|aiohttp|socket|smtplib|ftplib|curl|wget)\b|\bfetch\(|\bhttps?\.(get|request)\b|\bhttp\.client\b/, 'use the internet'],
  [/\b(sudo|pkexec)\b/, 'ask for administrator rights'],
];
function kinds(files) {
  const text = files.map(f => { try { return /\.blend$/i.test(f) ? '' : fs.readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n');
  return KINDS.filter(([re]) => re.test(text)).map(k => k[1]);
}

module.exports = { read, kinds };
