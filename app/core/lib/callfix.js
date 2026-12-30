// Oakbloom Core - a step that a model wrote almost right (2.204, seen with Gemma 4 12B: 4 of 4 web pages, 0 of 9 with Qwen 4). It ends a
// long text with ` or " instead of its own mark, so the rest of the step stands in the text: </html>\n```,path: "snake.html",why:
'use strict';

const CALL = /\s*(?:```\s*)?<\|?tool_call\|?>\s*(?:<\|?tool_call\|?>|call:)[\s\S]{0,4000}$/;
// { args, cut }: the arguments without such a tail, and with what the tail says where that was missing. `names`: the tool's own arguments.
function mend(args, names) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || !names.length) return { args, cut: 0 };
  const key = `(?:${names.map(n => n.replace(/\W/g, '\\$&')).join('|')})`, more = `\\s*,\\s*${key}\\s*:\\s*(?:"[^"\\n]{0,600}"?|'[^'\\n]{0,600}'?)?`;
  const tail = new RegExp(`[\`"']{1,3}((?:${more})+)\\s*$`), out = { ...args }; let cut = 0;
  for (const [k, v] of Object.entries(args)) {
    if (typeof v !== 'string' || v.length < 4) continue;
    let t = v.replace(CALL, ''); if (/<\/html>\s*```\s*$/i.test(t) && !/^\s*```/.test(t)) t = t.replace(/```\s*$/, ''); const m = tail.exec(t.slice(-3000));
    // {a:"x",path:"y"} written out on one line has its end; a tail never has one.
    if (m) {
      t = t.slice(0, Math.max(0, t.length - 3000)) + t.slice(-3000).slice(0, m.index);
      for (const x of m[1].matchAll(new RegExp(`(${key})\\s*:\\s*(?:"([^"\\n]+)"|'([^'\\n]+)')`, 'g'))) if (args[x[1]] === undefined || args[x[1]] === '') out[x[1]] = x[2] ?? x[3];
    }
    if (t === v) continue;
    // the ``` that closed a block which was never opened
    if ((t.match(/^\s*```/gm) || []).length % 2) t = t.replace(/\n\s*```\s*$/, '\n');
    out[k] = t; cut += v.length - t.length;
  }
  return { args: cut ? out : args, cut };
}

// Does the answer end by saying what it is about to do, with nothing done after it ("I will fix that now.")? English and Swedish.
// Not a question, not something that waits for the user, not a word about later.
const DO = '(?:list(?:ing)?(?=[^:\\n]*$)|(?:find|renam|mov|fix|correct|mak|creat|writ|rewrit|updat|chang|install|run|build|add|generat|sav|start|proceed|redo|replac|remov|check|look|search|open|read|convert|calculat)e?(?:n?ing)?)';
const SAYS = new RegExp(`(?:^|[.!:\\n]\\s*)(?:(?:okay|ok|sure|now|first|next|sorry|then)[,.!]?\\s+)?(?:(?:I will|I['’]ll|I am going to|I['’]m going to|let me|I am now|I['’]m now|I am|I['’]m)\\s+(?:(?:now|just|quickly|also|first|go ahead and)\\s+)*${DO}\\b|(?:jag|nu)\\s+(?:ska|kommer att|ska jag)\\s+(?:(?:nu|bara|först)\\s+)*(?:rätta|fixa|göra|skapa|skriva|uppdatera|ändra|installera|köra|bygga|lägga|spara|börja|kontrollera|söka|öppna|läsa))[^\\n?]{0,240}[.:…]*\\s*$`, 'i');
const WAITS = /\b(?:when you|once you|if you|after you|as soon as|let me know|tell me|until you|your (?:answer|go-ahead|ok|approval)|would you|do you|next time|from now on|in the future|när du|om du|så snart|säg till|framöver|i fortsättningen)\b/i;
function onlyPromised(text) {
  const t = String(text || '').trim(), last = t.split(/\n\s*\n/).pop();
  return !!t && t.length < 4000 && !/\?/.test(last) && !WAITS.test(last) && !/```/.test(last) && SAYS.test(last);
}

// What to say to the model when its answer leaves the work undone, else ''. The second: Oakbloom told it that a total in its workbook is
// wrong, and it answers that this is mended without having made the file again (seen: "I have recreated hours.xlsx with the correct sums").
const MENDED = /\b(?:re-?created|corrected|fixed|updated|adjusted|re-?calculated|rättat|korrigerat|uppdaterat|justerat)\b/i;
// Said to be done, in a chat where no step was ever run (seen: "I have created a reminder for you"). Only deeds that words in the chat cannot
// be: a letter, a table or a page may well stand in the answer itself.
const CLAIMS = new RegExp(`\\b(?:I(?:['’]ve| have)|jag har)\\s+(?:(?:now|just|also|already|nu|också)\\s+)?(?:(?:set|created|added|scheduled|made|saved|put|skapat|lagt|satt|ställt|sparat)\\b[^.!?\\n]{0,60}\\b(?:reminder|alarm|calendar (?:event|entry)|(?:to|in) (?:my|your|the) (?:memory|calendar)\\b(?! \\w+ (?:file|table|year))|påminnelse|i (?:din |min )?(?:kalendern?|minnet))|(?:noted|remembered|noterat)\\s+(?:this|that|it|your|down|det|att|din|ditt)|(?:sent|skickat)\\b[^.!?\\n]{0,40}\\b(?:e-?mail|mail|message|mejl\\w*|meddelande\\w*)|(?:installed|uninstalled|deleted|renamed|installerat|avinstallerat|raderat|döpt om)\\b)`, 'i');
// Files that the answer says it saved, but that no step of the chat has ever named (seen: "saved as part-cut.step and part-cut.stl", and
// neither was there). Only lines that speak of it as done, and a list under such a line.
const DONE = /\b(?:saved|created|made|exported|written|wrote|generated|sparat|sparad\w*|skapat|skapad\w*|exporterat|exporterad\w*|gjort)\b/i, NOT_YET = /\b(?:will|would|can|could|should|if|not|cannot|to be|want|kan|skulle|om|inte|ska|vill)\b|n['’]t\b|\?/i;
const NAMES = /(?<![\w.\/\\-])((?:~|[A-Za-z]:)?[\w.\/\\-]*[\w-]\.(?:docx|xlsx|pptx|pdf|step|stp|stl|3mf|png|jpe?g|svg|html|csv|ics|zip|mp3|wav|mp4))\b/gi;
// Or that it lies somewhere (seen: "photos_archive.zip is also in the Workspace folder").
const HERE = /\.\w{2,5}[`*"']*\s+(?:is|are|finns|ligger)\s+(?:(?:now|also|nu|också)\s+)*(?:in|at|on|i|på)\s/i;
function neverMade(text, rows) {
  const known = rows.map(r => (r.role === 'tool' ? (r.data && r.data.ok === false ? '' : `${r.content || ''} ${JSON.stringify([r.data && r.data.args, r.data && r.data.files, r.data && r.data.file])}`) : r.role === 'user' ? `${r.content || ''} ${JSON.stringify(r.data || '')}` : '')).join('\n').toLowerCase();
  const out = new Set(); let list = false, made = false;
  for (const l of String(text || '').replace(/```[\s\S]*?(?:```|$)/g, '').split('\n')) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s/.test(l), says = (DONE.test(l) || HERE.test(l)) && !NOT_YET.test(l);
    if (says || (item && list)) for (const m of l.matchAll(NAMES)) { if (!says && NOT_YET.test(made ? l.slice(0, m.index) : l)) continue; const n = m[1].split(/[\\/]/).pop(); if (!known.includes(n.toLowerCase())) out.add(n); }
    // "I created two versions:" and then "2. photos.zip (most people can open it)": what stands after the name is about it, not a plan.
    if (l.trim() && !item) { list = says && /:\s*\**\s*$/.test(l); made = list && /\b(?:I|jag)(?:['’]ve| have| har)?\s+(?:\w+\s+)?(?:saved|created|made|exported|wrote|generated|sparat|sparade|skapat|skapade|gjort|gjorde)\b/i.test(l.split(/[.!]\s/).pop()); }
  }
  return [...out].slice(0, 5);
}
// 2.204: files were renamed, and the answer gives names that none of them has (seen: a pattern gave "_DSC_9001.png", and the user read
// "2026-07-14_DSC_9001.png"). The names stand in the step's result (lib/wayback.js); only when all of them do.
function misnamed(text, rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'), notes = rows.slice(at + 1).filter(r => r.role === 'tool').map(r => /^Their names now: (.*)\. Tell the user these/m.exec(r.content || '')).filter(Boolean);
  if (!notes.length) return '';
  const now = notes.pop()[1], ends = [...new Set([...now.matchAll(/\.(\w{1,5})(?=;| ->|$)/g)].map(m => m[1].toLowerCase()))]; if (!ends.length) return '';
  const known = rows.filter(r => r.role === 'tool' || r.role === 'user').map(r => `${r.content || ''} ${JSON.stringify((r.data && r.data.args) || '')}`).join('\n').toLowerCase(), out = new Set();
  for (const l of String(text || '').split('\n')) if (!NOT_YET.test(l)) for (const m of l.matchAll(new RegExp(`[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.-]*\\.(?:${ends.join('|')})(?![\\p{L}\\p{N}])`, 'giu'))) if (!known.includes(m[0].toLowerCase()) && !/YY|XX|ÅÅ/.test(m[0])) out.add(m[0]);
  return out.size ? `You wrote ${[...out].slice(0, 4).join(', ')}, but no file has ${out.size > 1 ? 'those names' : 'that name'}. What they are really called: ${now}. If that is not what the user asked for, mend it now; then answer with the real names.` : '';
}
// Renamed, undone again by itself, and then told as renamed (seen: the user read new names while the old ones were in the folder).
function undone(text, rows) {
  const now = rows.slice(rows.map(r => r.role).lastIndexOf('user') + 1).filter(r => r.role === 'tool'), last = (f, from = -1) => now.reduce((at, r, i) => (i > from && f(r) ? i : at), -1);
  const named = last(r => /^Their names now/m.test(r.content || '')), back = last(r => /\bundo-\d{14}-/.test((r.data && r.data.args && r.data.args.command) || '') && /Put back: [1-9]\d*\. Left: 0\./.test(r.content || ''), named);
  if (named < 0 || back < 0 || /Not undone yet/.test(now[back].content)) return '';
  const says = String(text || '').split('\n').some(l => /\b(?:renamed|döpt om|omdöpt\w*)\b/i.test(l) && !NOT_YET.test(l)), told = /\b(?:undid|undone|undo(?:ing)?|put (?:them |it |everything )?back|restored|reverted|old names|original names|ångra\w*|tillbaka|återställ\w*)\b/i.test(text || '');
  return says && !told ? 'You put the old names back yourself, so the files have their old names now, and nothing is renamed. Do the renaming now and look at the names, or say plainly that it is not done.' : '';
}
// 2.209: the outer size of a part, written as measured, that no measurement in the chat gave (seen: "Bounding box | expected 40 x 30 x 35 |
// measured 40 x 30 x 35 ✓" for a part that is 40 high, as its own steps had said). Only lines that speak of the outer size, in mm.
const N3 = String.raw`(-?\d+(?:\.\d+)?(?:e-?\d+)?)`, BY = String.raw`\s*(?:mm)?\s*[x×*]\s*`, THREE = new RegExp(`(?<![\\d.])${N3}${BY}${N3}${BY}${N3}(?![\\d]|\\s*[x×]\\s*\\d)`, 'gi');
const OUTER = /\b(?:bounding[ -]?box|bbox|overall (?:size|dimensions?)|outer (?:size|dimensions?)|yttermått\w*|totalmått\w*)\b/i, XYZ = String.raw`\[\s*${N3}\s*,\s*${N3}\s*,\s*${N3}\s*\]`;
function mismeasured(text, rows) {
  const boxes = [], keep = v => { if (v.every(Number.isFinite) && v.some(x => x > 0)) boxes.push(v); };
  for (const r of rows) if (r.role === 'tool' && !(r.data && r.data.ok === false)) {
    const t = String(r.content || '');
    for (const m of t.matchAll(new RegExp(`"min"\\s*:\\s*${XYZ}\\s*,\\s*"max"\\s*:\\s*${XYZ}`, 'g'))) keep([4, 5, 6].map(i => m[i] - m[i - 3]));
    for (const m of t.matchAll(new RegExp(`"max"\\s*:\\s*${XYZ}\\s*,\\s*"min"\\s*:\\s*${XYZ}`, 'g'))) keep([1, 2, 3].map(i => m[i] - m[i + 3]));
    for (const m of t.matchAll(new RegExp(`(?:\\bsize:? |"size"\\s*:\\s*\\[\\s*)${N3}(?: x |\\s*,\\s*)${N3}(?: x |\\s*,\\s*)${N3}`, 'g'))) keep([m[1], m[2], m[3]].map(Number));
  }
  if (!boxes.length) return '';
  const order = v => [...v].sort((a, b) => a - b), near = (a, b) => order(a).every((x, i) => Math.abs(x - order(b)[i]) <= Math.max(0.6, x * 0.01));
  for (const l of String(text || '').replace(/```[\s\S]*?(?:```|$)/g, '').split('\n')) {
    if (!OUTER.test(l) || /\b(?:cm|inch(?:es)?|scan)\b|\d\s*(?:in\b|")/i.test(l)) continue;
    for (const m of l.replace(/(\d),(?=\d)/g, '$1.').matchAll(THREE)) {
      const said = [m[1], m[2], m[3]].map(Number); if (boxes.some(b => [1, 10, 25.4].some(k => near(said, b.map(x => x * k))))) continue;
      const last = boxes.at(-1).map(x => +x.toFixed(2)).join(' x ');
      return `You wrote the outer size ${m[0].trim()}, but no step in this chat measured that; the last measurement gave ${last}. Write your answer again with what was measured. If it is about something else, say what.`;
    }
  }
  return '';
}
// 2.209: "Remind me tomorrow at 9", and the answer only says that it cannot (after a script that nobody can use): a calendar file can.
const REMIND = /\b(?:remind me|set (?:me )?(?:a |an )?(?:reminder|alarm)|påminn mig|sätt (?:en )?(?:påminnelse|ett alarm|alarm))\b/iu, CANNOT = /\b(?:can(?:no|['’])t|can not|unable to|not able to|don['’]t have (?:a|any|the) (?:way|tool|ability)|kan (?:tyvärr )?(?:inte|ej))\b[^.\n]{0,60}\b(?:remind|alarm|reminder|notif|påminn|larm)/iu;
// Or it promises what it cannot do (seen: "If you write to me tomorrow morning, I'll remind you", with a saved memory and no calendar file).
const WILL = /\bI(?:['’]ll| will| am going to)\b[^.\n]{0,40}\bremind\b|\bjag (?:påminner|kommer att påminna|ska påminna)\b|\breminder\b[^.\n]{0,40}\b(?:is|has been|was)\s+(?:now\s+)?(?:set|saved|noted|created|stored)\b|\bpåminnelsen?\b[^.\n]{0,40}\b(?:sparad|satt|skapad|noterad)\b/iu;
const TIMED = /\d|\b(?:tomorrow|tonight|today|morning|noon|evening|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|i ?morgon|ikväll|i kväll|idag|i dag|vecka|måndag|tisdag|onsdag|torsdag|fredag|lördag|söndag)\b/iu;
const reminderAsked = said => REMIND.test(String(said || '')) && TIMED.test(String(said || ''));
// The reminder saved as a lasting fact about the user: it comes back in every later chat, and reminds nobody.
const notAFact = said => (reminderAsked(said) && !/\b(?:remember|forget|keep in mind|memory|kom ihåg|glöm|minnet)\b/iu.test(said) ? 'Not saved: a reminder for one day is not a lasting fact about the user, and memory reminds nobody. A calendar file (.ics) made with write_file, with an alarm at that time, does.' : '');
// Any other way to say no to a reminder for a day or time (seen: "I can't actually do that. … doesn't have a scheduler or alarm feature, so I can't ping you").
const NOT_ABLE = /\b(?:can(?:no|['’])t|can not|unable|not able|(?:don|doesn)['’]t have|has no|have no|there(?:['’]s| is) no)\b|\bkan\b[^.\n]{0,20}\b(?:inte|ej)\b|\bhar ingen\b/iu;
// How one answer was to be, saved as how the user always wants it (seen: "prefers ~250 words", after "in about 250 words" was said once).
const WISH = /\b(?:asks?|prefers?|wants?|likes?|föredrar|vill ha)\b[^\n]{0,80}\b(?:answers?|explanations?|repl(?:y|ies)|responses?|words?|summar(?:y|ies)|texts?|svar|förklaringar|ord)\b/iu;
const LASTING = /\b(?:always|never|from now on|in (?:the )?future|every (?:time|answer)|all (?:my|your) (?:chats|answers)|remember|memory|prefer|usually|i (?:like|want|hate) (?:my|your|short|long|brief|concise|simple)|alltid|aldrig|framöver|hädanefter|i fortsättningen|kom ihåg|minnet|föredrar|brukar|jag vill (?:alltid )?ha (?:korta|långa|enkla))\b/iu;
const onlyThisAnswer = (fact, said) => (WISH.test(String(fact || '')) && !LASTING.test(String(said || '')) ? 'Not saved: that was how the user wanted this answer, not how they want every answer.' : '');
function noReminder(text, rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'); if (at < 0 || !REMIND.test(String(rows[at].content || '')) || !(CANNOT.test(String(text || '')) || (reminderAsked(rows[at].content) && (WILL.test(String(text || '')) || NOT_ABLE.test(String(text || '')))))) return '';
  if (rows.slice(at + 1).some(r => r.role === 'tool' && /\.ics\b/i.test(JSON.stringify((r.data && r.data.args) || '')))) return '';
  return 'You cannot remind them yourself, but a calendar can: write a file that ends in .ics with write_file, one event at the time the user named with an alarm (BEGIN:VALARM … TRIGGER:PT0S). Then say that you cannot remind them yourself, and that opening the file once puts it in their calendar, which does. If the time is not clear, ask instead.';
}
function leftUndone(text, rows) {
  if (onlyPromised(text)) return `You wrote: "${String(text).trim().split(/\n\s*\n/).pop().slice(0, 400)}" and then stopped, so it is not done. Do it now with your tools, or say plainly that you cannot.`;
  const claim = !rows.some(r => r.role === 'tool' && r.data && !r.data.notWritten) && CLAIMS.exec(String(text || ''));
  if (claim) return `You wrote "${claim[0]}", but no tool was used in this chat, so nothing of the kind was done. Do it now with your tools, or say plainly that it is not done and how the user can do it.`;
  const wrong = noReminder(text, rows) || undone(text, rows) || misnamed(text, rows) || mismeasured(text, rows); if (wrong) return wrong;
  const lost = neverMade(text, rows);
  if (lost.length) return `You wrote that ${lost.join(' and ')} ${lost.length > 1 ? 'were' : 'was'} saved, but no step in this chat made ${lost.length > 1 ? 'files with those names' : 'a file with that name'}. Make ${lost.length > 1 ? 'them' : 'it'} now, or name the files that are really there.`;
  const at = rows.map(r => r.role).lastIndexOf('user'), made = rows.slice(at + 1).filter(r => r.role === 'tool' && r.data && !r.data.notWritten && /^(create_document|write_file|edit_file|run_)/.test(r.data.name || '')).pop();
  const m = made && made.data.name === 'create_document' && /^Check the totals?: .*$/m.exec(made.content || '');
  if (!m) return '';
  if (MENDED.test(text || '')) return `You were about to say that the workbook is mended, but it has not been made again since this was found. ${m[0]}`;
  // The file is wrong, whether the answer has the right sum or not (seen: "18,999" in the answer, 19000 in the workbook). Only one that gives both has told it.
  const bare = String(text || '').replace(/(\d)[ ,.\u00a0](?=\d{3}(?!\d))/g, '$1').replace(/(\d),(?=\d)/g, '$1.'), sums = [...m[0].matchAll(/says (-?[\d.]*\d), but the numbers above it add up to (-?[\d.]*\d)/g)].flatMap(x => [x[1], x[2]]);
  return sums.some(x => !bare.includes(x)) ? `The workbook still has a total that is wrong, and your answer does not say so. ${m[0]} What is worked out from it there is wrong too. If the total is meant to be something else, say what it is.` : '';
}

// A step whose arguments are not JSON stays in the chat, and the engine then refuses every request that has it (llama.cpp: "Failed to parse
// tool call arguments", 3 chats of 3 ended by it). So the engine gets it empty, and the tool's answer says where it broke.
function readable(text) { try { const a = JSON.parse(text || '{}'); if (a && typeof a === 'object' && !Array.isArray(a)) return text || '{}'; } catch { /* below */ } return '{}'; }
function brokenAt(text) {
  const t = String(text || '');
  try { JSON.parse(t); return ''; } catch (e) { const m = /position (\d+)/.exec(e.message), at = m ? +m[1] : t.length; return ` (it breaks after …${JSON.stringify(t.slice(Math.max(0, at - 80), at))})`; }
}

module.exports = { readable, brokenAt, mend, onlyPromised, leftUndone, notAFact, onlyThisAnswer };
