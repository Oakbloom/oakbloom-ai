// 2.119: longer LTX-2.5 clips, made in parts. The engine runs a script of ours (its own language, "DGL") that makes a
// first part of 121 pictures and then shorter ones. Each of those starts from the last 17 pictures and the last sound of
// the part before, which stay as they are, so movement and sound carry on. Measured on an Arc B580: no join can be seen.
// Later parts have 81 pictures: they need more memory for each picture, and longer ones only fit with slower settings.
'use strict';
const FPS = 24, FIRST = 121, PICTURED = 97, LATER = 81, KEEP = 17, KEPT = 3;   // KEPT: the 17 pictures as the model counts them
const NEW = LATER - KEEP, SOUND = 25;                           // SOUND: the model's sound steps in a second


// What a clip is made of: a list of parts, { scene, fresh }. A fresh part starts from nothing, the others carry on from the
// part before. Several lines are scenes, one after the other, and each begins with a cut: a scene that carried on from the
// last pictures of the one before stayed in its place, whatever its text said.
// first: how many pictures a fresh part has. One that starts from a given picture needs more memory, so it is shorter (PICTURED).
function planFor(prompt, seconds, first = FIRST) {
  let texts = prompt.split('\n').map(t => t.trim()).filter(Boolean);
  const room = Math.max(1, Math.floor(seconds / 5 + 0.1));           // scenes of 5 seconds that fit
  if (texts.length > room) texts = Array.from({ length: room }, (_, i) => texts[room > 1 ? Math.round(i * (texts.length - 1) / (room - 1)) : 0]);   // the first and the last always stay
  // One part for each scene, and the rest of the time goes to the scenes from the first on.
  const more = Math.max(0, Math.round((seconds * FPS - texts.length * first) / NEW)), lengths = texts.map((_, i) => 1 + Math.floor((more + texts.length - 1 - i) / texts.length));
  const parts = lengths.flatMap((n, scene) => Array.from({ length: n }, (_, k) => ({ scene, fresh: !k })));
  const ends = lengths.map((_, i) => lengths.slice(0, i + 1).reduce((n, x) => n + first + (x - 1) * NEW, 0)), cuts = ends.slice(0, -1).map(n => n / FPS);   // where the cuts are, in seconds
  return { texts, parts, cuts, first, pictures: ends.at(-1) };
}

// Which earlier scenes a scene's first picture is drawn from, so that the people keep their looks: those that describe someone
// or some place in the same words (4 or more in a row), the longest description first, at most two. Of pictures with nearly the same words the
// earliest counts: later ones have more in them that does not belong here (a crowd from a street followed along onto a bridge).
function looksFrom(texts) {
  const words = texts.map(t => t.toLowerCase().match(/[\p{L}\p{N}'’-]+/gu) || []);
  return words.map((w, n) => {
    const free = w.map(() => true), from = [];
    while (from.length < 2) {
      let best = { len: 3 };
      for (let e = 0; e < n; e++) for (let i = 0; i < w.length; i++) for (let j = 0; j < words[e].length; j++) {
        let len = 0; while (free[i + len] && words[e][j + len] === w[i + len]) len++;
        if (len > best.len + (best.e === undefined || best.e === e ? 0 : 3)) best = { len, e, i };
      }
      if (best.e === undefined) break;
      free.fill(false, best.i, best.i + best.len);
      if (!from.includes(best.e)) from.push(best.e);
    }
    return from;
  });
}

// The chat model describes somebody once and then writes only "the fox", so it gives the looks by themselves, as
// "the fox: small, red, amber eyes; Mira: a girl with a braid", and they are put into every scene that names them. A scene that
// says only "she" has the people of the scene before. Returns the new texts and who is in each of them.
const PLAIN = new Set('the a an her his their my our and of with in on little small tiny big large tall short old young older younger new same red blue green yellow orange pink purple brown black white grey gray golden silver dark light'.split(' '));
const BODY = /^['’]s?\s+(?:\p{L}+\s+)?(?:face|eyes?|nose|mouth|head|hair|hands?|arms?|fingers?|shoulders?|back|feet|legs?|ears?|fur|tail|paws?|whiskers|wings?)(?!\p{L})/u;
function castIn(texts, who) {
  const wordsIn = t => [...t.matchAll(/[\p{L}\p{N}-]+/gu)].map(m => ({ w: m[0].toLowerCase(), at: m.index, end: m.index + m[0].length }));
  const cast = [...String(who || '').matchAll(/(?:^|[;\n])[\s\-*•]*([^:;\n]{2,50}):\s*([^;\n]+)/g)].map(m => {
    const name = m[1].replace(/["“”]/g, '').trim().replace(/^(the|a|an|her|his|their)\s+/i, ''), all = wordsIn(name).map(x => x.w), own = wordsIn(name).filter((x, i) => i && /^\p{Lu}/u.test(name.slice(x.at))).map(x => x.w);
    return { name, looks: m[2].trim().replace(/[.,\s]+$/, ''), all, more: all.filter(w => !PLAIN.has(w)), keys: [...new Set([...all.slice(-1), ...own, ...(own.includes(all.at(-1)) ? all.slice(-2, -1).filter(w => !PLAIN.has(w)) : [])])] };
  });
  // "grandmother mouse" is also "grandmother" when there are two mice; "cardboard rocket" is never just "cardboard".
  for (const c of cast) if (cast.some(d => d !== c && d.keys.some(k => c.keys.includes(k)))) c.also = c.more;
  for (const c of cast) if (c.also) c.keys = [...new Set([...c.keys, ...c.also])];
  const owners = w => cast.map((c, i) => i).filter(i => cast[i].keys.includes(w)), isHis = (x, i) => !!x && owners(x.w).length === 1 && owners(x.w)[0] === i;
  const told = (t, looks) => { const have = new Set(wordsIn(t).map(x => x.w)), want = wordsIn(looks).map(x => x.w).filter(w => w.length > 2); return want.length > 0 && want.filter(w => have.has(w)).length >= want.length * 0.7; };
  let before = [];
  const people = [], out = texts.map(text => {
    const ws = wordsIn(text), here = [], put = [], late = [];
    for (let k = 0; k < ws.length; k++) {
      const own = owners(ws[k].w);
      if (!own.length || (/^['’]s?\s/.test(text.slice(ws[k].end)) && !BODY.test(text.slice(ws[k].end)))) continue;      // at "Grandma's cottage" she need not be there
      // Two mice: the word beside it says which ("grandmother mouse", "the mouse Pip"), else it is the first one in the list.
      const i = own.find(o => [ws[k - 1], ws[k - 2], ws[k + 1]].some(x => isHis(x, o))) ?? own.find(o => cast[o].all.length > 1 && ws[k - 1] && cast[o].all.includes(ws[k - 1].w) && !own.some(p => p !== o && cast[p].all.includes(ws[k - 1].w))) ?? own[0];
      while (ws[k + 1] && cast[i].all.includes(ws[k + 1].w) && /^\s+$/.test(text.slice(ws[k].end, ws[k + 1].at))) k++;
      if (here.includes(i)) continue;
      here.push(i);
      if (told(text, cast[i].looks)) continue;
      if (/^['’]/.test(text.slice(ws[k].end))) late.push(i); else put.push([ws[k].end, ` (${cast[i].looks})`]);
    }
    if (!here.length && /(?<!\p{L})(he|she|they)(?!\p{L})/iu.test(text)) { here.push(...before); late.push(...before); }
    let t = text; for (const [at, x] of put.reverse()) t = t.slice(0, at) + x + t.slice(at);
    if (late.length) t = `${t} In the picture: ${late.map(i => `${cast[i].name} (${cast[i].looks})`).join(' and ')}.`;
    if (here.length) before = here;
    people.push(here);
    return t;
  });
  return { texts: out, people };
}
// Which earlier scenes a scene's first picture is drawn from, at most two: for each one in it the earliest scene where they are
// alone. Somebody never seen alone comes from a picture with others, and if all who are here are in it, from that one only:
// drawn from that and one more, a mouse's last scene had two grandmothers and no mouse. Where nobody is named, the same words count.
function sourcesFor(texts, people = []) {
  const words = looksFrom(texts);
  return texts.map((_, n) => {
    const here = people[n] || [], earlier = people.slice(0, n);
    if (!here.length) return words[n];
    const alone = here.map(i => earlier.findIndex(p => p.length === 1 && p[0] === i)), seen = here.filter(i => earlier.some(p => p.includes(i)));
    const all = seen.length > 1 && here.some((i, k) => alone[k] < 0 && seen.includes(i)) ? earlier.findIndex(p => seen.every(i => p.includes(i))) : -1;
    if (all >= 0) return [all];
    return [...new Set(here.map((i, k) => (alone[k] >= 0 ? alone[k] : earlier.findIndex(p => p.includes(i)))).filter(k => k >= 0))].slice(0, 2);
  });
}

// stills: the first picture of each scene (a PNG of the clip's size), or nothing for a scene that starts from its text alone.
function script({ files, plan, stills = [], width, height, sigmas, seed, out, device }) {
  const q = s => JSON.stringify(String(s)), at = q(device || ''), slash = p => q(p.replace(/\\/g, '/'));
  const soundOf = n => Math.ceil(n / FPS * SOUND), { texts, parts } = plan, size = k => (parts[k].fresh ? plan.first : LATER);
  const start = k => (parts[k].fresh ? 0 : start(k - 1) + size(k - 1) - KEEP);                              // where part k begins in its scene, in pictures
  const from = k => Math.round(start(k) / FPS * SOUND) - Math.round(start(k - 1) / FPS * SOUND);          // the same in the sound of the part before
  const s = [];
  s.push(`# version: 0.0.0
fn pack_av(video, audio) {
    shape = tensor::shape(video)
    count = tensor::numel(audio)
    tail_channels = math::ceil_div(count, shape[0] * shape[1] * shape[2])
    tail_shape = [shape[0], shape[1], shape[2], tail_channels, 1]
    padded = tensor::pad(tensor::reshape(audio, [count]), [0, math::product(tail_shape) - count])
    return tensor::concat([video, tensor::reshape(padded, tail_shape)], axis = 3)
}
fn unpack_audio(packed, channels, audio_shape) {
    tail = packed[:, :, :, channels:]
    flat = tensor::reshape(tail, [tensor::numel(tail)])
    return tensor::reshape(flat[:math::product(audio_shape)], audio_shape)
}
fn main() {
    text = load_text_encoder(${slash(files.text)}, family = "ltxav", backend = ${at}, params_backend = "cpu", projection_path = ${slash(files.model)})`);
  texts.forEach((t, i) => { s.push(`    scene${i} = encode_prompt(text, ${q(t)}, width = ${width}, height = ${height})`); });
  s.push(`    model = load_dit(${slash(files.model)}, family = "ltxav", backend = ${at}, params_backend = "cpu")
    vae = load_vae(${slash(files.vae)}, family = "ltxav", backend = ${at}, params_backend = "disk")
    rng = make_rng("cuda", seed = ${seed})
    sigmas = tensor::vector([${sigmas}])
    empty0 = tensor::zeros(latent_shape(vae, width = ${width}, height = ${height}, frames = ${plan.first}))
    empty = tensor::zeros(latent_shape(vae, width = ${width}, height = ${height}, frames = ${LATER}))
    vs = tensor::shape(empty)
    ch = vs[3]
    blank = pack_av(empty0, tensor::zeros([16, ${soundOf(plan.first)}, 8, 1]))
    silent = tensor::zeros([16, ${soundOf(LATER)}, 8, 1])`);
  for (let k = 0; k < parts.length; k++) {
    const len = soundOf(size(k)), before = k && soundOf(size(k - 1)), still = parts[k].fresh && stills[parts[k].scene], goesOn = !parts[k].fresh || still, base = goesOn ? `base${k}` : 'blank';
    s.push(`    p${k} = predictor(model, scene${parts[k].scene}, audio_length = ${len}, fps = ${FPS})`);
    if (still) {
      // The first picture is given and stays as it is; the sound and the other pictures are made.
      s.push(`    first${k} = vae_to_dit_latents(vae, vae_encode(vae, image::to_f32(tensor::unsqueeze(image::load(${slash(still)}, channels = 3), axis = 3)), rng = rng, tiling = tiling()))
    base${k} = pack_av(tensor::replace_slice(empty0, first${k}, axis = 2, start = 0), tensor::zeros([16, ${len}, 8, 1]))
    mask${k} = pack_av(tensor::concat([tensor::full([vs[0], vs[1], 1, vs[3], 1], 0), tensor::full([vs[0], vs[1], tensor::shape(empty0)[2] - 1, vs[3], 1], 1)], axis = 2), tensor::full([16, ${len}, 8, 1], 1))`);
    } else if (!parts[k].fresh) {
      const kept = before - from(k);
      s.push(`    keep${k} = vae_to_dit_latents(vae, vae_encode(vae, image::to_f32(f${k - 1}[:, :, :, -${KEEP}:]), rng = rng, tiling = tiling()))
    base${k} = pack_av(tensor::replace_slice(empty, keep${k}, axis = 2, start = 0), tensor::replace_slice(silent, a${k - 1}[:, ${from(k)}:], axis = 1, start = 0))
    vmask${k} = tensor::concat([tensor::full([vs[0], vs[1], ${KEPT}, vs[3], 1], 0), tensor::full([vs[0], vs[1], vs[2] - ${KEPT}, vs[3], 1], 1)], axis = 2)
    amask${k} = tensor::concat([tensor::full([16, ${kept}, 8, 1], 0), tensor::full([16, ${len - kept}, 8, 1], 1)], axis = 1)
    mask${k} = pack_av(vmask${k}, amask${k})`);
    }
    s.push(`    start${k} = add_noise(p${k}, ${base}, tensor::randn_like(${base}, rng = rng), sigma = sigmas[0])
    x${k} = sample(start${k}, sigmas, predict = p${k}, method = "euler", rng = rng${goesOn ? `, base = base${k}, denoise_mask = mask${k}, mask_input = true` : ''})
    a${k} = unpack_audio(x${k}, channels = ch, audio_shape = [16, ${len}, 8, 1])
    f${k} = vae_decode(vae, dit_to_vae_latents(vae, x${k}[:, :, :, :ch]), tiling = tiling(temporal_tiling = true))`);
  }
  // The sound of each part is decoded by itself (a long one crashes the graphics card's decoder and takes 13 s a second on
  // the processor) and cut in the middle of what two parts share, where both have nearly the same sound.
  s.push(`    audio_vae = load_audio_vae(${slash(files.audio)}, family = "ltxav", backend = ${at}, params_backend = "cpu")`);
  const cut = k => { const before = soundOf(size(k - 1)), half = Math.floor((before - from(k)) / 2); return { end: from(k) + half, begin: half }; };
  for (let k = 0; k < parts.length; k++) s.push(`    s${k} = audio_vae_decode(audio_vae, a${k})`);
  // 16-bit sound: the window that turns the AVI into an MP4 reads only that.
  const step = n => `math::floor(s0.sample_rate * ${n} / ${SOUND})`;
  // The two decodings are close but not the same, so one fades into the other over 4 sound steps (0.16 s): a plain cut clicks.
  const FADE = 2, ramp = step(2 * FADE), sound = [];
  if (parts.some(p => !p.fresh)) s.push(`    ramp = tensor::reshape(tensor::affine(tensor::cast(tensor::arange(0, ${ramp}), dtype = "f32"), scale = 1 / ${ramp}), [1, ${ramp}])`);
  for (let k = 0; k < parts.length; k++) {
    const goesOn = !parts[k].fresh, next = parts[k + 1];
    if (goesOn) {
      const c = cut(k), piece = (n, at) => `s${n}.samples[:, ${step(at - FADE)}:${step(at - FADE)} + ${ramp}]`;
      s.push(`    fade${k} = tensor::lerp(${piece(k - 1, c.end)}, ${piece(k, c.begin)}, ramp)`);
      sound.push(`fade${k}`);
    }
    // Before a cut the sound ends with the pictures: the model makes a little more of it.
    const b = goesOn ? `${step(cut(k).begin - FADE)} + ${ramp}` : '', e = !next ? '' : next.fresh ? `math::floor(s0.sample_rate * ${size(k)} / ${FPS})` : step(cut(k + 1).end - FADE);
    sound.push(b || e ? `s${k}.samples[:, ${b}:${e}]` : `s${k}.samples`);
  }
  const pictures = parts.map((p, k) => (p.fresh ? `f${k}` : `f${k}[:, :, :, ${KEEP}:]`));
  s.push(`    sound = {samples = tensor::concat([${sound.join(', ')}], axis = 1), sample_rate = s0.sample_rate}
    saved = video::save(${slash(out)}, {frames = tensor::concat([${pictures.join(', ')}], axis = 3), fps_num = ${FPS}, fps_den = 1}, audio = sound, trim_audio = true, audio_format = "pcm16")
    return {output_path = saved}
}`);
  return s.join('\n') + '\n';
}
module.exports = { script, planFor, looksFrom, castIn, sourcesFor, FPS, PICTURED };
