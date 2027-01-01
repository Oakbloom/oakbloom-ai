// Oakbloom Core - making and editing pictures (2.34). Runs stable-diffusion.cpp (MIT; the same ggml base as llama.cpp)
// as a separate program for each picture: it loads, draws, saves and ends, so it only uses the graphics card while it
// draws, and a crash never takes the Core or the chat engine down. Nothing is downloaded until the user turns pictures on.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const download = require('./download');
const longclip = require('./longclip');
const cliplevel = require('./cliplevel');

// One tested build, checked against its SHA-256. Newer builds change options often, so a new one is tested first.
// The program is NOT signed: Smart App Control blocks it when that is on (see blockedText).
// Linux (2.75): the same build's official Linux Vulkan zip (made on Ubuntu 24.04; its libraries sit next to sd-cli).
const ENGINES = {
  win32: { tag: 'master-1288-addada6', exe: 'sd-cli.exe', bytes: 32826391,
    url: 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1288-addada6/sd-master-addada6-bin-win-vulkan-x64.zip',
    sha256: '0dcd9653125f842912ee925caa1b2f483f1494934fcc5aff9709dcedc55032a0' },
  linux: { tag: 'master-1288-addada6', exe: 'sd-cli', bytes: 48734206,
    url: 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1288-addada6/sd-master-addada6-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip',
    sha256: 'c2eec01e4a797e1c1d07d6cf14f020d012c68f7ecfa1211835f2eb4050bae503' },
};
const ENGINE = ENGINES[process.platform] || ENGINES.win32;
// The build Oakbloom used before 2.115. A computer that has it keeps making pictures with it, without a new download;
// the next model added in Setup brings the new build and this one is removed. Videos need the new one.
const OLDER = 'master-1243-999f489';

// Model files, pinned to a revision and a SHA-256. The text reader is shared by both models.
const hf = (repo, rev, file) => `https://huggingface.co/${repo}/resolve/${rev}/${file}`;
const LTX_REV = 'ac3c540c6025903784336e99b2dc179385c4c3b7', WAN_REV = '5df3a4a3ed0628002308022198249dbbbd045d09';
const FILES = {
  text: { name: 'Qwen3-4B-Q4_K_M.gguf', bytes: 2497281312, sha256: 'f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a',
    url: hf('unsloth/Qwen3-4B-GGUF', '22c9fc8a8c7700b76a1789366280a6a5a1ad1120', 'Qwen3-4B-Q4_K_M.gguf') },
  zimage: { name: 'z_image_turbo-Q5_0.gguf', bytes: 4542547904, sha256: '12b4a5c064cf8a0fa45d665c5b399d43effbcbeb37748d028d0d0d0fc34c2255',
    url: hf('leejet/Z-Image-Turbo-GGUF', 'c61c0e422dc8b541b7548cf33a4ef8302b0f8085', 'z_image_turbo-Q5_0.gguf') },
  zvae: { name: 'ae.safetensors', bytes: 335304388, sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38',
    url: hf('Comfy-Org/Z-Image-Turbo', '6fc90a3b1b653e935a0d175e260736de25b84df5', 'split_files/vae/ae.safetensors') },
  klein: { name: 'flux-2-klein-4b-Q8_0.gguf', bytes: 4300629440, sha256: '0bba6951258ec8f92d51114a8fa13e66828297bfff58a738f52729b3ef66fa28',
    url: hf('leejet/FLUX.2-klein-4B-GGUF', '3b1f5a9dc3abb32238b053aeb3d823c30afdacbd', 'flux-2-klein-4b-Q8_0.gguf') },
  // The maker's own small decoder: true colours in 20 s on an Arc B580, where the full one took 41 s.
  kvae: { name: 'flux2-small-decoder.safetensors', bytes: 249519092, sha256: 'ea4273f02d1fafbf8e1d1c2cf6018ed8748652eb0bf34f2dd91171f16f15ab62',
    url: hf('black-forest-labs/FLUX.2-small-decoder', 'a3efc24f613ef42d9428af62fdbd6f5fd8856c4a', 'full_encoder_small_decoder.safetensors') },
  // 2.115: video. LTX-2.5 only understands its own text reader (a Gemma 4 12B made for it), not the chat model.
  ltx: { name: 'ltx-2.5-22b-distilled-UD-Q4_K_XL.gguf', bytes: 14000234880, sha256: '55442750eb0013d94fffaa4dadb577c5f4dc07107ec04389d41444f6e517d980',
    url: hf('unsloth/LTX-2.5-GGUF', LTX_REV, 'distilled/ltx-2.5-22b-distilled-UD-Q4_K_XL.gguf') },
  ltxvae: { name: 'ltx-2.5-video-vae-conv-bf16.safetensors', bytes: 1452269922, sha256: '685b06ee3d9b2039647698fc4ea33175112462fc374e2777312c907897dfce8d',
    url: hf('unsloth/LTX-2.5-GGUF', LTX_REV, 'vae/ltx-2.5-video-vae-conv-bf16.safetensors') },
  ltxaudio: { name: 'ltx-2.5-audio-vae-bf16.safetensors', bytes: 364866540, sha256: 'c52733d37f6a7fb7949c3dc0fb468c6cb2169e4d836983a73babb9f0d54837a5',
    url: hf('unsloth/LTX-2.5-GGUF', LTX_REV, 'vae/ltx-2.5-audio-vae-bf16.safetensors') },
  ltxup: { name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors', bytes: 995778752, sha256: 'eb5a71fe4068ee87ccdb1c3aa635e547ca76bd2d30ae20ae889f2c325c0677e8',
    url: hf('unsloth/LTX-2.5-GGUF', LTX_REV, 'latent_upscale_models/ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors') },
  ltxtext: { name: 'gemma4-12b-with-proj-ltx-2.5-int8_lean_convrot.safetensors', bytes: 15373015746, sha256: '03e26176210a69610255b0ffb42f0c2e13af8512d92e67d100b34e142e3fdca3',
    url: hf('DmitryDB/LTX-2.5-ComfyUI-Quants', 'a7136f485a7a469cbcc4fbacc067cf880766d754', 'text_encoders/gemma4-12b-with-proj-ltx-2.5-int8_lean_convrot.safetensors') },
  wanhigh: { name: 'Wan2.2-T2V-A14B-HighNoise-Q4_K_M.gguf', bytes: 9650090496, sha256: 'e0c490c6e316fd91ff52034e4ca66b825717e33ff11624585c0ccfcb5d410c59',
    url: hf('QuantStack/Wan2.2-T2V-A14B-GGUF', '73eafba53a1a8f29254e4c77f92e74ea27d7cd6f', 'HighNoise/Wan2.2-T2V-A14B-HighNoise-Q4_K_M.gguf') },
  wanlow: { name: 'Wan2.2-T2V-A14B-LowNoise-Q4_K_M.gguf', bytes: 9650090496, sha256: '091a5bae02e14aa016bc9b10a7892efda4c629346b81c5dcebbe30ea2ac8923a',
    url: hf('QuantStack/Wan2.2-T2V-A14B-GGUF', '73eafba53a1a8f29254e4c77f92e74ea27d7cd6f', 'LowNoise/Wan2.2-T2V-A14B-LowNoise-Q4_K_M.gguf') },
  wanvae: { name: 'wan_2.1_vae.safetensors', bytes: 253815318, sha256: '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b',
    url: hf('Comfy-Org/Wan-2.2', WAN_REV, 'split_files/vae/wan_2.1_vae.safetensors') },
  wantext: { name: 'umt5-xxl-encoder-Q4_K_M.gguf', bytes: 3655145312, sha256: '17cf97a5bbbc60a646d6105b832b6f657ce904a8a1ad970e4b59df0c67584a40',
    url: hf('city96/umt5-xxl-encoder-gguf', 'b535255bee98c2b0a59ea7c0ae2dcd0c6657b3b7', 'umt5-xxl-encoder-Q4_K_M.gguf') },
  wanfasthigh: { name: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors', bytes: 1226977424, sha256: '698321cb86bd30c4af06c9b84e656a1048c8cb54e06d50694536fb5de37fde41',
    url: hf('Comfy-Org/Wan-2.2', WAN_REV, 'split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors') },
  wanfastlow: { name: 'wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors', bytes: 1226977424, sha256: 'ec95216e614b3c132c11bfb387b11feedf62163150ccc9068bca8a189771e75a',
    url: hf('Comfy-Org/Wan-2.2', WAN_REV, 'split_files/loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors') },
};
// tile: decode the finished picture in small tiles. Quick on every card, but it makes klein's colours too strong
// (saturation 0.34 -> 0.46 on the same picture), so klein decodes in one piece when the memory allows it.
// usesMiB: graphics memory while drawing (measured). When the chat model does not fit next to that, it is taken off the
// card first: Windows can squeeze both in, but then pages the chat model out (Qwen4 wrote 4 tok/s, not 28, for over a minute).
// wantMiB: below this budget (what the engine says the card can give) klein decodes in tiles.
const MODELS = {
  zimage: { id: 'zimage', name: 'Z-Image Turbo', maker: 'Alibaba', license: 'Apache 2.0', files: ['zimage', 'zvae', 'text'], steps: 8, tile: true, usesMiB: 5400, wantMiB: 3000,
    typical: 50, does: 'Makes new pictures. Good at realistic photos and at text on signs.' },
  klein: { id: 'klein', name: 'FLUX.2 klein 4B', maker: 'Black Forest Labs', license: 'Apache 2.0', files: ['klein', 'kvae', 'text'], steps: 4, tile: false, usesMiB: 8400, wantMiB: 8000, edits: true,
    typical: 90, does: 'Changes pictures you already have, for example a new season or background.' },
  // needs: measured on an Arc B580 (12 GB) with 64 GB: about 11 GB of the card and 39 GB of memory while it works.
  ltx: { id: 'ltx', name: 'LTX-2.5', maker: 'Lightricks', license: 'LTX-2 Community', files: ['ltx', 'ltxvae', 'ltxaudio', 'ltxup', 'ltxtext'], usesMiB: 11000, needs: { vram: 11e9, ram: 60e9, say: '64 GB' },
    video: { fps: 24, frames: 121, sound: true, minutes: 4, sharpMinutes: 9, long: [15, 30], stages: [8], sharpStages: [8, 3], sizes: { landscape: { normal: [768, 512], sharp: [1280, 704] }, portrait: { normal: [512, 768], sharp: [704, 1280] } } },
    typical: 240, does: 'Makes video clips with sound: 5 seconds, or 15 or 30 when you ask for it, with a cut to each scene. With FLUX.2 klein downloaded too, people look the same from scene to scene. Good at places, people, animals and things that move; not at text in the picture.',
    terms: 'Free for private use, and for companies with less than $10 million in yearly revenue. Say that a clip is made with AI when you share it.' },
  // Two models that work one after the other: the first lays out the movement, the second draws the detail. The two small
  // 4-step files make it do in 4 steps what takes 40 without them. About 11 GB of the card and 21 GB of memory.
  wan: { id: 'wan', name: 'Wan 2.2 14B', maker: 'Alibaba', license: 'Apache 2.0', files: ['wanhigh', 'wanlow', 'wanvae', 'wantext', 'wanfasthigh', 'wanfastlow'], usesMiB: 11000, needs: { vram: 11e9, ram: 30e9, say: '32 GB' },
    video: { fps: 16, frames: 81, sound: false, minutes: 9, sharpMinutes: 26, stages: [2, 2], sharpStages: [2, 2], sizes: { landscape: { normal: [512, 384], sharp: [832, 480] }, portrait: { normal: [384, 512], sharp: [480, 832] } } },
    typical: 540, does: 'Makes video clips of 5 seconds, without sound. Sharp pictures. A larger clip takes about three times as long.' },
};
// video: a clip is 5 seconds; long (2.119) = the longer lengths it can make in parts, about a minute of work for each second. "sharp" is the larger size; LTX draws it at half the size first and then at the full size.
// stages: the steps of each round of drawing. LTX: the engine's own choice of attention is the faster one for the normal
// size (3 min 25 s, not 4 min 22 s); the sharp size only fits the card with flash attention.
const SIGMAS = '1.0,0.99375,0.9875,0.98125,0.975,0.909375,0.725,0.421875,0.0', SHARP_SIGMAS = '0.909375,0.725,0.421875,0.0';
// GB of the card the engine may use for a normal LTX clip. With no limit it fills the card, and when other programs hold
// some of it, each step takes 2-3 times as long (32-38 s instead of 15 on a 12 GB Arc B580).
const CARD_SHARE = ['--max-vram', '7.3'];
const SHAPES = { square: [1024, 1024], landscape: [1216, 832], portrait: [832, 1216] };

const blockedText = process.platform === 'linux'
  ? 'The picture engine did not start on this computer. Check that the graphics driver has Vulkan (Fedora: the mesa-vulkan-drivers package); the rest of Oakbloom works as before.'
  : `Windows blocked the picture engine because it is not signed. This is most often Smart App Control. ${require('./appcontrol').HOW} The rest of Oakbloom works as before.`;

// ---------- small helpers ----------
// Width and height of a PNG, JPEG or WebP file, or null.
function pictureSize(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16);
    if (k === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >>> 14) & 0x3fff)]; }
  }
  return null;
}
// The size to draw an edit in: the picture's own shape, about one megapixel, in steps of 16 (what the models need).
function editSize([w, h], area = 1024 * 1024) {
  const r = Math.min(3, Math.max(1 / 3, w / h));
  const q = x => Math.max(256, Math.round(x / 16) * 16);
  return [q(Math.sqrt(area * r)), q(Math.sqrt(area / r))];
}
// The graphics cards in the engine's start-up text: "ggml_vulkan: 0 = NVIDIA ... (NVIDIA) | uma: 0 | ...".
function parseDevices(text) {
  return [...String(text).matchAll(/ggml_vulkan:\s*(\d+)\s*=\s*(.+?)\s*\|\s*uma:\s*(\d)/g)].map(m => ({ id: `Vulkan${m[1]}`, name: m[2].replace(/\s*\([^()]*\)\s*$/, ''), shared: m[3] === '1' }));
}
// A laptop often has two: the one with its own memory is the fast one.
const bestDevice = list => list.find(d => !d.shared) || list[0] || null;

// The model's picture tools (module level so that the budget test can measure them).
const DEF_MAKE = { type: 'function', function: {
  name: 'make_picture',
  description: 'Draw a new picture (photo, illustration, painting, logo, poster) with the picture model on this computer. The picture is shown to the user in the chat. Takes from half a minute to a few minutes.',
  parameters: { type: 'object', properties: {
    prompt: { type: 'string', description: 'What the picture shows, ALWAYS IN ENGLISH (translate the user\'s words): subject, setting, light, style, in 1-4 sentences. Put text that must appear in the picture in double quotes, exactly as it should be written.' },
    shape: { type: 'string', enum: ['square', 'landscape', 'portrait'], description: 'Default square.' },
  }, required: ['prompt'] } } };
const DEF_EDIT = { type: 'function', function: {
  name: 'edit_picture',
  description: 'Change a picture that is already in this chat (one the user attached, or one you made) and show the new version to the user. The original stays.',
  parameters: { type: 'object', properties: {
    instruction: { type: 'string', description: 'What to change, ALWAYS IN ENGLISH, and what to keep the same. For example: "Change the season to winter with snow on the roof, keep the house and the boat the same."' },
    picture: { type: 'integer', description: 'Which picture: 1 = the newest in the chat (default), 2 = the one before it, and so on.' },
  }, required: ['instruction'] } } };
// One tool, worded for the video model in use.
const videoDef = ({ video: v }) => ({ type: 'function', function: {
  name: 'make_video',
  description: `Make a ${v.long ? '' : '5-second '}video clip with${v.sound ? '' : 'out'} sound and show it in the chat. Only when asked for a video. Takes about ${v.minutes} minutes${v.long ? ' for 5 seconds' : ''}.`,
  parameters: { type: 'object', properties: {
    prompt: { type: 'string', description: `What is seen${v.sound ? ' and heard' : ''}, ALWAYS IN ENGLISH, in 3-6 sentences in the order it happens: subject, place, light, movement, camera${v.sound ? ', sounds. Spoken words in double quotes' : ''}.` },
    shape: { type: 'string', enum: ['landscape', 'portrait'], description: 'Default landscape.' },
    sharp: { type: 'boolean', description: `Sharper, about ${v.sharpMinutes} minutes. Only if asked.${v.long ? ' 5 seconds only.' : ''}` },
    ...(v.long ? { seconds: { type: 'integer', enum: [5, ...v.long], description: 'Default 5. More only if asked.' },
      scenes: { type: 'array', items: { type: 'string' }, description: 'For 15 or 30 seconds: 3 or 6 texts in English, one per 5 seconds, with cuts. Leave out for one unbroken shot. Each: one thing that happens, who (by name), where, light, sounds.' },
      who: { type: 'string', description: 'With scenes: looks and clothes of all who return: "the fox: small, red; Mira: ..."' } } : {}),
  }, required: ['prompt'] } } });

// 2.130: the video tool (about 315 tokens) is only offered in a chat about video, as the speech tool is in one about sound.
// said: what the user wrote in the chat; offered: what the model wrote (only an offer to make a video counts, so that a plain
// "yes please" works); used: the chat has made a video before. Films and movies are often only talked about: those need a
// word for making one.
const ABOUT_VIDEO = /(?<!\p{L})(v[ií]d[eé]o\p{L}*|clips?|klipp(?:et|en)?|\p{L}*(?:video|film)(?:klipp|snutt)\p{L}*|anim(?:at|er|ier|ación|ação)\p{L}*|footage|time-?lapse|slow[- ]?motion|mp4|gifs?|reels?|trailers?|rörliga? bild\p{L}*|filma(?:r|s|de)?)(?!\p{L})|(?<!\p{L})(make|making|create|generate|produce|shoot|record|render|turn|gör|göra|skapa|generera|producera|förvandla|mach\p{L}*|erstell\p{L}*|haz|crea\p{L}*|fais|faire)(?!\p{L})[^\n]{0,80}(?<!\p{L})(\p{L}*film\p{L}*|movies?|películas?)(?!\p{L})|(?<!\p{L})(make|bring|let|få|låt)(?!\p{L})[^\n]{0,60}(?<!\p{L})(move|moving|alive|to life|röra (?:på )?sig|rör sig|levande)(?!\p{L})/iu;
// "Make a cartoon, 30 seconds": no word for a video, but a length.
const CARTOON = /(?<!\p{L})(?:cartoons?|anime|tecknad\p{L}*)(?!\p{L})[^\n]{0,80}(?<!\p{L})\d+\s*-?\s*(?:s|sec|sek|min)\p{L}*|\d+\s*-?\s*(?:s|sec|sek|min)\p{L}*[^\n]{0,80}(?<!\p{L})(?:cartoons?|anime|tecknad\p{L}*)(?!\p{L})/iu;
const OFFERS_VIDEO = /(?<!\p{L})(I can|I could|shall I|should I|want me to|would you like|jag kan|ska jag|vill du)(?!\p{L})[^\n]{0,100}(?<!\p{L})(video|clip|film|animat|animer|klipp)/iu;
// 2.178: only asked in a "This computer" chat, where the picture tools are not needed for most jobs.
const ABOUT_PICTURE = /(?<!\p{L})(pictures?|photos?|images?|paintings?|illustrations?|drawings?|logos?|posters?|artwork|wallpapers?|bild(?:er|en|erna)?|foton?|fotot|målning\p{L}*|teckning\p{L}*|illustration\p{L}*|affisch\p{L}*|logotyp\p{L}*|tapet\p{L}*|bakgrundsbild\p{L}*|bilder|gemälde|zeichnung\p{L}*|imagen(?:es)?|dibujo\p{L}*|dessin\p{L}*|rita|måla|draw|paint|zeichne\p{L}*)(?!\p{L})/iu;
// The drawn style a video should have, in the model's English, or ''. Words that are also things in a story (a clay pot, a
// painting) only count as a style with "style", "film" or the like after them.
const DRAWN = /(?<![\w-])(?:(?:[23]d|hand[- ]drawn)[- ])?(?:cartoon|anime|animated|animation|claymation|stop[- ]motion|pixel[- ]art|comic[- ]book|cel[- ]shaded)\b|\b(?:3d[- ]render\w*|hand[- ]drawn|drawn|painted|painting|watercolou?r|clay|sketch|illustrat\w+|lego|puppet)(?=[- ](?:\w+ )?(?:style|look|film|movie|video)\b)/i;
const drawnStyle = text => (DRAWN.exec(text) || [''])[0].toLowerCase().replace('-', ' ');
const wantsPicture = said => ABOUT_PICTURE.test(said || '');
const wantsVideo = ({ said = '', offered = '', used = false }) => used || ABOUT_VIDEO.test(said) || CARTOON.test(said) || OFFERS_VIDEO.test(offered);

function makePictures({ root, log = () => {}, freeChatModel = async () => false, run = null, files = FILES, engine = ENGINE, platform = process.platform, models = () => path.join(root, 'pictures', 'models') }) {
  const dir = path.join(root, 'pictures');
  const dirOf = tag => path.join(dir, 'engine', tag), newDir = dirOf(engine.tag), tmp = path.join(dir, 'tmp');
  const stateFile = path.join(dir, 'state.json');
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = patch => { const s = { ...readState(), ...patch }; fs.mkdirSync(dir, { recursive: true }); require('./safefile').write(stateFile, JSON.stringify(s, null, 1)); return s; };
  const program = tag => path.join(dirOf(tag), engine.exe), hasBuild = tag => fs.existsSync(program(tag));
  const tagNow = () => (!hasBuild(engine.tag) && hasBuild(OLDER) ? OLDER : engine.tag);
  const fileOf = k => path.join(models(), files[k].name);
  // A file gets its real name only after its SHA-256 was right, so its size is enough to know it is whole.
  const haveFile = k => { try { return fs.statSync(fileOf(k)).size === files[k].bytes; } catch { return false; } };
  const haveNew = () => !!run || hasBuild(engine.tag);
  const haveEngine = () => haveNew() || hasBuild(OLDER);
  const installed = id => (MODELS[id].video ? haveNew() : haveEngine()) && MODELS[id].files.every(haveFile);
  const supported = () => !!run || ((platform === 'win32' || platform === 'linux') && os.arch() === 'x64');
  const procs = new Set();                              // the programs running now
  let busy = false;                                     // a picture or settings test is running

  // ---------- downloading ----------
  const fetchFile = (f, to, signal, onBytes) => download.fetchFile(f, to, signal, onBytes, t => log(`[pictures] ${t}`));   // 2.120: shared with lib/speech.js
  const missingBytes = id => (haveNew() ? 0 : engine.bytes) + MODELS[id].files.filter(k => !haveFile(k)).reduce((n, k) => {
    let part = 0; try { part = fs.statSync(fileOf(k) + '.part').size; } catch {}
    return n + Math.max(0, files[k].bytes - part);
  }, 0);

  async function install(id, send, signal) {
    const m = MODELS[id];
    if (!m) throw new Error('There is no such picture model.');
    if (!supported()) throw new Error('Making pictures needs Windows or Linux on an ordinary (x64) computer for now.');
    const need = missingBytes(id);
    try {
      fs.mkdirSync(models(), { recursive: true });
      const st = fs.statfsSync(models());
      const free = st.bavail * st.bsize;
      if (free < need + 2e9) throw Object.assign(new Error(`Not enough disk space: ${(need / 1e9).toFixed(1)} GB is needed, and ${(free / 1e9).toFixed(1)} GB is free.`), { space: true });
    } catch (e) { if (e.space) throw e; }
    if (!haveNew()) {
      send({ type: 'status', text: 'Downloading the picture engine…' });
      const zip = path.join(dir, 'engine.zip');
      await fetchFile(engine, zip, signal, done => send({ type: 'progress', done, total: engine.bytes, text: 'Downloading the picture engine…' }));
      const fresh = newDir + '.new';
      fs.rmSync(fresh, { recursive: true, force: true }); fs.mkdirSync(fresh, { recursive: true });
      // Windows' own signed tar.exe reads zip files. Linux: Python's zipfile (Fedora always has python3; it keeps every
      // file inside the folder), then the program is made runnable, since zipfile drops that bit.
      const [cmd, argv] = platform === 'win32'
        ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', fresh]]
        : ['python3', ['-I', '-m', 'zipfile', '-e', zip, fresh]];
      await new Promise((ok, no) => execFile(cmd, argv, { windowsHide: true, timeout: 120000 }, e => (e ? no(new Error(`Could not unpack the picture engine: ${e.message}`)) : ok())));
      if (platform !== 'win32') fs.chmodSync(path.join(fresh, engine.exe), 0o755);
      fs.rmSync(newDir, { recursive: true, force: true });
      fs.renameSync(fresh, newDir);
      fs.rmSync(zip, { force: true });
    }
    // Try the program before the large downloads: if Windows blocks it, nothing more is fetched.
    const devices = await findDevices({ send, signal });
    log(`[pictures] engine ${engine.tag} runs; graphics cards: ${devices.map(d => d.name).join(', ') || 'none'}`);
    if (!run) try { fs.rmSync(dirOf(OLDER), { recursive: true, force: true }); } catch {}   // in use: removed next time
    const keys = m.files.filter(k => !haveFile(k));
    const total = keys.reduce((n, k) => n + files[k].bytes, 0);
    let before = 0, last = 0;
    for (const k of keys) {
      const text = `Downloading ${m.name}…`;
      await fetchFile(files[k], fileOf(k), signal, done => { if (Date.now() - last > 400) { last = Date.now(); send({ type: 'progress', done: before + done, total, text }); } });
      before += files[k].bytes;
    }
    return devices;
  }

  // Removes a model's files; those another installed model uses stay. With no model left, the engine goes too.
  function remove(id) {
    if (!MODELS[id]) throw new Error('There is no such picture model.');
    if (busy) throw new Error('A picture is being made. Wait for it, or stop it first.');
    const others = Object.keys(MODELS).filter(o => o !== id && installed(o));
    const keep = new Set(others.flatMap(o => MODELS[o].files));
    for (const k of MODELS[id].files) if (!keep.has(k)) { fs.rmSync(fileOf(k), { force: true }); fs.rmSync(fileOf(k) + '.part', { force: true }); }
    if (!others.length) { try { fs.rmdirSync(models()); } catch { /* not empty */ } fs.rmSync(dir, { recursive: true, force: true }); }
    log(`[pictures] removed ${id}${others.length ? '' : ' and the engine'}`);
  }

  // ---------- running the program ----------
  // Resolves { code, out, ms }; onLine gets every line (a progress bar is written as \r, the bar, ESC[K: both
  // count as a line end, or every step would show only when the next one comes).
  function exec(args, { signal, onLine = () => {}, timeout = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const cmd = run ? run[0] : program(tagNow()), argv = run ? [...run.slice(1), ...args] : args;
      let child;
      try { child = spawn(cmd, argv, { cwd: run ? undefined : dirOf(tagNow()), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { return reject(Object.assign(new Error(blockedText), { blocked: true, cause: e })); }
      procs.add(child);
      let out = '', buf = '', timer = null, timedOut = false;
      const kill = () => { try { child.kill(); } catch {} };
      if (signal) { if (signal.aborted) kill(); signal.addEventListener('abort', kill, { once: true }); }
      if (timeout) timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
      const take = c => {
        const s = c.toString('utf8'); if (out.length < 400000) out += s; buf += s;
        const parts = buf.split(/(?:[\r\n]|\x1b\[K)+/); buf = parts.pop();
        for (const l of parts) if (l.trim()) onLine(l, kill);
      };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const end = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', kill); procs.delete(child); };
      child.on('error', e => { end(); reject(Object.assign(new Error(e.code === 'ENOENT' ? 'The picture engine is missing. Download it again under "Setup" → Pictures, video & music.' : blockedText), { blocked: e.code !== 'ENOENT' })); });
      child.on('close', code => { end(); if (buf.trim()) onLine(buf, () => {}); resolve({ code, out, timedOut, ms: Date.now() - t0 }); });
    });
  }
  async function findDevices(setup = null) {               // setup: { send, signal } while it is set up; only then a missing library is added (2.185)
    const go = () => exec(['--list-devices'], { timeout: 60000 }), r = await (setup ? require('./syslibs').tried(go, { what: 'The picture engine', log, ...setup }) : go());
    // Windows ends a blocked program with a 0xC0E9.... code and no output of its own.
    if (r.code !== 0) throw Object.assign(new Error(r.timedOut ? 'The picture engine did not start.' : !r.out.trim() || (r.code >>> 16) === 0xc0e9 ? blockedText : `The picture engine does not run here (code ${r.code}).`), { blocked: true });
    return parseDevices(r.out);
  }

  function argsFor(id, { prompt, width, height, ref, out, seed, steps, tile }, set) {
    const m = MODELS[id], a = ['--diffusion-model', fileOf(id), '--vae', fileOf(m.files[1]), '--llm', fileOf('text'),
      '--cfg-scale', '1.0', '--steps', String(steps || m.steps), '-W', String(width), '-H', String(height), '-s', String(seed), '-o', out, '-v'];
    if (set.device) a.push('--backend', set.device);
    if (set.attn) a.push('--attn-type', set.attn);
    if (m.tile || tile) a.push('--vae-tiling');
    for (const f of [].concat(ref || [])) a.push('-r', f);
    a.push('-p', prompt);
    return a;
  }

  // ---------- the settings test ----------
  // The engine picks some settings itself from a tiny speed test, and that can go badly wrong: on an Arc B580 it turned
  // flash attention off, the full-size step then did not fit the card's limits and ran on the processor (193 s, not 18 s).
  // So Oakbloom times one full-size step with each setting, once per computer, and keeps the faster one.
  async function tune(send = () => {}, signal) {
    if (busy) throw new Error('A picture is being made. Wait for it to finish.');
    busy = true;
    try { return await tuneNow(send, signal); } finally { busy = false; }
  }
  async function tuneNow(send, signal) {
    const id = Object.keys(MODELS).find(k => !MODELS[k].video && installed(k));
    if (!id) throw new Error('Download a picture model first.');
    const devices = await findDevices();
    const dev = bestDevice(devices);
    const device = dev ? (devices.length > 1 ? dev.id : '') : 'cpu';
    fs.mkdirSync(tmp, { recursive: true });
    const out = path.join(tmp, 'test.png');
    let best = null, flash = null;
    const size = dev ? 1024 : 512;
    send({ type: 'status', text: 'Making room for the picture engine…' });
    if (dev) await freeChatModel().catch(() => false);          // nothing else on the card, so the times can be compared
    for (const attn of ['flash', 'auto']) {
      send({ type: 'status', text: best ? 'Trying the other setting…' : `Trying the picture engine on ${dev ? dev.name : 'the processor'}…` });
      let secs = null;
      const r = await exec(argsFor(id, { prompt: 'a red apple on a table', width: size, height: size, out, seed: 1, steps: 1 }, { device, attn }),
        { signal, timeout: best ? Math.max(20000, best.ms * 1.5) : 10 * 60000, onLine: l => { const m = /sample completed in ([\d.]+) s/.exec(l); if (m) secs = +m[1]; } });
      if (signal && signal.aborted) throw new Error('stopped');
      log(`[pictures] settings test ${device || (dev && dev.id)} ${attn}: ${r.code === 0 ? `${secs} s per step` : r.timedOut ? 'slower, stopped' : `failed (code ${r.code})`}`);
      if (attn === 'flash' && r.code === 0) flash = secs;
      if (r.code === 0 && secs !== null && (!best || secs < best.secs)) best = { attn, secs, ms: r.ms };
      if (!dev) break;                                          // on the processor the settings make no real difference
    }
    fs.rmSync(out, { force: true });
    let tuned;
    if (best) tuned = { device, attn: best.attn, secondsPerStep: best.secs, small: !dev, noFlash: !!dev && (flash === null || flash > best.secs * 3) };
    else if (dev) tuned = { device: 'cpu', attn: 'flash', small: true, note: 'The graphics card could not draw the test picture, so pictures are made on the processor (slow, and smaller).' };
    else throw new Error('The picture engine could not draw the test picture on this computer.');
    Object.assign(tuned, { engine: tagNow(), name: tuned.device === 'cpu' ? '' : dev.name, cards: cardNames(devices), at: new Date().toISOString() });
    // Other settings, other times for pictures; videos have their own settings and keep theirs.
    const videoTimes = Object.entries(readState().seconds || {}).filter(([k]) => (MODELS[k.replace(/-(sharp|\d+)$/, '')] || {}).video);
    writeState({ tuned, seconds: Object.fromEntries(videoTimes) });
    return tuned;
  }
  const cardNames = list => list.map(d => d.name).join(' | ');
  async function settings(send, signal) {
    const t = readState().tuned;
    // Other graphics cards than when it was tested: test again.
    if (t && t.engine === tagNow() && t.cards === cardNames(await findDevices())) return t;
    return tuneNow(send, signal);
  }

  // ---------- drawing ----------
  async function draw(id, job, signal, onProgress = () => {}) {
    if (!installed(id)) throw new Error(`${MODELS[id].name} is not downloaded.`);
    if (busy) throw new Error('Another picture or video is being made. Wait for it to finish.');
    busy = true;
    try { return await drawNow(id, job, signal, onProgress); } finally { busy = false; }
  }
  async function drawNow(id, { prompt, width, height, ref, still }, signal, onProgress) {
    const m = MODELS[id];
    let set = await settings(() => onProgress({ text: 'Finding the best settings for this computer (only the first time)' }), signal);
    // 2.135: a change draws with the old picture beside the new one, about twice the work the settings test timed. Without
    // flash attention that did not fit on an Arc B580: 335 s instead of 92 s, though the test had found "auto" a little faster.
    const plain = set;
    if (ref && set.device !== 'cpu' && !set.noFlash) set = { ...set, attn: 'flash' };
    if (set.small) { width = Math.round(width / 32) * 16; height = Math.round(height / 32) * 16; }
    fs.mkdirSync(tmp, { recursive: true });
    const out = path.join(tmp, `${crypto.randomUUID()}.png`);
    const seed = crypto.randomInt(1, 2 ** 31 - 1);
    const key = id + (ref ? '-edit' : '');
    const usual = (readState().seconds || {})[key];
    const about = usual ? ` (usually about ${usual < 90 ? `${Math.round(usual)} s` : `${Math.round(usual / 60)} min`})` : '';
    const t0 = Date.now();
    if (await freeChatModel(m.usesMiB).catch(() => false)) log('[pictures] the chat model made room on the graphics card');
    let freed = false, retried = false, tile = false;
    try {
      for (;;) {
        onProgress({ text: `Getting the picture model ready${about}` });
        let low = false, gone = false;
        const r = await exec(argsFor(id, { prompt, width, height, ref, out, seed, tile }, set), { signal, onLine: (l, kill) => {
          // "Vulkan0: available weight/compute budget 10804.91 MiB": what the card can give (not always minus other programs).
          const b = /Vulkan\d+: available weight\/compute budget ([\d.]+) MiB/.exec(l);
          if (b && +b[1] < m.wantMiB && (!freed || (!m.tile && !tile))) { low = true; kill(); }
          if (/device ?lost/i.test(l)) gone = true;
          const s = /\|\s*(\d+)\/(\d+) - .*(?:s\/it|it\/s)/.exec(l);
          if (s && +s[2] !== m.steps) return;                // decoding in tiles counts its tiles the same way
          if (s) onProgress(+s[1] < +s[2] ? { text: `Drawing, step ${+s[1] + 1} of ${s[2]}`, done: +s[1], total: +s[2] } : { text: 'Finishing the picture', done: +s[2], total: +s[2] });
          else if (/sampling started/.test(l)) onProgress({ text: `Drawing, step 1 of ${m.steps}`, done: 0, total: m.steps });
        } });
        if (signal && signal.aborted) throw new Error('stopped');
        if (low && freed) {                             // a small card: decode in tiles, with slightly stronger colours
          tile = true; log(`[pictures] too little graphics memory for ${id} in one piece: decoding in tiles`);
          continue;
        }
        if (low) {
          freed = true;
          if (await freeChatModel().catch(() => false)) { log('[pictures] took the chat model off the graphics card to make room'); await new Promise(x => setTimeout(x, 1500)); }
          continue;
        }
        if (r.code === 0 && fs.existsSync(out)) break;
        const why = r.out.split(/[\r\n]+/).filter(l => /\[E\]|error|failed|device ?lost/i.test(l)).pop() || `it stopped with code ${r.code}`;
        log(`[pictures] ${id} failed: ${why}`);
        // The driver reset the card, or the program crashed: once more with an empty card.
        if (!retried) {
          retried = true; freed = true; tile = true; set = plain;
          await freeChatModel().catch(() => false);
          onProgress({ text: gone ? 'The graphics driver reset the card. Trying again' : 'The picture engine stopped. Trying again' });
          await new Promise(x => setTimeout(x, run ? 50 : 3000));
          continue;
        }
        throw new Error(gone ? 'the graphics driver reset the card twice' : `the picture engine stopped (${why.replace(/^\[E\]\s*/, '').slice(0, 160)})`);
      }
      const png = fs.readFileSync(out);
      const seconds = (Date.now() - t0) / 1000;
      if (!still) writeState({ seconds: { ...(readState().seconds || {}), [key]: Math.round(seconds) } });   // a still of a video is smaller: its time says nothing about a picture's
      log(`[pictures] ${id}: ${width}x${height}${ref ? ' edit' : ''} in ${seconds.toFixed(1)} s`);
      return { png, width, height, seconds, model: m.name, small: !!set.small };
    } finally { fs.rmSync(out, { force: true }); }
  }

  // ---------- video (2.115) ----------
  // Makes a clip and returns { file, width, height, seconds }: an AVI file in the temporary folder, for the caller to move.
  async function film(job, signal, onProgress = () => {}) {
    if (busy) throw new Error('Another picture or video is being made. Try again when it is done.');
    busy = true;
    try { return await filmNow(job, signal, onProgress); } finally { busy = false; }
  }
  // Which video model makes the clips: the one chosen in Setup, while it is there.
  const videoModels = () => Object.keys(MODELS).filter(k => MODELS[k].video && installed(k));
  const filmer = () => { const have = videoModels(), s = readState().video; return have.includes(s) ? s : have[0] || null; };
  function use(id) {
    if (!videoModels().includes(id)) throw new Error('Download that video model first.');
    writeState({ video: id }); log(`[pictures] videos are made by ${MODELS[id].name}`);
  }
  function filmArgs(id, { prompt, width, height, sharp, out, seed, device }) {
    const v = MODELS[id].video, ends = ['--fps', String(v.fps), '--video-frames', String(v.frames), '--offload-to-cpu', '--vae-tiling', '-s', String(seed), '-o', out, ...(device ? ['--backend', device] : [])];
    if (id === 'wan') return ['-M', 'vid_gen', '--diffusion-model', fileOf('wanlow'), '--high-noise-diffusion-model', fileOf('wanhigh'), '--vae', fileOf('wanvae'), '--t5xxl', fileOf('wantext'), '--lora-model-dir', models(),
      '--cfg-scale', '1', '--sampling-method', 'euler', '--steps', '2', '--high-noise-steps', '2', '--flow-shift', '5', '--attn-type', 'flash', '-W', String(width), '-H', String(height), ...ends,
      '-p', `${prompt}<lora:${path.parse(fileOf('wanfastlow')).name}:1><lora:|high_noise|${path.parse(fileOf('wanfasthigh')).name}:1>`];
    const a = ['-M', 'vid_gen', '--diffusion-model', fileOf('ltx'), '--vae', fileOf('ltxvae'), '--audio-vae', fileOf('ltxaudio'), '--llm', fileOf('ltxtext'),
      '--cfg-scale', '1', '--sampling-method', 'euler', '--steps', '8', '--sigmas', SIGMAS, '--temporal-tiling', ...ends, '-W', String(sharp ? width / 2 : width), '-H', String(sharp ? height / 2 : height)];
    if (!sharp) a.push(...CARD_SHARE);
    if (sharp) a.push('--attn-type', 'flash', '--hires', '--hires-upscalers-dir', models(), '--hires-upscaler', path.basename(fileOf('ltxup'), '.safetensors'), '--hires-steps', '3', '--hires-sigmas', SHARP_SIGMAS);
    a.push('-p', prompt);
    return a;
  }
  // The first picture of each scene of a long clip (2.222). Made from its text alone, each scene had another man with a red
  // beard, and one was a cartoon. So FLUX.2 klein, where it is downloaded, draws them: a scene whose text describes the same
  // person as an earlier one is drawn from that one's picture. A picture that fails is left out: the scene then starts from its text.
  async function drawStills(stills, texts, people, style, size, signal, onProgress) {
    const from = longclip.sourcesFor(texts, people), id = editor();
    for (let i = 0; id && i < texts.length; i++) {
      onProgress({ text: `Drawing the start of scene ${i + 1} of ${texts.length}` });
      const ref = from[i].map(k => stills[k]).filter(Boolean);
      const prompt = ref.length ? `${style} ${texts[i]} Take only those named here from the ${ref.length > 1 ? 'pictures' : 'picture'}, with the same faces, hair, clothes and colours, in this new place and pose. Nobody else is there.` : `${style} ${texts[i]} No writing in the picture.`;
      try {
        const r = await drawNow(id, { prompt, width: size[0], height: size[1], ref: ref.length ? ref : null, still: true }, signal, () => {});
        if (r.width !== size[0] || r.height !== size[1]) return;
        fs.writeFileSync(stills[i] = path.join(tmp, `${crypto.randomUUID()}.png`), r.png);
      } catch (e) { if (signal && signal.aborted) throw e; log(`[pictures] scene ${i + 1} starts without a picture: ${e.message}`); }
    }
  }
  async function filmNow({ prompt, about = '', who = '', shape, sharp, seconds }, signal, onProgress) {
    const id = filmer(), v = id && MODELS[id].video;
    if (!v) throw new Error('no video model is downloaded');
    // The engine reads <lora:...> in a prompt as an order to load a file, so none may come from the chat.
    prompt = prompt.replace(/<lora:[^>]*>/gi, '');
    const t0 = Date.now();
    onProgress({ text: 'Getting ready' });
    const devices = await findDevices(), dev = bestDevice(devices);
    if (!dev) throw new Error('videos need a graphics card, and the engine found none');
    // A longer clip is made in parts, at the normal size. Any other number means the nearest length there is.
    const lengths = [5, ...(v.long || [])], want = Number(seconds) || 5;
    const length = lengths.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)), withPictures = prompt.includes('\n') && !!editor(), long = length > 5 ? longclip.planFor(prompt, length, withPictures ? longclip.PICTURED : undefined) : null;
    if (long) sharp = false;
    const [width, height] = (v.sizes[shape] || v.sizes.landscape)[sharp ? 'sharp' : 'normal'];
    const stages = long ? long.parts.flatMap(() => v.stages) : sharp ? v.sharpStages : v.stages, total = stages.reduce((n, x) => n + x, 0);
    fs.mkdirSync(tmp, { recursive: true });
    const out = path.join(tmp, `${crypto.randomUUID()}.avi`), plan = long ? out.replace(/avi$/, 'dgl') : '';
    const stills = []; let lost = false;
    try {
      if (long && long.texts.length > 1) {
        // Scenes are made one by one, so they need one style: as in a film, unless a drawn one is asked for.
        const drawn = drawnStyle(`${about}\n${prompt}`), style = drawn ? `${/^a/.test(drawn) ? 'An' : 'A'} ${drawn} film.` : 'A realistic live-action film.';
        const cast = longclip.castIn(long.texts, who.replace(/<lora:[^>]*>/gi, '')); long.texts = cast.texts;
        await drawStills(stills, long.texts, cast.people, style, [width, height], signal, onProgress);
        long.texts = long.texts.map(t => `${style} ${t} The sounds are loud and clear.`.trim());
      }
      for (let attempt = 1; ; attempt++) {
        if (await freeChatModel(MODELS[id].usesMiB).catch(() => false)) { log('[pictures] took the chat model off the graphics card for a video'); await new Promise(x => setTimeout(x, run ? 20 : 1500)); }
        if (signal && signal.aborted) throw new Error('stopped');
        let stage = -1, before = 0, steps = 0, gone = false; const wasLost = lost;     // before: steps done in the earlier stages
        const seed = crypto.randomInt(2 ** 31), device = devices.length > 1 ? dev.id : '';
        if (plan) fs.writeFileSync(plan, longclip.script({ files: { text: fileOf('ltxtext'), model: fileOf('ltx'), vae: fileOf('ltxvae'), audio: fileOf('ltxaudio') }, plan: long, stills: attempt > 1 && !wasLost ? [] : stills, width, height, sigmas: SIGMAS, seed, out, device }));
        const r = await exec(plan ? ['-M', 'dgl', '--script', plan, '-v', ...CARD_SHARE] : filmArgs(id, { prompt, width, height, sharp, out, seed, device }), { signal, onLine: l => {
          if (/device ?lost/i.test(l)) gone = true;
          if (/sampling started/.test(l)) { if (stage + 1 < stages.length) { before += stages[stage] || 0; stage++; steps = 0; } onProgress({ text: `Making the video, step ${before + 1} of ${total}`, done: before, total }); return; }
          const s = /\|\s*(\d+)\/(\d+) - .*(?:s\/it|it\/s)/.exec(l);
          if (!s || +s[2] !== stages[stage] || +s[1] <= steps) return;          // decoding in tiles counts its tiles the same way
          steps = +s[1];
          const n = before + steps;
          onProgress(n < total ? { text: `Making the video, step ${n + 1} of ${total}`, done: n, total } : { text: v.sound ? 'Finishing the picture and the sound' : 'Finishing the picture', done: total, total });
        } });
        if (signal && signal.aborted) throw new Error('stopped');
        if (r.code === 0 && fs.existsSync(out)) break;
        const why = r.out.split(/[\r\n]+/).filter(l => /\[E\]|error|failed|device ?lost/i.test(l)).pop() || `it stopped with code ${r.code}`;
        log(`[pictures] video failed: ${why}`); lost = gone;             // starting from pictures takes more of the card: the second try goes without, unless the driver was to blame
        if (attempt >= 2) throw new Error(gone ? 'the graphics driver reset the card twice' : `the video engine stopped (${why.replace(/^\[E\]\s*/, '').slice(0, 160)})`);
        onProgress({ text: gone ? 'The graphics driver reset the card. Trying again' : 'The video engine stopped. Trying again' });
        await new Promise(x => setTimeout(x, run ? 50 : 3000));
      }
      if (v.sound) { try { const db = cliplevel.levelFile(out, long ? long.cuts : []); if (db >= 1) log(`[pictures] made the clip's sound up to ${Math.round(db)} dB louder`); } catch (e) { log(`[pictures] the clip's sound stays as it is: ${e.message}`); } }
      const seconds = (Date.now() - t0) / 1000, key = long ? `${id}-${length}` : sharp ? `${id}-sharp` : id;
      writeState({ seconds: { ...(readState().seconds || {}), [key]: Math.round(seconds) } });
      log(`[pictures] ${id}: ${width}x${height} in ${seconds.toFixed(1)} s`);
      return { file: out, width, height, seconds, sound: v.sound, length };
    } catch (e) { fs.rmSync(out, { force: true }); throw e; }
    finally { for (const f of [plan, ...stills]) if (f) fs.rmSync(f, { force: true }); }
  }

  function status() {
    const s = readState();
    return { supported: supported(), engine: haveEngine(), tag: tagNow(), busy, tuned: s.tuned && s.tuned.engine === tagNow() ? s.tuned : null,
      models: Object.values(MODELS).map(m => ({ id: m.id, name: m.name, maker: m.maker, license: m.license, does: m.does, typical: m.typical, cardBytes: m.usesMiB * 1048576, edits: !!m.edits, video: !!m.video, inUse: m.id === filmer(), needs: m.needs, terms: m.terms, installed: installed(m.id), filesHere: m.files.every(haveFile),
        bytes: m.files.reduce((n, k) => n + files[k].bytes, 0), toDownload: installed(m.id) ? 0 : missingBytes(m.id),
        seconds: (s.seconds || {})[m.id] || null, editSeconds: (s.seconds || {})[m.id + '-edit'] || null, sharpSeconds: (s.seconds || {})[m.id + '-sharp'] || null,
        longSeconds: ((m.video || {}).long || []).map(n => [n, (s.seconds || {})[`${m.id}-${n}`]]).filter(x => x[1]) })) };
  }
  const maker = () => ['zimage', 'klein'].find(installed) || null;       // which model draws new pictures
  const editor = () => Object.keys(MODELS).find(k => MODELS[k].edits && installed(k)) || null;

  const start = t => { t = String(t || ''); return t.length > 80 ? `${t.slice(0, 80).replace(/[\s,.]+\S*$/, '')}…` : t; };   // whole words, for the step's line in the chat
  // ---------- the model's tools ----------
  // One tool set for one answer. chatPictures() lists the chat's pictures, newest first, as { type, buf }.
  function tools({ chatPictures = () => [], video = true } = {}) {
    const m = maker(), e = editor(), v = video ? filmer() : null;
    if (!m && !v) return null;
    let then = null;                                       // the chat's pictures as they were when the model wrote this round of steps
    return {
      round: () => { then = null; },
      definitions: () => [...(m ? [DEF_MAKE] : []), ...(e ? [DEF_EDIT] : []), ...(v ? [videoDef(MODELS[v])] : [])],
      has: name => (name === 'make_picture' && !!m) || (name === 'edit_picture' && !!e) || (name === 'make_video' && !!v),
      label: (name, a) => (name === 'make_video' ? `Making a video: ${start(a && a.prompt)}` : name === 'make_picture' ? `Making a picture: ${start(a && a.prompt)}` : `Changing a picture: ${start(a && a.instruction)}`),
      async execute(name, a, signal, onProgress) {
        if (name === 'make_picture') then = null;             // a number after a new picture counts that one too
        const bad = (text, summary) => ({ ok: false, text: `Error: ${text}`, summary, sources: [] });
        let ref = null;
        if (name === 'make_video') {
          // A longer clip is made from its scenes; the prompt then only says what the clip is.
          const scenes = (a && Array.isArray(a.scenes) ? a.scenes : []).map(t => String(t || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, 6000);
          const prompt = String((a && a.prompt) || scenes).trim().slice(0, 4000);
          if (!prompt) return bad('the prompt was empty.', 'empty prompt');
          try {
            const r = await film({ prompt: Number(a.seconds) > 5 && scenes ? scenes : prompt, about: prompt, who: String(a.who || '').slice(0, 2000), shape: a.shape, sharp: a.sharp === true, seconds: a.seconds }, signal, onProgress);
            return { ok: true, video: r.file, summary: `${r.width} × ${r.height}, ${Math.round(r.seconds / 6) / 10} min`, sources: [],
              text: `Done: the video (${r.width} x ${r.height}, ${r.length} seconds, with${r.sound ? '' : 'out'} sound) is now shown to the user in the chat. You cannot see it yourself. Scenes often come out differently than they were asked for. Answer in one or two short sentences, without a link: that it is ready, how long it is, and that the user should watch it through and say what to change.` };
          } catch (err) {
            if (signal && signal.aborted) return { ok: false, text: 'The user stopped the video.', summary: 'stopped', sources: [] };
            log(`[pictures] make_video: ${err.message}`);
            return bad(`the video was not made: ${err.message.replace(/\.$/, '')}. Tell the user so; do not say that there is a video.`, err.message);
          }
        }
        try {
          let job, id;
          if (name === 'make_picture') {
            const prompt = String((a && a.prompt) || '').trim().slice(0, 3000);
            if (!prompt) return bad('the prompt was empty.', 'empty prompt');
            const [width, height] = SHAPES[a.shape] || SHAPES.square;
            id = m; job = { prompt, width, height };
          } else {
            const prompt = String((a && a.instruction) || '').trim().slice(0, 3000);
            if (!prompt) return bad('the instruction was empty.', 'empty instruction');
            // 2.209: "three versions of it", asked for in one go: each says picture 1, and after the first one that was the first version
            // (seen: the autumn picture had the winter's snow and the night's stars). A number means what it meant when it was written.
            const now = chatPictures(); if (!then || !then.length) then = now;
            const list = a.picture ? then : now, n = Math.max(1, parseInt(a.picture, 10) || 1);
            if (!list.length) return bad('there is no picture in this chat yet. Ask the user to attach one, or make one with make_picture.', 'no picture in the chat');
            const src = list[n - 1];
            if (!src) return bad(`there ${list.length === 1 ? 'is only 1 picture' : `are only ${list.length} pictures`} in this chat.`, 'no such picture');
            const size = /png|jpeg|webp/.test(src.type) ? pictureSize(src.buf) : null;
            if (!size) return bad('that picture cannot be changed (only PNG, JPEG and WebP can).', 'not a PNG, JPEG or WebP picture');
            fs.mkdirSync(tmp, { recursive: true });
            ref = path.join(tmp, `${crypto.randomUUID()}.${src.type.split('/')[1].replace('jpeg', 'jpg')}`);
            fs.writeFileSync(ref, src.buf);
            const [width, height] = editSize(size);
            id = e; job = { prompt, width, height, ref };
          }
          const r = await draw(id, job, signal, onProgress);
          return { ok: true, picture: r.png, summary: `${r.width} × ${r.height}, ${Math.round(r.seconds)} s`, sources: [],
            text: `Done: the ${name === 'make_picture' ? 'picture' : 'changed picture'} (${r.width} x ${r.height}, by ${r.model}) is now shown to the user in the chat. ` +
              'You cannot see it yourself, so do not claim that it came out right. Answer in one or two short sentences, without a link or an image tag.' +
              // 2.209: "Grattis Elsa 6 är!", and the answer said that the text was right.
              (/["\u201c\u201d«][^"\u201c\u201d»]{2,80}["\u201c\u201d»]/.test(String((name === 'make_picture' ? a.prompt : a.instruction) || '')) ? ' Letters in pictures can come out wrong: ask the user to read the text in it.' : '') +
              // 2.135: asked to change a picture without the model for it, the chat model drew a new one and said nothing about it.
              (name === 'make_picture' && !e && chatPictures().length ? ` This is a new picture; the earlier one was not changed. If the user asked for a change, tell them that, and that ${MODELS.klein.name} can change a picture once it is downloaded in Setup → Pictures, video & music.` : '') +
              (r.small ? ' It was made on the processor, so it is smaller than usual.' : '') };
        } catch (err) {
          if (signal && signal.aborted) return { ok: false, text: 'The user stopped the picture.', summary: 'stopped', sources: [] };
          log(`[pictures] ${name}: ${err.message}`);
          return { ok: false, text: `Error: the picture was not made: ${err.message.replace(/\.$/, '')}. Tell the user so; do not say that there is a picture.`, summary: err.message, sources: [] };
        } finally { if (ref) fs.rmSync(ref, { force: true }); }
      },
    };
  }

  function stop() { for (const c of procs) { try { c.kill(); } catch {} } }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}        // left by a Core that was stopped while drawing
  return { status, install, remove, tune, draw, film, use, tools, stop, installed, isBusy: () => busy, dir };
}

module.exports = { makePictures, wantsVideo, wantsPicture, drawnStyle, DEFS: [DEF_MAKE, DEF_EDIT], DEF_VIDEO: videoDef(MODELS.ltx), MODELS, FILES, ENGINE, ENGINES, SHAPES, pictureSize, editSize, parseDevices, bestDevice, blockedText };
