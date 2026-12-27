// 2.119: longer LTX-2.5 clips, made in parts. The engine runs a script of ours (its own language, "DGL") that makes a
// first part of 121 pictures and then shorter ones. Each of those starts from the last 17 pictures and the last sound of
// the part before, which stay as they are, so movement and sound carry on. Measured on an Arc B580: no join can be seen.
// Later parts have 81 pictures: they need more memory for each picture, and longer ones only fit with slower settings.
'use strict';
const FPS = 24, FIRST = 121, LATER = 81, KEEP = 17, KEPT = 3;   // KEPT: the 17 pictures as the model counts them
const NEW = LATER - KEEP, SOUND = 25;                           // SOUND: the model's sound steps in a second

const partsFor = seconds => Math.max(1, Math.round((seconds * FPS - FIRST) / NEW) + 1);
const picturesIn = parts => FIRST + (parts - 1) * NEW;

// Several lines are scenes, one after the other: each part gets the line for its place in the clip.
function sceneOf(prompt, parts) {
  const texts = prompt.split('\n').map(t => t.trim()).filter(Boolean), total = picturesIn(parts);
  const at = k => { const mid = k ? FIRST + (k - 0.5) * NEW : FIRST / 2; return Math.min(texts.length - 1, Math.floor(mid / total * texts.length)); };
  return { texts, of: Array.from({ length: parts }, (_, k) => at(k)) };
}

function script({ files, prompt, parts, width, height, sigmas, seed, out, device }) {
  const q = s => JSON.stringify(String(s)), at = q(device || ''), slash = p => q(p.replace(/\\/g, '/'));
  const soundOf = n => Math.ceil(n / FPS * SOUND), start = k => (k ? FIRST - KEEP + (k - 1) * NEW : 0);   // where part k begins, in pictures
  const from = k => Math.round(start(k) / FPS * SOUND) - Math.round(start(k - 1) / FPS * SOUND);          // the same in the sound of the part before
  const { texts, of } = sceneOf(prompt, parts), s = [];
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
  texts.forEach((t, i) => { if (of.includes(i)) s.push(`    scene${i} = encode_prompt(text, ${q(t)}, width = ${width}, height = ${height})`); });
  s.push(`    model = load_dit(${slash(files.model)}, family = "ltxav", backend = ${at}, params_backend = "cpu")
    vae = load_vae(${slash(files.vae)}, family = "ltxav", backend = ${at}, params_backend = "disk")
    rng = make_rng("cuda", seed = ${seed})
    sigmas = tensor::vector([${sigmas}])
    empty0 = tensor::zeros(latent_shape(vae, width = ${width}, height = ${height}, frames = ${FIRST}))
    empty = tensor::zeros(latent_shape(vae, width = ${width}, height = ${height}, frames = ${LATER}))
    vs = tensor::shape(empty)
    ch = vs[3]
    base0 = pack_av(empty0, tensor::zeros([16, ${soundOf(FIRST)}, 8, 1]))
    silent = tensor::zeros([16, ${soundOf(LATER)}, 8, 1])`);
  for (let k = 0; k < parts; k++) {
    const len = soundOf(k ? LATER : FIRST), before = soundOf(k > 1 ? LATER : FIRST);
    s.push(`    p${k} = predictor(model, scene${of[k]}, audio_length = ${len}, fps = ${FPS})`);
    if (k) {
      const kept = before - from(k);
      s.push(`    keep${k} = vae_to_dit_latents(vae, vae_encode(vae, image::to_f32(f${k - 1}[:, :, :, -${KEEP}:]), rng = rng, tiling = tiling()))
    base${k} = pack_av(tensor::replace_slice(empty, keep${k}, axis = 2, start = 0), tensor::replace_slice(silent, a${k - 1}[:, ${from(k)}:], axis = 1, start = 0))
    vmask${k} = tensor::concat([tensor::full([vs[0], vs[1], ${KEPT}, vs[3], 1], 0), tensor::full([vs[0], vs[1], vs[2] - ${KEPT}, vs[3], 1], 1)], axis = 2)
    amask${k} = tensor::concat([tensor::full([16, ${kept}, 8, 1], 0), tensor::full([16, ${len - kept}, 8, 1], 1)], axis = 1)
    mask${k} = pack_av(vmask${k}, amask${k})`);
    }
    s.push(`    start${k} = add_noise(p${k}, base${k}, tensor::randn_like(base${k}, rng = rng), sigma = sigmas[0])
    x${k} = sample(start${k}, sigmas, predict = p${k}, method = "euler", rng = rng${k ? `, base = base${k}, denoise_mask = mask${k}, mask_input = true` : ''})
    a${k} = unpack_audio(x${k}, channels = ch, audio_shape = [16, ${len}, 8, 1])
    f${k} = vae_decode(vae, dit_to_vae_latents(vae, x${k}[:, :, :, :ch]), tiling = tiling(temporal_tiling = true))`);
  }
  // The sound of each part is decoded by itself (a long one crashes the graphics card's decoder and takes 13 s a second on
  // the processor) and cut in the middle of what two parts share, where both have nearly the same sound.
  s.push(`    audio_vae = load_audio_vae(${slash(files.audio)}, family = "ltxav", backend = ${at}, params_backend = "cpu")`);
  const cut = k => { const before = soundOf(k > 1 ? LATER : FIRST), half = Math.floor((before - from(k)) / 2); return { end: from(k) + half, begin: half }; };
  for (let k = 0; k < parts; k++) s.push(`    s${k} = audio_vae_decode(audio_vae, a${k})`);
  // 16-bit sound: the window that turns the AVI into an MP4 reads only that.
  const step = n => `math::floor(s0.sample_rate * ${n} / ${SOUND})`;
  // The two decodings are close but not the same, so one fades into the other over 4 sound steps (0.16 s): a plain cut clicks.
  const FADE = 2, ramp = step(2 * FADE), sound = [];
  if (parts > 1) s.push(`    ramp = tensor::reshape(tensor::affine(tensor::cast(tensor::arange(0, ${ramp}), dtype = "f32"), scale = 1 / ${ramp}), [1, ${ramp}])`);
  for (let k = 0; k < parts; k++) {
    if (k) {
      const c = cut(k), piece = (n, at) => `s${n}.samples[:, ${step(at - FADE)}:${step(at - FADE)} + ${ramp}]`;
      s.push(`    fade${k} = tensor::lerp(${piece(k - 1, c.end)}, ${piece(k, c.begin)}, ramp)`);
      sound.push(`fade${k}`);
    }
    const b = k ? `${step(cut(k).begin - FADE)} + ${ramp}` : '', e = k < parts - 1 ? step(cut(k + 1).end - FADE) : '';
    sound.push(b || e ? `s${k}.samples[:, ${b}:${e}]` : `s${k}.samples`);
  }
  const pictures = Array.from({ length: parts }, (_, k) => (k ? `f${k}[:, :, :, ${KEEP}:]` : 'f0'));
  s.push(`    sound = {samples = tensor::concat([${sound.join(', ')}], axis = 1), sample_rate = s0.sample_rate}
    saved = video::save(${slash(out)}, {frames = tensor::concat([${pictures.join(', ')}], axis = 3), fps_num = ${FPS}, fps_den = 1}, audio = sound, trim_audio = true, audio_format = "pcm16")
    return {output_path = saved}
}`);
  return s.join('\n') + '\n';
}
module.exports = { script, partsFor, picturesIn, sceneOf, FPS };
