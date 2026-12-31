// Oakbloom Core - which graphics card is the computer's fast one (2.217). A laptop, and many desktops, have two: a chip built into the
// processor and a separate card. Newer Intel drivers for Windows report the memory such a chip may BORROW from the computer as if it
// were its own (seen: 37 GB on a computer with 64 GB), so "the one with the most memory" picked the chip before a card with 24 GB.
// So: first whether a card is separate, and only then how much memory it has. No packages.
'use strict';

const vendorOf = name => (/nvidia|geforce|rtx|quadro/i.test(name) ? 'nvidia' : /intel|arc/i.test(name) ? 'intel' : /amd|radeon/i.test(name) ? 'amd' : 'other');

// Intel's separate cards that the name alone tells: Arc A310-A770, B570, B580, Pro A40-B70, Iris Xe MAX. Not "Arc Graphics", "Arc 140V" or
// "Arc B390": those are built in. A card this list does not know is told by its place.
const ARC_CARD = /\barc\b.*\b(a\d{3}m?|b[5-9]\d0m?|(?<=pro )[ab]\d0m?)\b|iris.*\bmax\b|data center gpu/i;
// AMD's built-in ones: by the chip names lspci gives, and by Windows' names (separate cards say RX, Pro, VII or an older number).
const AMD_CHIP = /\b(raphael|granite ridge|phoenix\d?|hawk point|rembrandt|cezanne|barcelo|renoir|lucienne|picasso|raven|mendocino|van ?gogh|strix|krackan)\b|\bvega \d+ (mobile )?graphics/i;
const AMD_NAME = /radeon\s*(\(tm\))? graphics|\b(610|660|680|740|760|780|840|860|880|890)m\b|\b80[4-6]0s\b/i;

// place: { bus, device } on the PCI bus, or null when it is not known. Intel's built-in graphics is always device 2 on bus 0; a separate card
// sits behind a bridge, on a bus of its own.
function builtIn({ name = '', vendor = vendorOf(name), place = null }) {
  if (vendor === 'intel') return ARC_CARD.test(name) ? false : place ? place.bus === 0 && place.device === 2 : true;
  if (vendor === 'amd') return AMD_CHIP.test(name) || (AMD_NAME.test(name) && !/\brx\b/i.test(name));
  return false;
}
// "PCI bus 1, device 0, function 0" and "@...pci.sys,#65536;PCI bus %1, device %2, function %3;(1,0,0)" (Windows' registry), or "0000:01:00.0" (Linux).
function placeOf(text) {
  const t = String(text || ''), w = /\((\d+),(\d+),\d+\)\s*$/.exec(t) || /bus (\d+), device (\d+)/i.exec(t), l = /^(?:[0-9a-f]+:)?([0-9a-f]{2}):([0-9a-f]{2})\.\d$/i.exec(t);
  return w ? { bus: Number(w[1]), device: Number(w[2]) } : l ? { bus: parseInt(l[1], 16), device: parseInt(l[2], 16) } : null;
}
// The separate cards first, the largest at the top; then the built-in ones; last what is no real graphics card (a USB screen adapter).
const rank = g => (g.builtIn ? 1 : g.vendor === 'other' && !g.vram ? 2 : 0);
const sort = gpus => gpus.sort((a, b) => rank(a) - rank(b) || b.vram - a.vram);

// What Windows says (setup.js): gpus from the drivers' registry keys, present and places from the cards it sees now.
function fromWindows(raw) {
  const all = [].concat(raw.gpus || []), seen = [].concat(raw.present || []), places = [].concat(raw.places || []);
  // Windows remembers the cards that were taken out (2.36): only those it sees now count, unless it names none of them.
  const here = all.filter(g => seen.includes(g.name));
  return sort((here.length ? here : all)
    .filter(g => g.name && !/basic display|basic render|remote|virtual|parsec|hyper-v|indirect display|citrix/i.test(g.name))
    .map(({ key, ...g }) => {
      const at = places.find(p => p && key && String(p.key).toLowerCase().endsWith('\\' + String(key).toLowerCase()));
      const vendor = vendorOf(g.name), own = builtIn({ name: g.name, vendor, place: placeOf(at && at.at) });
      // Intel's chip has no memory of its own, whatever its driver says. (AMD's has: the part the BIOS set aside, which the computer no longer counts.)
      return { ...g, vram: own && vendor === 'intel' ? 0 : g.vram, vendor, ...(own ? { builtIn: true } : {}) };
    }));
}
module.exports = { vendorOf, builtIn, placeOf, sort, fromWindows };
