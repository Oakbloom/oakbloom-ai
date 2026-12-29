// 2.135: a chat printed from the dark theme, with a file open beside it: white paper, only the conversation, nothing cut off.
//   node test-setup/t135_print_ui.js   (starts its own Core and engine; SHOTS=folder keeps the PDF)
'use strict';
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oak131-ui-')), OUT = process.env.SHOTS || dir, CORE = 3141, LLAMA = 9941, K = 'a'.repeat(64);
const wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++; };
fs.mkdirSync(path.join(dir, 'data')); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ welcomed: true }));
const log = fs.openSync(path.join(dir, 'log'), 'w'), io = { stdio: ['ignore', log, log], cwd: path.join(__dirname, '..') };
const kids = [spawn('python3', ['test-setup/fake_llama.py', String(LLAMA)], { ...io, env: { ...process.env, OAK_REQS: path.join(dir, 'reqs.jsonl') } }),
  spawn(process.execPath, ['-r', './test-setup/mock.js', 'app/core/core.js'], { ...io, env: { ...process.env, HOME: dir, OAK_ENGINE_URL: `http://127.0.0.1:${LLAMA}`, OAK_DATA: path.join(dir, 'data'), OAK_PORT: String(CORE), OAK_TOKEN: K } })];

(async () => {
  for (let i = 0; i < 80; i++) { await wait(150); try { await fetch(`http://127.0.0.1:${LLAMA}/health`); await fetch(`http://127.0.0.1:${CORE}/`); break; } catch { /* not yet */ } }
  const browser = await chromium.launch(), errs = [];
  const pg = await (await browser.newContext({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 })).newPage();
  pg.setDefaultTimeout(8000); pg.on('pageerror', e => errs.push(e.message));
  const load = async () => { await pg.goto('about:blank'); await pg.goto(`http://127.0.0.1:${CORE}/#k=${K}`); await pg.waitForTimeout(1200); };
  await load();
  const idle = async () => { await pg.waitForFunction(() => !state.busy); await pg.waitForTimeout(400); };
  const send = async t => { await pg.fill('#input', t); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => state.busy); await idle(); };


  await send('first question'); await send('second question');
  await pg.locator('.msg.ai').last().locator('[title="Regenerate answer"]').click(); await pg.waitForFunction(() => state.busy); await idle();
  const id = await pg.evaluate(() => state.current.id);
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(dir, 'data', 'oakbloom.db'));
  const long = '# A long answer\n\n' + Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}. A bearing lets a shaft turn with little friction, and this text goes on so that the answer is longer than one page.`).join('\n\n') +
    '\n\n| Item | Cost |\n|---|---|\n| Rent | 8200 |\n\n```js\nconst veryLong = "' + 'x'.repeat(260) + ' the end";\n```\n\nThe last line åäö.';
  db.prepare("update chat_messages set content = ? where id = (select max(id) from chat_messages where chat_id = ? and role = 'assistant')").run(long, id);
  await pg.evaluate(() => applyTheme('dark')); await pg.evaluate(i => openChat(i), id); await pg.waitForTimeout(800);
  await pg.evaluate(() => { document.querySelector('#panel').hidden = false; });   // a file open beside the chat

  // What the page looks like on paper. (To see it: SHOTS=folder, chat.pdf.)
  // 2.208: the PDF gets the chat's name, and no line of the browser's own (the address of Oakbloom's page) at the foot.
  const paged = await browser.newPage(), sheet = path.join(OUT, 'foot.pdf');
  await paged.setContent('<title>t</title><style>' + (fs.readFileSync(path.join(__dirname, '../app/core/ui/style.css'), 'utf8').match(/@page \{.*\}/) || [''])[0] + '</style><p>only this</p>');
  await paged.pdf({ path: sheet, displayHeaderFooter: true, preferCSSPageSize: true, margin: { top: '1cm', bottom: '1cm', left: '1cm', right: '1cm' } }); await paged.close();
  const words = require('node:child_process').spawnSync('pdftotext', [sheet, '-'], { encoding: 'utf8' });
  if (words.error) console.log('--  the foot was not read (no pdftotext here)'); else check(words.stdout.replace(/\s+/g, ' ').trim() === 'only this 1', `only a page number at the foot: ${JSON.stringify(words.stdout)}`);
  const names = await pg.evaluate(() => { const was = document.title; dispatchEvent(new Event('beforeprint')); const on = document.title; dispatchEvent(new Event('afterprint')); return { was, on, back: document.title, chat: state.current.title }; });
  check(names.on === names.chat && names.back === names.was && names.on !== names.was, `the paper has the chat's name: ${JSON.stringify(names)}`);
  await pg.evaluate(() => applyTheme('dark'));
  await pg.pdf({ path: path.join(OUT, 'chat.pdf'), format: 'A4', printBackground: true });
  await pg.emulateMedia({ media: 'print' }); await pg.evaluate(() => dispatchEvent(new Event('beforeprint')));
  const seen = await pg.evaluate(() => {
    const dark = c => { const m = c.match(/[\d.]+/g).map(Number); return m[3] !== 0 && m[0] + m[1] + m[2] < 380; }, shown = s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length);
    const pre = [...document.querySelectorAll('.code pre')].pop();
    return { dark: ['body', '.code', '.md table', '.md th', '.md td', '.msg.user .body'].filter(s => [...document.querySelectorAll(s)].some(e => dark(getComputedStyle(e).backgroundColor))),
      extra: ['#panel', '#side', '.speed', '.code-bar .copy', '.actions', '#ask'].filter(shown), cut: pre.scrollWidth > pre.clientWidth + 1, whole: getComputedStyle(document.querySelector('.msg.ai')).breakInside };
  });
  check(!seen.dark.length, `nothing dark on paper: ${seen.dark}`); check(!seen.extra.length, `only the conversation: ${seen.extra}`);
  check(!seen.cut, 'long code lines wrap'); check(seen.whole === 'auto', 'a long answer may start on the page of its question');
  await pg.evaluate(() => { theme = 'dark'; dispatchEvent(new Event('afterprint')); });
  check(await pg.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'the dark theme is back afterwards');
  check(!errs.length, 'no errors in the window ' + errs.join(' | '));
  await browser.close(); for (const k of kids) k.kill(); db.close();
  console.log(bad ? `${bad} failed (log: ${dir}/log)` : 't135 print ui passed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); for (const k of kids) k.kill(); process.exit(1); });
