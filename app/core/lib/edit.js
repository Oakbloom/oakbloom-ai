// Oakbloom Core - the edit_file tool shared by both workspaces: replaces one exact piece of a file, so the
// model fixes only what is wrong instead of writing the whole file again.
'use strict';

const DEF = { type: 'function', function: { name: 'edit_file',
  description: 'Change part of a text file in the workspace: replaces old_text, which must appear exactly once, with new_text. ' +
    'Use it for fixes instead of writing the whole file again. Copy old_text exactly from the file, with a line or two around the change so it is unique.',
  parameters: { type: 'object', properties: {
    path: { type: 'string', description: 'e.g. "snake.html"' },
    old_text: { type: 'string' },
    new_text: { type: 'string', description: 'Empty to delete' },
  }, required: ['path', 'old_text', 'new_text'] } } };

// Returns { text } with the change applied, or { error } that tells the model what to do instead.
function apply(text, oldText, newText, name) {
  const old = String(oldText == null ? '' : oldText), neu = String(newText == null ? '' : newText);
  if (!old) return { error: 'old_text is empty. Give the exact text to replace (or use write_file for a new file).' };
  // Files from Windows may use CRLF while the model writes LF: match either.
  let hay = text, needle = old, rep = neu;
  if (!hay.includes(needle) && hay.includes('\r\n')) { needle = old.replace(/\r?\n/g, '\r\n'); rep = neu.replace(/\r?\n/g, '\r\n'); }
  const first = hay.indexOf(needle);
  if (first < 0) return { error: `old_text was not found in ${name}. Read the file with read_file and copy the text exactly, including spaces and line breaks.` };
  if (hay.indexOf(needle, first + 1) >= 0) return { error: `old_text appears more than once in ${name}. Include a few more lines around it so it is unique.` };
  const out = hay.slice(0, first) + rep + hay.slice(first + needle.length);
  const line = hay.slice(0, first).split('\n').length;
  const removed = needle.split('\n').length, added = rep ? rep.split('\n').length : 0;
  return { text: out, line, removed, added };
}

function summary(r) { return `line ${r.line}: ${r.removed} line${r.removed === 1 ? '' : 's'} → ${r.added}`; }

module.exports = { DEF, apply, summary };
