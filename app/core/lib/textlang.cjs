// 2.222: the language of a text, for the mark in Word and PowerPoint files that says which dictionary checks the spelling. Every file said English
// before, and a Swedish text came up red from the first line to the last. Counted on the small words that each language uses most; a text too short
// or too mixed to tell gives '' and the file keeps English. No part of it is sent to a model. (.cjs: light-runner.mjs reads it too.)
'use strict';
const WORDS = {
  'sv-SE': 'och att det är som på för med inte den av till har jag ett om så men vi kan från eller också när här hos över efter mycket ska skulle kommer detta dessa',
  'en-GB': 'the and of to is in that it for with are on you this be as have not by from or was at we can will which there their would has',
  'de-DE': 'und der die das ist nicht ein eine zu den mit von sie ich auf für dem im wir auch sich werden oder aus bei nach wird sind einen',
  'nb-NO': 'og det er som på for med ikke av til har jeg et om så men vi kan fra eller også når her hos over etter mye skal skulle kommer dette disse',
  'da-DK': 'og det er som på for med ikke af til har jeg et om så men vi kan fra eller også når her hos over efter meget skal skulle kommer dette disse',
  'fi-FI': 'ja on ei että se oli hän mutta ovat kun niin myös tai joka sekä ole mitä voi kuin tämä ovat olla sen jos nyt vain',
  'fr-FR': 'le la les et des est une un dans que qui pour pas sur avec ce il je nous vous plus par sont au du ne se cette mais ou',
  'es-ES': 'el la los las que de y en un una es por con no para se del al lo como más pero sus le ya este está son también',
};
const SETS = Object.entries(WORDS).map(([k, w]) => [k, new Set(w.split(' '))]);

function textLang(text) {
  const words = String(text).slice(0, 200000).replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`|https?:\/\/\S+/g, ' ').toLowerCase().match(/\p{L}+/gu) || [];
  const all = SETS.map(([k, set]) => [k, words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0)]).sort((a, b) => b[1] - a[1]), [best, next] = all;
  if (best[1] >= 3 && best[1] > words.length * 0.08 && best[1] > next[1]) return best[0];
  // (a list has few small words: of these languages only Swedish has å and neither æ nor ø)
  const letters = words.join(''); return all.every(x => x[1] < 3) && /å/.test(letters) && !/[æø]/.test(letters) ? 'sv-SE' : '';
}
module.exports = { textLang };
