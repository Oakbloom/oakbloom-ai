// Oakbloom - memory across chats. A short list of facts about the user (name, work, computers, how they
// like answers), kept in data/memory.json on this computer. The model adds and removes facts with the
// remember / forget tools; the user sees, edits and deletes everything in Setup.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const safefile = require('./safefile');

const MAX_ITEMS = 120, MAX_CHARS = 300, PROMPT_CHARS = 6000;
let FILE = null;

function configure(dataDir) { FILE = path.join(dataDir, 'memory.json'); }
function load() {
  const a = safefile.readJson(FILE, []); return Array.isArray(a) ? a : [];
}
function save(list) {
  safefile.write(FILE, JSON.stringify(list, null, 2));
}
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
const key = s => norm(s).toLowerCase().replace(/[.!]+$/, '');
// 2.129: "The user's dog is called Örjan" and "The user's dog's name is Örjan and they live in Östersund" say the same thing
// twice. Two facts are compared by the words that carry them (names, things, numbers), without "the user", "is called" and
// so on: when one has every such word of the other, the fuller one is kept. A word that turns the meaning around (not,
// never, no longer) or says that it is about somebody else (wife, brother) must be in both.
const FILLER = new Set(('the a an user users user\'s they their them he she his her him i my me is are was be been being am has have had having do does called named name names and or of in on at to for with that this it its as by from who which also very ' +
  'en ett den det de användaren användarens hen hens han hon hans hennes jag min mitt mina är var har hade heter kallas namn namnet och eller i på av till för med som att om sin sitt sina också').split(' '));
const TURNS = /^(not|no|never|without|except|former|formerly|longer|stopped|quit|used|dislikes?|hates?|avoids?|cannot|\w+n't|inte|ingen|inga|inget|aldrig|utan|slutat|förut|tidigare|ej|ogillar|hatar|undviker|wife|husband|partner|girlfriend|boyfriend|brothers?|sisters?|sons?|daughters?|child|children|kids?|mother|father|mom|dad|parents?|friends?|boss|colleagues?|neighbou?rs?|fru|frun|man|mannen|sambo|bror|syster|son|sonen|dotter|dottern|barn|barnen|mamma|pappa|vän|chef|kollega|granne)$/;
const words = s => new Set((norm(s).toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}\p{N}]+(?:['.,:-][\p{L}\p{N}]+)*/gu) || []).map(w => w.replace(/'s$/, '')).filter(w => !FILLER.has(w)));
// 'known': everything in b is in a already; 'fuller': b says all that a says, and more; '' otherwise.
function overlap(a, b) {
  const A = words(a), B = words(b);
  if (Math.min(A.size, B.size) < 2) return '';                     // one word is too little to go by
  const turn = S => [...S].filter(w => TURNS.test(w)).sort().join();
  if (turn(A) !== turn(B)) return '';
  if ([...B].every(w => A.has(w))) return 'known';
  return [...A].every(w => B.has(w)) ? 'fuller' : '';
}
const newId = () => crypto.randomBytes(3).toString('hex');

function list() { return load(); }
function add(text, chatId) {
  const t = norm(text).slice(0, MAX_CHARS);
  if (!t) throw new Error('the fact was empty');
  const all = load();
  const same = all.find(m => key(m.text) === key(t));
  if (same) return { item: same, existed: true };
  if (all.some(m => overlap(m.text, t) === 'known')) return { item: all.find(m => overlap(m.text, t) === 'known'), existed: true };
  const less = all.filter(m => overlap(m.text, t) === 'fuller');
  if (less.length) {                                               // the new fact takes the place of what it covers
    const [m] = less; m.text = t; m.updated = new Date().toISOString();
    save(all.filter(x => x === m || !less.includes(x)));
    return { item: m, existed: false };
  }
  if (all.length >= MAX_ITEMS) throw new Error(`memory is full (${MAX_ITEMS} facts); forget an old fact first`);
  const item = { id: newId(), text: t, created: new Date().toISOString(), chat: chatId || null };
  all.push(item); save(all);
  return { item, existed: false };
}
function update(id, text) {
  const t = norm(text).slice(0, MAX_CHARS);
  if (!t) throw new Error('the fact was empty');
  const all = load(); const m = all.find(x => x.id === id);
  if (!m) throw new Error(`there is no fact with id ${id}`);
  m.text = t; m.updated = new Date().toISOString(); save(all);
  return m;
}
function remove(id) {
  const all = load(); const i = all.findIndex(x => x.id === id);
  if (i < 0) return null;
  const [m] = all.splice(i, 1); save(all);
  return m;
}
function clear() { save([]); }

// The facts as they go into the system prompt (newest last, capped).
function promptLines() {
  const all = load();
  const out = []; let size = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const line = `- [${all[i].id}] ${all[i].text}`;
    if (size + line.length > PROMPT_CHARS) break;
    out.unshift(line); size += line.length + 1;
  }
  return out;
}

// ---------- the model's tools ----------
const DEFS = [
  { type: 'function', function: { name: 'remember',
    description: 'Save one lasting fact about the user for later chats, as one short sentence in the third person ("Works as an electrician").',
    parameters: { type: 'object', properties: {
      fact: { type: 'string' },
      replaces: { type: 'string', description: 'Id of a saved fact that this one corrects' },
    }, required: ['fact'] } } },
  { type: 'function', function: { name: 'forget',
    description: 'Delete a saved fact that the user wants forgotten or that is no longer true.',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'The id shown in [brackets]' } }, required: ['id'] } } },
];
function label(name, a) {
  if (name === 'remember') return `Remembering: ${norm(a.fact).slice(0, 90)}`;
  if (name === 'forget') return 'Forgetting a saved fact';
  return null;
}
function execute(name, a, chatId) {
  try {
    if (name === 'remember') {
      if (a.replaces) { const m = update(String(a.replaces), a.fact); return { ok: true, text: `Updated fact [${m.id}].`, summary: 'updated', memory: m.id, sources: [] }; }
      const r = add(a.fact, chatId);
      return { ok: true, text: r.existed ? `Already saved as [${r.item.id}].` : `Saved as [${r.item.id}].`, summary: r.existed ? 'already known' : 'saved', memory: r.item.id, sources: [] };
    }
    if (name === 'forget') {
      const m = remove(String(a.id || ''));
      return m ? { ok: true, text: `Forgot [${m.id}]: ${m.text}`, summary: 'forgotten', sources: [] } : { ok: false, text: `There is no fact with id ${a.id}.`, summary: 'not found', sources: [] };
    }
  } catch (e) { return { ok: false, text: `Error: ${e.message}`, summary: e.message, sources: [] }; }
  return null;
}

module.exports = { overlap, configure, list, add, update, remove, clear, promptLines, DEFS, label, execute };
