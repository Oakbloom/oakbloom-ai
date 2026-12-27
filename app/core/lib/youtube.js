// Oakbloom Core - 2.26: reading a YouTube video for read_web_page. A watch page has almost no readable text,
// so this reads what YouTube itself shows on the page: the title, channel, description, chapters and, when the
// page offers one, the caption track (the transcript). Only the public page and the caption address it gives
// are used: no other app clients, no tokens, no cookies. When YouTube does not hand out the transcript (it
// sometimes needs a token from its own player) or shows a consent page, the model gets the title and
// description and is told plainly that the transcript could not be read.

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

// The video id from any usual YouTube address, or null.
function videoId(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname); if (m) id = m[2]; }
  }
  return id && ID_RE.test(id) ? id : null;
}

// The JSON object that follows `marker` in a page (balanced braces, strings respected).
function jsonAfter(html, marker) {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const start = html.indexOf('{', at + marker.length);
  if (start < 0 || start - at - marker.length > 20) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

// Prefer captions written by people over automatic ones; among them the video's own language, then English,
// then Swedish, then whatever there is.
function pickTrack(tracks) {
  if (!Array.isArray(tracks) || !tracks.length) return null;
  const manual = tracks.filter(t => t.kind !== 'asr');
  const pool = manual.length ? manual : tracks;
  return pool.find(t => t.isDefault) || pool.find(t => /^en\b/i.test(t.languageCode || '')) ||
    pool.find(t => /^sv\b/i.test(t.languageCode || '')) || pool[0];
}

const clock = ms => { const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(x).padStart(2, '0')}`; };

// json3 captions → lines of "[m:ss] text", one per ~30 seconds so the model can point to a moment.
function transcriptFromJson3(text) {
  let j; try { j = JSON.parse(text); } catch { return ''; }
  const out = []; let cur = '', curAt = 0;
  for (const e of j.events || []) {
    if (!e.segs) continue;
    const t = e.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const at = e.tStartMs || 0;
    if (cur && at - curAt >= 30000) { out.push(`[${clock(curAt)}] ${cur}`); cur = ''; }
    if (!cur) curAt = at;
    cur += (cur ? ' ' : '') + t;
  }
  if (cur) out.push(`[${clock(curAt)}] ${cur}`);
  return out.join('\n');
}

// Chapters, when the description lists them ("0:00 Intro").
function chaptersOf(desc) {
  const lines = String(desc || '').split('\n').filter(l => /^\s*\(?\d{1,2}:\d{2}(:\d{2})?\)?\s+\S/.test(l));
  return lines.length >= 3 ? lines.map(l => l.trim()).slice(0, 60) : [];
}

// fetchText(url) → { status, ok, type, text, url } (tools.safeFetch). Returns a read_web_page result.
async function read(url, fetchText, PAGE_CHARS = 12000) {
  const id = videoId(url);
  if (!id) return null;
  const watch = `https://www.youtube.com/watch?v=${id}&hl=en`;
  let page = null, player = null;
  try { page = await fetchText(watch); } catch (e) { if (/stopped/.test(e.message)) throw e; }
  if (page && page.ok && /youtube\.com/.test(new URL(page.url).hostname) && !/consent\./.test(page.url)) player = jsonAfter(page.text, 'ytInitialPlayerResponse =');
  const vd = (player && player.videoDetails) || {};
  let title = vd.title || '', channel = vd.author || '', desc = vd.shortDescription || '';
  const seconds = Number(vd.lengthSeconds) || 0;

  // No page (consent page, blocked, gone): the oEmbed address still gives the title and channel.
  if (!title) {
    try {
      const o = await fetchText(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`);
      if (o.ok) { const j = JSON.parse(o.text); title = j.title || ''; channel = j.author_name || ''; }
      else if (o.status === 404 || o.status === 401) return { ok: false, text: `Could not read ${url}: the video does not exist or is private.`, summary: 'video not available', sources: [] };
    } catch (e) { if (/stopped/.test(e.message)) throw e; }
  }
  if (!title) return { ok: false, text: `Could not open the YouTube video ${url}.`, summary: 'could not open the video', sources: [] };

  const status = player && player.playabilityStatus && player.playabilityStatus.status;
  let transcript = '', lang = '', auto = false, why = '';
  const tracks = player && player.captions && player.captions.playerCaptionsTracklistRenderer && player.captions.playerCaptionsTracklistRenderer.captionTracks;
  const track = pickTrack(tracks);
  if (!player) why = 'YouTube did not show the video page to Oakbloom (it may have asked about cookies first)';
  else if (status && status !== 'OK') why = `YouTube says: ${(player.playabilityStatus.reason || status).toString().slice(0, 160)}`;
  else if (!track) why = 'the video has no captions';
  else {
    lang = (track.name && (track.name.simpleText || (track.name.runs || []).map(r => r.text).join(''))) || track.languageCode || '';
    auto = track.kind === 'asr';
    try {
      const cu = new URL(track.baseUrl, 'https://www.youtube.com');
      cu.searchParams.set('fmt', 'json3');
      const c = await fetchText(cu.href);
      transcript = c.ok ? transcriptFromJson3(c.text) : '';
      if (!transcript) why = 'YouTube did not hand out the captions to Oakbloom';
    } catch (e) { if (/stopped/.test(e.message)) throw e; why = 'the captions could not be fetched'; }
  }

  const head = [`YouTube video: ${title}`, channel && `Channel: ${channel}`, seconds && `Length: ${clock(seconds * 1000)}`, `Address: https://www.youtube.com/watch?v=${id}`].filter(Boolean).join('\n');
  const chapters = chaptersOf(desc);
  let body = '';
  if (transcript) {
    const room = Math.max(2000, PAGE_CHARS - head.length - Math.min(desc.length, 1500) - 200);
    const t = transcript.length > room ? transcript.slice(0, room * 0.75) + '\n[… middle of the transcript left out …]\n' + transcript.slice(-room * 0.25) : transcript;
    body = `${desc ? `Description:\n${desc.slice(0, 1500)}\n\n` : ''}Transcript (${lang}${auto ? ', automatic captions' : ''}):\n${t}`;
  } else {
    body = `${desc ? `Description:\n${desc.slice(0, 4000)}\n\n` : ''}${chapters.length && !desc ? `Chapters:\n${chapters.join('\n')}\n\n` : ''}` +
      `[No transcript: ${why || 'it could not be read'}. Only the ${desc ? 'title and description are' : 'title is'} known; say so to the user instead of guessing what is said in the video.]`;
  }
  return {
    ok: true,
    text: `${head}\n\n${body}`,
    summary: transcript ? `${title} (transcript, ${Math.round(transcript.length / 100) / 10}k characters)` : `${title} (no transcript)`,
    sources: [{ title, url: `https://www.youtube.com/watch?v=${id}` }],
  };
}

module.exports = { read, videoId, jsonAfter, pickTrack, transcriptFromJson3, chaptersOf };
