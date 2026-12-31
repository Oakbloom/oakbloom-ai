// Oakbloom Core - what this chat is about and Oakbloom can do, but whose model is not downloaded (2.209). Seen: "Make a 5 second video of waves"
// with no video model: the tool library was searched, and the user heard that the app cannot make videos. Only in a chat about it, some 80 tokens.
'use strict';
const G = n => Math.round(n / 1024 ** 3);              // as Setup shows it
// models: from pictures.status() or music.status(); hw: { ram, gpu: { vram } } or null when it is not known.
function lacks(m, hw) {
  if (!m.needs || !hw || hw.error) return '';
  const card = hw.gpu ? hw.gpu.vram || 0 : 0, less = [];
  if (hw.ram && hw.ram < m.needs.ram) less.push(`${Math.round(hw.ram / 1024 ** 3)} GB of memory`);
  if (!hw.gpu || (card || hw.gpu.builtIn) && card < m.needs.vram) less.push(hw.gpu && !hw.gpu.builtIn ? `a graphics card with ${Math.round(card / 1024 ** 3)} GB` : 'no separate graphics card');
  return less.join(' and ');
}
function line(what, models, hw, instead = '') {
  if (!models.length || models.some(m => m.installed)) return '';
  const rows = models.map(m => { const no = lacks(m, hw); return `${m.name}, ${G(m.bytes)} GB${m.needs ? `, needs ${m.needs.say} of memory and a graphics card with 12 GB${no ? `: too much for this computer, which has ${no}` : hw && !hw.error ? ': this computer has that' : ''}` : ''}`; });
  return `Oakbloom can make ${what}, but no model for it is downloaded yet, so you cannot make one now. If the user wants one, say so, and that the download is under Setup → Pictures, video & music (${rows.join('; ')}).${instead} Do not search for a tool for it.`;
}
module.exports = { line, lacks };
