// 2.212 one layout, two looks: corners, edges and shadows have names (the top of style.css) that windows.css and gnome.css give a value. This fails when
// a rule brings a corner, an edge or a shadow of its own, so that a new part can't look the same on Windows and Linux by mistake. Only Node.
//   node test-setup/t227_looks_unit.js
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '../app/core/ui'), read = f => fs.readFileSync(path.join(UI, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' '));
const TOKENS = ['r-ctl', 'r-card', 'r-in', 'r-pill', 'r-box', 'r-seg', 'r-seg-in', 'r-tiny', 'edge', 'edge-shadow', 'edge-hover', 'card-shadow', 'lift', 'lift-high', 'ctl-edge', 'ctl-low', 'btn', 'btn-hover', 'field-edge', 'field-low', 'field', 'field-focus', 'hover', 'sel'];
// Drawn things that are the same on every computer, each with its reason.
const SAME = {
  corner: [/^\.doc-icon$/, /switch/, /^\.p3-legend i/, /\.oak-window/],            // a drawn sheet of paper; a switch is a pill; coloured squares; Windows' own window
  edge: [/^kbd$/, /^\.box$/, /^\.badge\.no$/, /^\.att-x$/, /^\.doc-icon\.other$/, /^\.md th, \.md td$/, /^\.wl-step \.ic$/],   // a key; the message box (each look has its own); no button, no card
  shadow: [/^\.box$/, /^\.panel$/, /aside#side$/, /switch/, /^\.m-card\.on$/, /\.on\b|aria-pressed/],     // what slides in over the chat; the chosen one
};
function rules(css) { const out = []; for (const m of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2], line: css.slice(0, m.index + m[1].length).split('\n').length }); return out; }
function faults(name, css) {
  const bad = [], say = (r, t) => bad.push(`${name}:${r.line} ${r.sel.slice(0, 70)}: ${t}`), not = (k, r) => !SAME[k].some(x => x.test(r.sel));
  for (const r of rules(css)) {
    if (/^(:root|\.\w+:root)/.test(r.sel) && !/ /.test(r.sel)) continue;            // where the names get their values
    for (const m of r.body.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius:\s*([^;]+)/g)) {
      const v = m[1].trim(), px = parseFloat(v);
      if (!/^(var\(--r-[\w-]+\)|0|50%|inherit)( !important)?$/.test(v) && !(/^\d+px$/.test(v) && px <= 3) && !/bar/.test(r.sel) && not('corner', r)) say(r, `border-radius: ${v} (use --r-ctl, --r-card, …)`);
    }
    for (const m of r.body.matchAll(/(?<![-\w])border:\s*([^;]+)/g)) if (/var\(--(line|card-line|ctl-line)\)$/.test(m[1].trim()) && !/color-mix/.test(m[1]) && name !== 'windows.css' && not('edge', r)) say(r, `border: ${m[1].trim()} (use --edge, --ctl-edge or --field-edge)`);
    for (const m of r.body.matchAll(/box-shadow:\s*([^;]+)/g)) if (/rgba?\(/.test(m[1]) && not('shadow', r)) say(r, `box-shadow: ${m[1].trim().slice(0, 40)} (use --lift, --edge-shadow, …)`);
  }
  return bad;
}
const files = ['style.css', 'windows.css', 'gnome.css'].map(n => [n, read(n)]);
for (const [n, css] of files) for (const t of TOKENS) assert(new RegExp(`--${t}:`).test(css), `${n} gives --${t} no value`);
const used = new Set([...files[0][1].matchAll(/var\(--([\w-]+)/g)].map(m => m[1])); for (const t of TOKENS) assert(used.has(t), `--${t} is used by nothing in style.css`);
const bad = files.flatMap(([n, css]) => faults(n, css)); assert(!bad.length, `these look the same on Windows and Linux, or go past the names:\n  ${bad.join('\n  ')}`);
// The check itself sees the three faults it is for.
for (const css of ['.new { border-radius: 12px; }', '.new { border: 1px solid var(--line); }', '.new { box-shadow: 0 8px 24px rgba(0,0,0,.3); }']) assert.strictEqual(faults('x', css).length, 1, css);
// No look is written into the program's own code.
for (const f of fs.readdirSync(UI).filter(f => /\.(js|html)$/.test(f))) assert(!/style="[^"]*border-radius|\.style\.borderRadius/.test(fs.readFileSync(path.join(UI, f), 'utf8')), `${f} sets a corner itself`);
console.log('t227 looks passed');
