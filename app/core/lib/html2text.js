// Oakbloom Core - turns a web page's HTML into readable text for the model (no packages).
'use strict';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', hellip: '...',
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', copy: '(c)', reg: '(R)', trade: '(TM)', euro: 'EUR', middot: '-',
  aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é', uuml: 'ü', szlig: 'ß' };

// 2.180.1: the other letters and signs of Latin-1 (à, ø, °, ½ …), in the order of their numbers from 161 on.
'iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
  .split(' ').forEach((n, i) => { if (!(n in ENTITIES)) ENTITIES[n] = n === 'shy' ? '' : String.fromCharCode(161 + i); });

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

function pick(html, tag) {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(html);
  return m ? m[1] : null;
}

function htmlToText(html, maxChars = 12000) {
  let title = (pick(html, 'title') || '').replace(/\s+/g, ' ').trim();
  title = decode(title);

  let s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|canvas|form|select|button)\b[\s\S]*?<\/\1>/gi, ' ');
  // Prefer the main content when the page marks it.
  const main = pick(s, 'article') || pick(s, 'main');
  if (main && main.replace(/<[^>]+>/g, '').trim().length > 500) s = main;
  else {
    s = (pick(s, 'body') || s).replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  }

  s = s
    .replace(/<h([1-6])\b[^>]*>/gi, (m, n) => '\n\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|table|tr|blockquote|pre|figure|dd|dt)>/gi, '\n\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  s = decode(s)
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const truncated = s.length > maxChars;
  if (truncated) s = s.slice(0, maxChars).replace(/\s+\S*$/, '') + '\n\n[page shortened]';
  return { title, text: s, truncated };
}

module.exports = { htmlToText, decode };
