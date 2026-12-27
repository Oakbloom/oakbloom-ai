// 2.26 test: YouTube reading in read_web_page, with YouTube answered locally (no internet).
// node test-setup/yt_unit.js <app dir>
const path = require('path'), assert = require('assert');
const APP = process.argv[2] || path.join(__dirname, '..', 'app');
const dns = require('node:dns').promises;
dns.lookup = async () => [{ address: '142.250.74.14', family: 4 }];
let MODE = 'ok'; const seen = [];
const player = extra => ({ playabilityStatus: { status: 'OK' }, videoDetails: { title: 'How heat pumps work', author: 'Energy Lab', lengthSeconds: '754',
  shortDescription: 'A short film about heat pumps.\n0:00 Intro\n1:10 The cycle\n5:30 Costs' }, ...extra });
const tracks = [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en&kind=asr', languageCode: 'en', kind: 'asr', name: { simpleText: 'English (auto-generated)' } },
  { baseUrl: '/api/timedtext?v=abcdefghijk&lang=sv', languageCode: 'sv', name: { runs: [{ text: 'Swedish' }] } }];
const page = p => `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(p)};var meta = {"a":"}"};</script></html>`;
const json3 = { events: [{ tStartMs: 0, segs: [{ utf8: 'Hej och' }, { utf8: ' välkommen.' }] }, { tStartMs: 15000, segs: [{ utf8: 'En värmepump flyttar värme.' }] },
  { tStartMs: 31000, segs: [{ utf8: '\n' }] }, { tStartMs: 40000, segs: [{ utf8: 'Kompressorn "trycker" ihop gasen {}.' }] }] };
const R = (body, status = 200, type = 'text/html') => new Response(body, { status, headers: { 'content-type': type } });
global.fetch = async (url, opts) => {
  const u = new URL(String(url)); seen.push(u.href);
  if (u.pathname === '/watch') {
    if (MODE === 'consent') return new Response('', { status: 302, headers: { location: 'https://consent.youtube.com/m?continue=x' } });
    if (MODE === 'nocaps') return R(page(player({})));
    if (MODE === 'private') return R(page({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'This video is private' } }));
    return R(page(player({ captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } } })));
  }
  if (u.hostname === 'consent.youtube.com') return R('<html><title>Before you continue to YouTube</title></html>');
  if (u.pathname === '/oembed') return MODE === 'gone' ? R('Not Found', 404, 'text/plain') : R(JSON.stringify({ title: 'How heat pumps work', author_name: 'Energy Lab' }), 200, 'application/json');
  if (u.pathname === '/api/timedtext') return MODE === 'emptycaps' ? R('', 200, 'text/plain') : R(JSON.stringify(json3), 200, 'application/json');
  throw new Error('unexpected ' + u.href);
};
const tools = require(path.join(APP, 'core/lib/tools.js'));
const yt = require(path.join(APP, 'core/lib/youtube.js'));
(async () => {
  for (const [u, id] of [['https://youtu.be/abcdefghijk?t=3', 'abcdefghijk'], ['https://www.youtube.com/watch?v=abcdefghijk&list=x', 'abcdefghijk'], ['https://m.youtube.com/shorts/abcdefghijk', 'abcdefghijk'],
    ['https://www.youtube.com/embed/abcdefghijk', 'abcdefghijk'], ['https://www.youtube.com/@channel', null], ['https://notyoutube.com/watch?v=abcdefghijk', null], ['https://www.youtube.com/watch?v=bad', null]])
    assert.strictEqual(yt.videoId(u), id, u);
  const t = tools.makeTools({ web: true });
  const run = async (mode, url = 'https://youtu.be/abcdefghijk') => { MODE = mode; seen.length = 0; const r = await t.execute('read_web_page', { url }); return r; };

  let r = await run('ok');
  console.log('--- ok:\n' + r.text + '\n  summary:', r.summary);
  assert(r.ok && /Transcript \(Swedish\)/.test(r.text) && /\[0:00\] Hej och välkommen\. En värmepump/.test(r.text) && /\[0:40\] Kompressorn "trycker"/.test(r.text) && /Length: 12:34/.test(r.text));
  assert(seen.some(s => s.includes('lang=sv') && s.includes('fmt=json3')), 'picked the human Swedish track');
  r = await run('emptycaps'); console.log('--- empty captions:', r.summary, '|', r.text.split('\n').pop());
  assert(r.ok && /No transcript: YouTube did not hand out/.test(r.text) && /Description:/.test(r.text));
  r = await run('nocaps'); console.log('--- no captions:', r.summary, '|', r.text.split('\n').pop()); assert(/the video has no captions/.test(r.text));
  r = await run('consent'); console.log('--- consent:', r.summary, '|', r.text.split('\n').pop()); assert(r.ok && /Channel: Energy Lab/.test(r.text) && /cookies/.test(r.text));
  assert(!seen.some(s => /timedtext/.test(s)), 'no caption call without the page');
  r = await run('private'); console.log('--- private:', r.summary, '|', r.text.split('\n').pop()); assert(/This video is private/.test(r.text));
  // the page does not open and oEmbed says 404: the video is gone
  const f0 = global.fetch; global.fetch = async (url, o) => (String(url).includes('/watch') ? new Response('', { status: 404 }) : f0(url, o));
  r = await run('gone'); console.log('--- gone:', r.ok, r.summary); assert(!r.ok && /does not exist or is private/.test(r.text)); global.fetch = f0;
  // a normal page still goes the normal way
  const other = await t.execute('read_web_page', { url: 'https://www.youtube.com/@channel' }).catch(e => ({ text: e.message }));
  console.log('--- channel page goes the normal way:', String(other.text || other.summary).slice(0, 80));
  console.log('ALL YOUTUBE TESTS PASSED');
})().catch(e => { console.error('FAILED', e); process.exit(1); });
