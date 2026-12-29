// Oakbloom Core - what the user asks in a message so long that its text goes on the side as "Pasted text.txt" (2.24.1, 2.208).
// It stands first or last. Until 2.208 only a short first paragraph was looked at: a question written after the text went into
// the file with it, the model was told that there was no message, and it never saw the question.
'use strict';
const ASK = 500;
function split(content) {
  const text = String(content).trim(), first = text.search(/\n\s*\n/), head = first > 0 && first <= ASK ? text.slice(0, first).trim() : '';
  const rest = head ? text.slice(first).trim() : text;
  let last = rest.split(/\n\s*\n/).pop().trim();
  if (last.length > ASK) last = last.split('\n').pop().trim();                              // no empty line before it
  if (last.length > ASK) last = ((/(?:^|[.!?:]\s+)([^.!?]{8,400}\?)$/.exec(last)) || [, ''])[1];   // all on one line: a question that ends it
  // After a first paragraph that asks, the last one counts only when it is a question. Without one it is all there is to go by.
  const tail = last && last !== rest && (!head || last.includes('?')) ? last : '';
  return { ask: [head, tail].filter(Boolean).join('\n\n'), rest };                          // the text keeps its end: it may be the text's own
}
module.exports = { split };
