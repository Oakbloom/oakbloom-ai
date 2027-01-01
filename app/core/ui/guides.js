// 2.213: guides for the models that make pictures, video and music. "Picture, video or song" in the Tools menu opens a form beside the chat and
// writes the message; "How to use it" on a model's card in Setup shows its tips. Nothing here is ever sent to a model by itself.
/* global $, el, getJson, button, leavePanel, leaveSetup, closePanel, openSetup, lineIcon, picTime, printPaper, pending */
'use strict';
const Guides = (() => {
// The tips name the maker they come from; the rest are from Oakbloom's own tests. The limits are the ones in lib/pictures.js and lib/music.js.
const LIMIT = { picture: 3000, video: 4000, scenes: 6000, style: 1500, styleLong: 5000, lyrics: 3000 };
const LANGS = ['English', 'Swedish', 'Norwegian', 'Danish', 'Finnish', 'German', 'French', 'Spanish', 'Italian', 'Portuguese', 'Polish', 'Chinese', 'Japanese', 'Korean'];
const CODES = { English: 'en', Swedish: 'sv', Norwegian: 'no', Danish: 'da', Finnish: 'fi', German: 'de', French: 'fr', Spanish: 'es', Italian: 'it', Portuguese: 'pt', Polish: 'pl', Chinese: 'zh', Japanese: 'ja', Korean: 'ko' };
const G = {
  photo: { models: [
      { id: 'zimage', name: 'Z-Image Turbo', job: 'New picture', good: 'New pictures. Realistic photos, and short texts on signs.', weak: 'It can\'t change a picture you already have.' },
      { id: 'klein', name: 'FLUX.2 klein 4B', job: 'Change a picture', good: 'Changing a picture you have: a new season, another background, something added or removed.', weak: 'Loose wishes such as "make it better". Say exactly what it should become.' } ],
    tips: [
      ['Use concrete words: things, materials, colours and light. Skip feelings, comparisons and words like "8K" or "masterpiece".', 'Z-Image', 'zimage'],
      ['Write words for the picture exactly as they should stand, and say where they are, such as on a sign above the door.', 'Z-Image', 'zimage'],
      ['Keep words in the picture short, and read them afterwards. Letters can come out wrong.', '', 'zimage'],
      ['Say what you want to see, not what to leave out: "an empty beach" is safer than "a beach without people".', '', 'zimage'],
      ['You can write in Swedish, but use English for special words. In a test "vita knutar" on a red cottage became white knots, not white corner boards.', '', 'zimage'],
      ['Name what it should become: "replace the car with a red bicycle", not "make it better".', 'FLUX.2', 'klein'],
      ['Say what must stay the same, such as a face, the house or the angle.', '', 'klein'],
      ['Add your picture to the message with + before you send it.', '', 'klein'],
      ['Not right? Send the same message again. You get a new picture each time.', '', 'zimage klein']],
    fields: s => [
      { k: 'model', seg: [['zimage', 'A new picture', 'Z-Image Turbo'], ['klein', 'Change a picture', 'FLUX.2 klein 4B']], label: 'What do you want?' },
      ...(s.model === 'klein' ? [
        { k: 'change', label: 'What should change?', hint: 'Say exactly what it should become, and add the picture with +.', rows: 3, chips: ['Make it winter, with snow on the ground', 'Make it evening, with warm lights', 'Replace the background with a plain light grey wall', 'Turn it into a watercolour painting'], one: true },
        { k: 'keep', label: 'What must stay the same?', chips: ['the person\'s face and clothes', 'the house', 'the colours', 'everything else'] },
      ] : [
        { k: 'what', label: 'What is in the picture?', hint: 'Who or what, how it looks, and what it is doing.', rows: 3 },
        { k: 'where', label: 'Where is it?' , chips: ['In a forest', 'By the sea', 'On a city street', 'In a bright kitchen', 'In front of a plain grey wall'], one: true },
        { k: 'light', label: 'Light', chips: ['Low golden evening sun', 'Soft light from a window', 'Grey, cloudy daylight', 'Blue light before sunrise', 'Studio light'], one: true },
        { k: 'look', label: 'Kind of picture', chips: ['A realistic photo', 'A watercolour painting', 'A pencil drawing', 'A flat, simple illustration', 'A drawn vintage poster with flat colours and simple shapes'], one: true },
        { k: 'view', label: 'How is it seen?', chips: ['Close up, blurred background', 'Whole body, at eye level', 'Wide view', 'From above'], one: true },
        { k: 'colours', label: 'Colours', chips: ['warm colours', 'cool colours', 'soft pastel colours', 'black and white', 'strong, bright colours'], one: true },
        { k: 'words', label: 'Words in the picture', hint: 'Leave it empty for none. A few short words are safest.' },
        ...(s.words ? [{ k: 'spot', label: 'Where are the words?', chips: ['at the top', 'at the bottom', 'on a sign'], one: true }] : []),
        { k: 'shape', seg: [['square', 'Square'], ['landscape', 'Landscape'], ['portrait', 'Portrait']], label: 'Shape' } ]) ],
    empty: { model: 'zimage', shape: 'square' },
    examples: [
      ['A photo of a person', { model: 'zimage', what: 'An old fisherman with a grey beard and a dark blue wool cap mends a green net', where: 'On a wooden pier by the sea', light: 'Low golden evening sun', look: 'A realistic photo', view: 'Close up, blurred background', colours: 'warm colours', shape: 'landscape' }],
      ['A café poster', { model: 'zimage', what: 'A steaming cup of coffee on a small round table, with a cinnamon bun beside it', where: 'In front of a plain dark green wall', light: 'Soft light from a window', look: 'A drawn vintage poster with flat colours and simple shapes', view: 'Seen straight from the front', colours: 'warm colours', words: 'OPEN SUNDAYS', spot: 'at the top', shape: 'portrait' }],
      ['Change a picture', { model: 'klein', change: 'Make it winter, with snow on the ground and on the roof', keep: 'the house, the boat, the angle' }] ] },
  video: { models: [
      { id: 'ltx', name: 'LTX-2.5', job: 'With sound', good: 'Clips with sound and speech. 5, 15 or 30 seconds. Places, people, animals and things that move.', weak: 'Text in the picture, and several events in one scene.' },
      { id: 'wan', name: 'Wan 2.2 14B', job: 'Without sound', good: 'One short, sharp clip with one clear movement.', weak: 'Always 5 seconds, and always silent.' } ],
    tips: [
      ['Movement comes from verbs. Say what happens: walks, turns, lifts, looks up.', 'LTX', 'ltx'],
      ['Keep to a few people, one event and one kind of light.', 'LTX', 'ltx'],
      ['Show a feeling with the body. "She looks down and sighs" works better than "she is sad".', 'LTX', 'ltx'],
      ['Don\'t count on text in the clip. Add titles afterwards in another program.', 'LTX', 'ltx'],
      ['Describe a movement step by step, from start to end, and leave out words about the feeling of the scene.', 'Wan', 'wan'],
      ['Ask for one or two things in 5 seconds, not three. In a test a dog that should run, stop and shake itself never shook itself.', '', 'ltx wan'],
      ['A clip of 15 or 30 seconds is a small film: each scene begins with a cut and can be in a new place. Describe a person in the same words every time. The form does that for you.', '', 'ltx'],
      ['Download FLUX.2 klein too, under Setup. It draws the first picture of each scene, so that people look the same all the way.', '', 'ltx'],
      ['Name the sounds in every scene. Oakbloom makes quiet ones louder, but a sound that is not there stays away.', '', 'ltx'],
      ['It can add things you did not ask for. In a test it put two people in an empty boat. Write "an empty boat", or try again.', '', 'wan'],
      ['Try 5 seconds first. When it looks right, ask for the longer or the sharper one.', '', 'ltx']],
    fields: s => { const long = s.model === 'ltx' && +s.seconds > 5, n = long ? s.seconds / 5 : 0; return [
      { k: 'model', seg: [['ltx', 'With sound', 'LTX-2.5'], ['wan', 'Without sound', 'Wan 2.2 14B']], label: 'Which model?' },
      ...(s.model === 'ltx' ? [{ k: 'seconds', seg: [['5', '5 seconds', 'about 4 min'], ['15', '15 seconds', 'about 15 min'], ['30', '30 seconds', 'about 30 min']], label: 'How long?' }] : []),
      { k: 'who', label: 'Who or what is it about?', hint: 'Age, hair, clothes, colour. The same details keep the same person through the clip.', rows: 2 },
      { k: 'where', label: 'Where is it?', ...(long ? { hint: 'Leave it empty if the place changes, and say where in each scene.' } : {}), chips: ['On a quiet beach', 'In a pine forest', 'On a rainy city street at night', 'In a small kitchen'], one: true },
      { k: 'light', label: 'Light', chips: ['Low golden evening sun', 'Grey, cloudy daylight', 'Warm lamp light', 'Cold blue morning light'], one: true },
      ...(long ? Array.from({ length: n }, (_, i) => ({ k: `scene${i + 1}`, label: `Seconds ${i * 5} to ${i * 5 + 5}: what happens?`, hint: i ? '' : 'One thing in each box. Put spoken words in "quotation marks".', rows: 2 }))
        : [{ k: 'action', label: 'What happens?', hint: 'In the order it happens.', rows: 3 }]),
      { k: 'camera', label: 'Camera', chips: ['The camera stands still', 'The camera slowly moves closer', 'The camera follows from the side', 'The camera slowly pulls back', 'Seen from above'], one: true },
      ...(s.model === 'ltx' ? [{ k: 'sound', label: 'Sounds', hint: 'Name the sounds you want to hear.', chips: ['waves', 'wind in the trees', 'birdsong', 'rain on the pavement', 'footsteps', 'soft piano music'] }] : []),
      ...(s.model === 'ltx' && !long ? [{ k: 'speech', label: 'Spoken words', hint: 'Leave it empty for none.' }, ...(s.speech ? [{ k: 'voice', label: 'Who says it, and how?', chips: ['a calm, low voice', 'a cheerful voice', 'a whisper'], one: true }] : [])] : []),
      { k: 'shape', seg: [['landscape', 'Landscape'], ['portrait', 'Portrait', 'for a phone']], label: 'Shape' },
      ...(long ? [] : [{ k: 'sharp', seg: [['', 'Normal', s.model === 'wan' ? 'about 9 min' : 'about 4 min'], ['1', 'Sharp', s.model === 'wan' ? 'about 26 min' : 'about 9 min']], label: 'Size' }]) ]; },
    empty: { model: 'ltx', seconds: '5', shape: 'landscape', sharp: '' },
    examples: [
      ['A dog on the beach, 5 seconds', { model: 'ltx', seconds: '5', who: 'A wet golden retriever with a red collar', where: 'On a quiet beach', light: 'Low golden evening sun', action: 'The dog runs out of the water and along the beach', camera: 'The camera follows from the side', sound: 'waves, splashing water, a short happy bark', shape: 'landscape', sharp: '' }],
      ['A person who speaks, 5 seconds', { model: 'ltx', seconds: '5', who: 'A woman of about 60 with short grey hair and a yellow raincoat', where: 'In a small greenhouse full of tomato plants', light: 'Grey, cloudy daylight', action: 'She picks a ripe tomato, looks up at the camera and smiles', camera: 'The camera slowly moves closer', sound: 'rain on the glass roof', speech: 'This one is finally ready.', voice: 'a calm, low voice', shape: 'landscape', sharp: '' }],
      ['A longer clip, 15 seconds', { model: 'ltx', seconds: '15', who: 'A man of about 30 with a short brown beard and a green jacket', where: 'On a gravel path in a pine forest', light: 'Cold blue morning light', scene1: 'He walks towards the camera with a cup of coffee in his hand', scene2: 'He stops, lifts the cup and drinks slowly', scene3: 'He lowers the cup and looks up at the tall trees', camera: 'The camera stands still', sound: 'birdsong, footsteps on gravel', shape: 'landscape' }],
      ['A silent clip with Wan', { model: 'wan', seconds: '5', who: 'A small red sailing boat with a white sail', where: 'On a calm lake with mountains behind it', light: 'Cold blue morning light', action: 'The boat glides slowly from left to right and leaves small ripples in the water', camera: 'The camera stands still', shape: 'landscape', sharp: '' }] ] },
  music: { models: [
      { id: 'ace', name: 'ACE-Step 1.5', job: 'Quick, many languages', good: 'Quick tries, short songs, Swedish and many other languages, and music without singing. Up to 4 minutes.', weak: 'Styles that clash in the same song, such as classical strings and hard metal.' },
      { id: 'minimax', name: 'MiniMax Music 3', job: 'Whole songs in English', good: 'Whole songs of 2 to 3 minutes in English or Chinese, with a detailed description. Up to 3 minutes.', weak: 'Swedish and other languages. Without singing, a voice can still slip in.' } ],
    tips: [
      ['Be exact: "sad piano ballad with a breathy female voice" works better than "a sad song".', 'ACE-Step', 'ace'],
      ['Don\'t mix styles that clash. Let one follow the other instead: "starts with soft strings, ends as loud rock".', 'ACE-Step', 'ace'],
      ['The lyrics and the description must agree. Don\'t write [Guitar Solo] in a song for piano.', 'ACE-Step', 'ace'],
      ['Lines of 6 to 10 syllables are easiest to sing. Words in (brackets) become backing voices.', 'ACE-Step', 'ace'],
      ['Describe three parts: the song as a whole, the voice, and how each section is played. The form writes them for you.', 'MiniMax', 'minimax'],
      ['It ends the song itself, so the length is only the most it may be. Listen that every verse is there: in a test one was missing.', '', 'minimax'],
      ['Describe the sound, not an artist. A song that names a real one is stopped.', '', 'minimax'],
      ['Write the lyrics yourself, or ask for them first and correct them. The chat model can make up Swedish words and slip in odd ones.', '', 'ace minimax'],
      ['Every try gives a new song.', '', 'ace minimax']],
    fields: s => [
      { k: 'model', seg: [['ace', 'ACE-Step 1.5', 'quick, many languages'], ['minimax', 'MiniMax Music 3', 'whole songs in English']], label: 'Which model?' },
      { k: 'title', label: 'Name of the song' },
      { k: 'genre', label: 'Kind of music', chips: ['acoustic folk', 'pop', 'rock', 'country', 'jazz', 'electronic dance', 'film music', 'lullaby'] },
      { k: 'mood', label: 'Mood', chips: ['warm', 'happy', 'sad', 'hopeful', 'dreamy', 'powerful'] },
      { k: 'tempo', label: 'Speed', chips: ['slow', 'medium', 'fast'], one: true, hint: 'Or beats per minute, such as 96 BPM.' },
      { k: 'inst', label: 'Instruments', chips: ['acoustic guitar', 'piano', 'electric guitar', 'bass', 'soft drums', 'strings', 'synthesizer'] },
      { k: 'sing', seg: [['own', 'My own lyrics'], ['write', 'Oakbloom writes them'], ['none', 'No singing']], label: 'Singing' },
      ...(s.sing === 'none' ? [] : [
        { k: 'voice', label: 'Voice', chips: ['warm female voice', 'deep male voice', 'soft and breathy', 'raspy', 'strong and clear', 'choir in the chorus'] },
        { k: 'lang', select: LANGS, label: 'Language of the lyrics' },
        ...(s.sing === 'own' ? [{ k: 'lyrics', label: 'Lyrics', hint: 'Put [Verse], [Chorus] or [Bridge] on a line of its own above each part.', rows: 11, parts: ['[Verse]', '[Chorus]', '[Bridge]'] }]
          : [{ k: 'about', label: 'What is the song about?', rows: 2 }, { k: 'size', seg: [['short', 'Short', 'one verse, one chorus'], ['full', 'Whole song', 'two verses, chorus, bridge']], label: 'How much text?' }]) ]),
      ...(s.model === 'minimax' ? [
        { k: 'start', label: 'How does it start?', rows: 2, chips: ['Only a soft guitar', 'Quiet piano chords', 'Drums and bass at once'], one: true },
        { k: 'verse', label: s.sing === 'none' ? 'The calmer parts' : 'The verses', rows: 2, chips: ['Few instruments', 'Light drums and bass come in', 'Steady beat'], one: true },
        { k: 'chorus', label: s.sing === 'none' ? 'The big parts' : 'The chorus', rows: 2, chips: ['All instruments, wide and strong', 'Extra voices sing along', 'Strings join in'] },
        { k: 'end', label: 'How does it end?', rows: 2, chips: ['Back to the soft guitar alone', 'Slows down and fades out', 'One last strong chorus'], one: true },
        { k: 'prod', label: 'Overall sound', rows: 2, chips: ['clean and modern', 'warm and close, like a small room', 'like a live concert', 'old and slightly worn'], one: true } ]
        : [{ k: 'build', label: 'How does it change along the way?', rows: 2, chips: ['Starts quietly and grows', 'Calm the whole way', 'Big, catchy chorus'], one: true }]),
      { k: 'seconds', label: 'Length in seconds', hint: s.model === 'minimax' ? 'At most 180. Leave it empty to fit the lyrics. The song can end earlier.' : 'From 10 to 240. Leave it empty to fit the lyrics.', num: true } ],
    empty: { model: 'ace', sing: 'own', lang: 'English', size: 'short' },
    examples: [
      ['A short Swedish song with ACE-Step', { model: 'ace', title: 'Sommar vid sjön', genre: 'acoustic folk', mood: 'warm, happy', tempo: 'medium', inst: 'acoustic guitar, soft drums, bass', sing: 'own', voice: 'warm female voice', lang: 'Swedish', lyrics: '[Verse]\nSolen går ner över sjön ikväll\nVi sitter kvar på en solvarm häll\nDu häller upp en kopp till mig\nOch jag vill bara vara här med dig\n\n[Chorus]\nSommar vid sjön, stanna en stund\nVinden är mild och natten är rund\nSommar vid sjön, håll om mig nu\nAllt som jag vill ha är jag och du', build: 'Starts quietly and grows' }],
      ['A whole English song with MiniMax', { model: 'minimax', title: 'Paper Boats', genre: 'acoustic pop', mood: 'warm, hopeful', tempo: 'medium, about 96 BPM', inst: 'acoustic guitar, piano, bass, soft drums', sing: 'own', voice: 'soft and breathy female voice, close to the microphone', lang: 'English', start: 'Only a soft guitar', verse: 'Light drums and bass come in', chorus: 'All instruments, wide and strong, Extra voices sing along', end: 'Back to the soft guitar alone', prod: 'warm and close, like a small room',
        lyrics: '[Verse]\nWe folded maps to paper boats\nAnd set them on the rain\nYou wrote my name along the side\nI wrote yours back again\n\n[Chorus]\nSo let it carry us\nWherever rivers go\nIf we get lost tonight\nWe\'ll find another road\n\n[Verse]\nThe summer closed its yellow doors\nThe streets were wet and wide\nI kept a boat inside my coat\nTo keep the ink alive\n\n[Chorus]\nSo let it carry us\nWherever rivers go\nIf we get lost tonight\nWe\'ll find another road\n\n[Bridge]\nAnd when the water\'s still\nI hear you calling me\n\n[Chorus]\nSo let it carry us\nWherever rivers go\nIf we get lost tonight\nWe\'ll find another road' }],
      ['Calm music without singing', { model: 'ace', title: 'Morning Desk', genre: 'calm electronic', mood: 'dreamy', tempo: 'slow', inst: 'piano, synthesizer, soft drums', sing: 'none', build: 'Calm the whole way', seconds: '90' }] ] } };

// ---------- from the boxes to the message ----------
const t = v => String(v || '').replace(/\s+/g, ' ').trim();
const line = v => { v = t(v); return v ? v[0].toUpperCase() + v.slice(1) + (/[.!?"”]$/.test(v) ? '' : '.') : ''; };
// "A dog" and "On a beach" become one sentence.
const small = v => { v = t(v).replace(/\.$/, ''); return /^[A-Z][a-z]* |^[A-Z][a-z]+$/.test(v) ? v[0].toLowerCase() + v.slice(1) : v; };
const at = (who, where) => { who = t(who).replace(/\.$/, ''); return who && /^(on|in|at|by|under|beside|near|inside|outside|behind|between|along|over|next|på|i|vid|under)\b/i.test(t(where)) ? `${who}, ${small(where)}` : `${line(who)} ${line(where)}`; };
const join = (...a) => a.filter(Boolean).join(' ');
const KEEP = 'Use this description as it is, with every detail. Only translate what is not in English.';
// The same sums as Oakbloom's own, so that the length is always said: about 6 seconds a sung line, and a wider limit for MiniMax.
const sung = l => String(l || '').split('\n').filter(x => /\p{L}/u.test(x) && !/^\s*\[.*\]\s*$/.test(x)).length;
function songLength(s) {
  const mini = s.model === 'minimax', top = mini ? 180 : 240, want = parseInt(s.seconds, 10);
  if (want) return Math.min(top, Math.max(10, want));
  const n = s.sing === 'none' ? 0 : s.sing === 'write' ? (s.size === 'full' ? 20 : 8) : sung(s.lyrics);
  return n ? Math.min(top, Math.max(45, Math.round((mini ? n * 8 + 30 : n * 6 + 12) / 5) * 5)) : 60;
}
function build(tab, s) {
  const warn = [];
  let desc = '', text = '', miss = '';
  if (tab === 'photo' && s.model === 'klein') {
    miss = t(s.change) ? '' : 'Say what should change.';
    desc = join(line(s.change), t(s.keep) && `Keep ${t(s.keep)} the same.`);
    text = `Change the picture I attached. Give the picture model exactly this instruction, word for word, and add nothing. Only translate what is not in English.\n\n${desc}`;
    if (desc.length > LIMIT.picture) warn.push(`The text is ${desc.length} characters. It is cut at ${LIMIT.picture}.`);
  } else if (tab === 'photo') {
    miss = t(s.what) ? '' : 'Say what is in the picture.';
    desc = join(line(s.look), line(at(s.what, s.where)), line(s.light), line(s.view), line(s.colours), t(s.words) && `The words "${t(s.words).replace(/["“”]/g, '')}" stand ${t(s.spot) || 'in the picture'} in clear letters.`);
    text = `Make a picture, ${s.shape || 'square'}. ${KEEP}\n\n${desc}`;
    if (desc.length > LIMIT.picture) warn.push(`The description is ${desc.length} characters. It is cut at ${LIMIT.picture}.`);
  } else if (tab === 'video') {
    const ltx = s.model === 'ltx', long = ltx && +s.seconds > 5, n = long ? s.seconds / 5 : 1, sound = ltx && t(s.sound) && `You hear ${t(s.sound)}.`;
    const scene = (act, extra) => (ltx ? join(line(at(s.who, s.where)), line(s.light), line(act), line(s.camera), sound, extra) : join(line(s.light), line(at(s.who, s.where)), line(act), line(s.camera)));
    if (!t(s.who)) miss = 'Say who or what it is about.';
    if (long) {
      const acts = Array.from({ length: n }, (_, i) => t(s[`scene${i + 1}`])), gap = acts.findIndex(a => !a);
      if (!miss && gap >= 0) miss = `Say what happens in seconds ${gap * 5} to ${gap * 5 + 5}.`;
      const all = acts.map(a => scene(a));
      desc = all.join('\n');
      text = `Make a ${s.seconds}-second video, ${s.shape}, from these ${n} scenes. Use each scene text as it is, with every detail, in this order. Only translate what is not in English.\n\n${all.map((x, i) => `Scene ${i + 1}: ${x}`).join('\n\n')}`;
      if (desc.length > LIMIT.scenes) warn.push(`The scenes are ${desc.length} characters together. They are cut at ${LIMIT.scenes}.`);
    } else {
      if (!miss && !t(s.action)) miss = 'Say what happens.';
      desc = scene(s.action, ltx && t(s.speech) && `Someone says${t(s.voice) ? ` in ${t(s.voice).replace(/^in /i, '')}` : ''}: "${t(s.speech).replace(/["“”]/g, '')}"`);
      text = `Make a 5-second video, ${s.shape}${s.sharp ? ', in the sharp size' : ''}. ${KEEP}\n\n${desc}`;
      if (desc.length > LIMIT.video) warn.push(`The description is ${desc.length} characters. It is cut at ${LIMIT.video}.`);
    }
  } else {
    const mini = s.model === 'minimax', most = mini ? LIMIT.styleLong : LIMIT.style, none = s.sing === 'none', secs = songLength(s), low = v => t(v).replace(/\.$/, '');
    if (!t(s.genre)) miss = 'Say what kind of music it is.';
    else if (s.sing === 'own' && !sung(s.lyrics)) miss = 'Write the lyrics, or choose that Oakbloom writes them.';
    else if (s.sing === 'write' && !t(s.about)) miss = 'Say what the song is about.';
    const mood = low(s.mood) + (t(s.mood) && !/\bmood\b/i.test(s.mood) && s.mood.length <= 60 ? ' mood' : '');   // a longer text is sentences of its own
    const tempo = t(s.tempo) && `${/bpm|tempo/i.test(s.tempo) ? low(s.tempo) : `${low(s.tempo)} tempo`}`;
    desc = mini ? join(
      `Global Metadata: ${[low(s.genre), tempo, mood, low(s.prod)].filter(Boolean).join('; ')}.`,
      `Vocal Details: ${none ? 'instrumental, no vocals' : low(s.voice) || 'one lead singer'}.`,
      `Arrangement: ${[t(s.inst) && `instruments are ${low(s.inst)}`, t(s.start) && `intro: ${small(s.start)}`, t(s.verse) && `${none ? 'calm parts' : 'verses'}: ${small(s.verse)}`, t(s.chorus) && `${none ? 'big parts' : 'chorus'}: ${t(s.chorus).split(/, /).map(small).join(', ')}`, t(s.end) && `ending: ${small(s.end)}`].filter(Boolean).join('; ') || 'simple, with a clear build'}.`)
      : join(line([low(s.genre), mood, tempo].filter(Boolean).join(', ')), t(s.inst) && `Instruments: ${low(s.inst)}.`, none ? 'Instrumental, no vocals.' : t(s.voice) && `Vocals: ${low(s.voice)}.`, line(s.build));
    const name = t(s.title), lang = s.lang || 'English';
    text = `Make ${none ? 'a piece of music without singing' : 'a song'}${name ? ` called "${name.replace(/["“”]/g, '')}"` : ''}, ${mini ? 'at most ' : ''}${secs} seconds long.\n\nStyle. Use this text as it is, with every detail, even if it is long. Only translate what is not in English:\n${desc}\n\n`
      + (none ? 'Leave the lyrics out.' : s.sing === 'own' ? `Lyrics in ${lang} (${CODES[lang]}). Use them word for word:\n${String(s.lyrics || '').trim()}`
        : `Write the lyrics in ${lang} (${CODES[lang]}) about this: ${line(s.about)} ${s.size === 'full' ? 'Two verses, a chorus after each, and a bridge, at most 20 lines.' : 'One verse and one chorus, at most 8 lines.'}`);
    if (desc.length > most) warn.push(`The style is ${desc.length} characters. It is cut at ${most}, so make it shorter.`);
    else if (!mini && desc.length > 512) warn.push(`The style is ${desc.length} characters. The maker of ACE-Step says at most 512, so shorten it if you can.`);
    if (s.sing === 'own' && String(s.lyrics || '').trim().length > LIMIT.lyrics) warn.push(`The lyrics are ${String(s.lyrics).trim().length} characters. Oakbloom takes at most ${LIMIT.lyrics}.`);
    if (mini && !none && lang !== 'English' && lang !== 'Chinese') warn.push(`MiniMax is made mostly for English and Chinese. For ${lang}, ACE-Step is the better choice.`);
    if (parseInt(s.seconds, 10) && +s.seconds !== secs) warn.push(`The length becomes ${secs} seconds, which is the ${+s.seconds > secs ? 'most' : 'least'} this model makes.`);
  }
  return { text, desc, miss, warn: warn[0] || '' };
}

// ---------- the form beside the chat ----------
const TABS = [['photo', 'Picture'], ['video', 'Video'], ['music', 'Music']];
// Asked for under "More choices", so that the form starts short.
const LATER = { photo: ['view', 'colours', 'words', 'spot', 'shape'], video: ['light', 'camera', 'voice', 'shape', 'sharp'], music: ['title', 'prod', 'build', 'start', 'verse', 'chorus', 'end', 'seconds'] };
const S = {}, had = {};                 // what is written in each form, and what stood there before it was emptied or an example was chosen
let tab = 'photo', more = false, models = {}, noteBox = null, goButton = null;
const modelOf = id => Object.values(G).flatMap(g => g.models).find(m => m.id === id), examplesOf = k => G[k].examples.filter(e => k === 'photo' || e[1].model === S[k].model);
// Which models are here, and which video and music model is in use: the chat can't choose another, so the form is made for that one.
async function load() {
  const lists = await Promise.all(['/api/pictures', '/api/music'].map(u => getJson(u).then(r => r.models, () => []))), all = lists.flat();
  models = Object.fromEntries(all.map(m => [m.id, m]));
  const used = { photo: 'zimage', video: (all.find(m => m.video && m.installed && m.inUse) || {}).id || 'ltx', music: (lists[1].find(m => m.installed && m.inUse) || {}).id || 'ace' };
  for (const k of Object.keys(G)) {
    if (!S[k]) S[k] = { ...G[k].empty, ...G[k].examples.find(e => e[1].model === used[k])[1] };
    else if (k !== 'photo') S[k].model = used[k];
  }
}
// klein makes new pictures too when it is the only one here.
const madeBy = s => (s.model === 'zimage' && !(models.zimage || {}).installed && (models.klein || {}).installed ? 'klein' : s.model);
// From send to finished answer: making it, and about 40 seconds for the chat model to leave the card, come back and answer (72 s for a picture of 29 s).
const CHAT = 40;
function timeOf(k, s) {
  const m = models[madeBy(s)] || {}, secs = k === 'music' ? songLength(s) : +s.seconds || 5, say = (n, here) => `Takes ${k === 'music' && s.model === 'minimax' ? 'at most ' : ''}about ${n + CHAT < 100 ? 'a minute' : picTime(n + CHAT)}${here ? '' : ' on a graphics card with 12 GB'}.`;
  if (k === 'photo') { const here = s.model === 'klein' ? m.editSeconds : m.seconds; return m.typical || here ? say(here || m.typical, here) : ''; }
  if (k === 'music') { const r = m.speed && m.speed.of >= secs / 2 && m.speed.ratio; return r ? say(r * secs, true) : say(s.model === 'minimax' ? secs * 3.2 + 20 : 20); }
  const here = secs > 5 ? ((m.longSeconds || []).find(x => x[0] === secs) || [])[1] : s.sharp ? m.sharpSeconds : m.seconds;
  return say(here || (secs > 5 ? secs * 60 : s.model === 'wan' ? (s.sharp ? 1560 : 550) : s.sharp ? 500 : 215), here);
}
function drawFoot() {
  const s = S[tab], r = build(tab, s), id = madeBy(s), here = (models[id] || {}).installed;
  noteBox.textContent = !here ? `${modelOf(id).name} is not downloaded yet.` : r.miss || r.warn || (s.model === 'klein' && !pending.some(p => p.kind === 'image') ? 'Add your picture with + before you send.' : timeOf(tab, s));
  noteBox.classList.toggle('warn-text', !!here && !r.miss && !!r.warn);
  goButton.textContent = here ? 'Put in the message box' : 'Download it in Setup'; goButton.disabled = !!here && !!r.miss;
  goButton.onclick = here ? () => toMessage(r.text) : () => openSetup('pictures');
}
// Written as if typed, so that Ctrl+Z brings back what stood in the message box.
function toMessage(text) {
  const i = $('input'); if (innerWidth < 1000) closePanel();   // the form lies over the chat there
  i.focus(); i.select(); if (!document.execCommand('insertText', false, text)) { i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); }
  i.setSelectionRange(0, 0); i.scrollTop = 0;
}
const listed = (v, c) => `, ${t(v)}, `.includes(`, ${c}, `);
const add = (v, c) => (t(v) ? `${t(v)}, ${c}` : c), drop = (v, c) => `, ${t(v)}, `.replace(`, ${c}, `, ', ').replace(/^, |, $/g, '');
function field(f, redraw) {
  const s = S[tab], w = el('div', 'gd-f'), id = `gd-${f.k}`, lab = el(f.seg ? 'div' : 'label', 'gd-lab', f.label);
  w.append(lab); if (f.seg) lab.id = `${id}-l`; else lab.htmlFor = id;
  if (f.seg) {
    const g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-labelledby', lab.id); g.style.gridTemplateColumns = `repeat(${f.seg.length}, 1fr)`;
    for (const [v, name] of f.seg) { const on = String(s[f.k] || '') === v, b = button(name, on ? 'on' : '', () => { s[f.k] = v; redraw(b.id); }); b.id = `${id}-${v || 'no'}`; b.setAttribute('aria-pressed', String(on)); g.append(b); }
    w.append(g); return w;
  }
  const x = el(f.select ? 'select' : f.rows ? 'textarea' : 'input', 'pd-input'); x.id = id; if (f.rows) x.rows = f.rows; if (f.num) x.inputMode = 'numeric'; if (!f.select) x.autocomplete = 'off';
  if (f.hint) { const h = el('div', 'quiet small gd-hint', f.hint); h.id = `${id}-h`; x.setAttribute('aria-describedby', h.id); w.append(h); }
  for (const o of f.select || []) x.append(new Option(o)); x.value = s[f.k] || ''; w.append(x);
  const chips = el('div', 'gd-chips'), isOn = c => (f.one ? t(s[f.k]) === c : listed(s[f.k], c));
  const mark = () => { for (const b of chips.children) if (!b.dataset.part) { const on = isOn(b.textContent); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } };
  x.addEventListener('input', () => { s[f.k] = x.value; delete had[tab]; mark(); drawFoot(); });
  x.addEventListener('change', () => { if (f.k === 'words' || f.k === 'speech') redraw(); });     // where the words stand, and who speaks, are asked for then
  for (const c of f.chips || []) chips.append(button(c, 'lib-kind', () => { x.value = s[f.k] = f.one ? (isOn(c) ? '' : c) : (isOn(c) ? drop : add)(s[f.k], c); delete had[tab]; mark(); drawFoot(); }));
  for (const c of f.parts || []) { const b = button(`Add ${c}`, 'lib-kind', () => { const was = x.value.trimEnd(); x.value = s[f.k] = `${was}${was ? '\n\n' : ''}${c}\n`; delete had[tab]; x.focus(); drawFoot(); }); b.dataset.part = c; chips.append(b); }
  if (chips.children.length) w.append(chips); mark();
  return w;
}
function draw(box) {
  const g = G[tab], s = S[tab]; box.textContent = '';
  const body = el('div', 'gd-body'), redraw = id => { const at = body.scrollTop; draw(box); box.querySelector('.gd-body').scrollTop = at; if (id && $(id)) $(id).focus(); };
  const swap = v => { had[tab] = s; S[tab] = v; draw(box); };
  const head = el('div', 'gd-head'), tabs = el('div', 'seg'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'What to make');
  for (const [k, name] of TABS) { const b = button(name, k === tab ? 'on' : '', () => { tab = k; more = false; draw(box); $(`gd-tab-${k}`).focus(); }); b.id = `gd-tab-${k}`; b.setAttribute('aria-pressed', String(k === tab)); tabs.append(b); }
  const from = el('select'); from.setAttribute('aria-label', 'Start from an example'); from.append(new Option('Start from an example…', ''), ...examplesOf(tab).map((e, i) => new Option(e[0], i)));
  from.addEventListener('change', () => { const e = examplesOf(tab)[from.value]; if (e) swap({ ...g.empty, ...e[1] }); });
  const clear = had[tab] ? button('Undo', 'link-btn', () => { const was = had[tab]; delete had[tab]; S[tab] = { ...was, ...(tab === 'photo' ? {} : { model: s.model }) }; draw(box); }) : button('Empty the form', 'link-btn', () => swap({ ...g.empty, model: s.model }));
  const by = button(`Made with ${modelOf(madeBy(s)).name}`, 'link-btn gd-by', () => openSetup('pictures')); by.title = 'See the models in Setup';
  const row = el('div', 'gd-row'); row.append(from, clear, el('span', 'grow'), by); head.append(tabs, row);
  const all = g.fields(s).filter(f => f.k !== 'model' || tab === 'photo'), later = all.filter(f => LATER[tab].includes(f.k));
  for (const f of all) if (!later.includes(f)) body.append(field(f, redraw));
  if (later.length) {
    const d = el('details', 'gd-more'); d.open = more; d.append(el('summary', null, 'More choices')); d.addEventListener('toggle', () => { more = d.open; });
    for (const f of later) d.append(field(f, redraw)); body.append(d);
  }
  const foot = el('div', 'gd-foot'); noteBox = el('span', 'quiet small gd-note'); noteBox.setAttribute('role', 'status'); goButton = button('', 'btn-main', () => {});
  foot.append(noteBox, goButton); box.append(head, body, foot); drawFoot();
}
async function open(kind) {
  await load(); if (kind) tab = kind;
  leaveSetup(); leavePanel();
  const pane = $('panel'), box = el('div', 'gd'); $('panel-title').textContent = 'Fill in a form'; $('panel-reload').hidden = $('panel-back').hidden = true;
  pane.dataset.mode = 'guide'; pane.dataset.file = ''; $('panel-body').textContent = ''; $('panel-body').append(box); pane.hidden = false; document.body.classList.add('with-panel');
  draw(box); $(`gd-tab-${tab}`).focus();
}

// ---------- "How to use it" on a model's card in Setup ----------
const kindOf = id => Object.keys(G).find(k => G[k].models.some(m => m.id === id));
function tipsOf(id) {
  const m = modelOf(id), kv = el('div', 'kv gd-kv'), list = el('ul', 'gd-tips');
  for (const [a, b] of [['Good at', m.good], ['Less good at', m.weak]]) kv.append(el('span', 'k', a), el('span', null, b));
  for (const [x, by, who] of G[kindOf(id)].tips) if (who.split(' ').includes(id)) { const li = el('li', null, `${x} `); li.append(el('span', 'quiet small', by ? `From the maker of ${by}` : 'From our own tests')); list.append(li); }
  return [kv, el('h4', null, 'Tips'), list];
}
function print(id) {
  const m = modelOf(id), k = kindOf(id), e = G[k].examples.find(x => x[1].model === id), page = el('div', 'gd-paper');
  page.append(el('h1', null, `How to use ${m.name} in Oakbloom`), ...tipsOf(id));
  if (e) page.append(el('h4', null, 'An example to copy'), el('pre', null, build(k, { ...G[k].empty, ...e[1] }).text));
  printPaper(page, `How to use ${m.name}`);
}
function how(id) {
  const was = document.activeElement, back = el('div', 'dialog-back'), d = el('div', 'dialog'), h = el('div', 'dialog-head'), acts = el('div', 'pd-actions'), title = el('h3', null, `How to use ${modelOf(id).name}`);
  const shut = () => { back.remove(); document.removeEventListener('keydown', key, true); if (was && was.isConnected) was.focus(); }, key = e => { if (e.key === 'Escape') { e.stopPropagation(); shut(); } };
  title.id = 'gd-title'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', title.id);
  h.append(title, button('Close', 'pv-btn', shut));
  const go = button('Fill in a form', 'btn-main', async () => { shut(); await open(kindOf(id)); if (tab === 'photo' && S.photo.model !== id) $(`gd-model-${id}`).click(); });
  acts.append(button('Print or save as PDF', 'btn-quiet', () => print(id)), el('span', 'grow'), go);
  d.append(h, ...tipsOf(id), acts); back.append(d); back.addEventListener('click', e => { if (e.target === back) shut(); });
  document.addEventListener('keydown', key, true); document.body.append(back); go.focus();
}
$('guide-item').querySelector('.ti-ico').replaceWith(lineIcon('page', 'ti-ico', 15));
new MutationObserver(() => { if ($('panel').dataset.mode === 'guide') drawFoot(); }).observe($('attachments'), { childList: true });   // a picture was added or taken away
$('guide-item').addEventListener('click', () => { $('tools').click(); open(); });
return { open, how, build, G, LIMIT };
})();
