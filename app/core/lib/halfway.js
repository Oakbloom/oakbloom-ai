// 2.215: the text of an answer while it is being written, kept in a small file beside the chats. When Oakbloom stops in the middle of the
// answer (a crash, a power cut, an update), the next start puts the text in the chat as a stopped answer, and Continue goes on from there.
'use strict';
const fs = require('fs'), path = require('path');
const EVERY = 1500;   // ms between writes
const NAME = /^([0-9a-f-]{36})\.json$/;

function open(data) {
  const dir = path.join(data, 'halfway');
  const file = id => path.join(dir, `${id}.json`);
  const gone = id => { try { fs.rmSync(file(id), { force: true }); } catch { /* tried again at the next start */ } };
  return {
    // Follows one answer: see() gets each of its events, end() when it is over (its text is in the chat by then).
    follow(id, model) {
      let content = '', thinking = '', timer = null, over = !NAME.test(`${id}.json`);
      const write = () => {
        timer = null; if (over) return;
        if (!content && !thinking) return gone(id);
        try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file(id) + '.new', JSON.stringify({ content, thinking, model })); fs.renameSync(file(id) + '.new', file(id)); } catch { /* the answer matters more */ }
      };
      return {
        see(ev) {
          if (over) return;
          if (ev.type === 'round' || ev.type === 'discard' || ev.type === 'step') content = thinking = '';   // a step's own text is saved with the step
          else if (ev.type === 'mended') content = ev.text;
          else if (ev.type === 'text') content += ev.text || '';
          else if (ev.type === 'thinking') thinking += ev.text || '';
          else return;
          if (!timer) { timer = setTimeout(write, EVERY); timer.unref(); }
        },
        text() { return content || thinking ? { content, thinking } : null; },
        end() { over = true; clearTimeout(timer); gone(id); },
      };
    },
    // What was written of the answer that a stop cut off, or null.
    take(id) { try { const h = JSON.parse(fs.readFileSync(file(id), 'utf8')); return h && (h.content || h.thinking) ? h : null; } catch { return null; } },
    clear() { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* next time */ } },
  };
}
module.exports = { open, EVERY };
