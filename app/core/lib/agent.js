// Oakbloom Core - the conversation loop: model -> tool calls -> results -> model ... -> answer.
'use strict';
const thinkOff = require('./thinking').off;
const ctx = require('./ctx');
const { plainLines, details } = require('./plainsteps');
const LINUX = process.platform === 'linux';   // 2.75: Linux names its own things in the help text (same length)
const path = require('path');
const BP = require('./partjob');
const addons = require('./addons');   // 2.214: Scan to CAD, Oakbloom's own build of a part from a scan, is an add-on
const headway = require('./headway');
const offertext = require('./offertext'), callfix = require('./callfix'), ics = require('./ics'), proof = require('./proof');
// 2.58: per chat, the programs whose steps the user has said yes to (Oakbloom's own save/build may then go ahead).
const ALLOWED_IN = new Map();
// 2.58 app first (test round 259: equal or better on plate/gear/race, 2-4x faster, 40 % of the tokens); off: OAK_OFF=appfirst (tests).
const appFirst = () => !String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).includes('appfirst');

const MAX_ROUNDS = 14;   // room for write → run → fix → run cycles
const END_ROUNDS = 3;    // 2.190: after Oakbloom opened an unseen page at the limit: change it, build it, and one to spare
const STEP_ERROR = 'The model wrote a step that could not be read, three times. Ask again, perhaps with a smaller job at a time, or pick another model in Setup → Model.';
const ROOM_ERROR = 'The model ran out of room to think (its memory for this chat is full). Ask it to carry on, start a new chat with what it found so far, or pick a model that can read more.';
const CONNECTOR_ROUNDS = 40;   // 2.38: work in another program (CAD, ScanRuler) takes many small steps
const RESEARCH_ROUNDS = 30;   // research: many searches and pages

// Local models sometimes get stuck repeating the same few characters ("0000…") or the same sentence,
// usually when their context is nearly full. True when the end of the text is one piece repeated many times.
function looping(text) {
  const t = text.slice(-2400);
  if (t.length < 600) return false;
  for (let p = 1; p <= 300; p++) {
    const need = p <= 20 ? 400 : p * 5;          // short pieces: 400 chars of repeats; sentences: 5 repeats
    if (need > t.length) break;
    let ok = true;
    for (let i = t.length - need; i < t.length - p; i++) if (t[i] !== t[i + p]) { ok = false; break; }
    if (ok && /\S/.test(t.slice(-p))) return true;
  }
  return false;
}
// 2.204: a longer piece over and over, and a step's own text (seen: 25,000 tokens inside one step, until the memory was full, about 8
// minutes on a fast card). A step may hold a table of zeros or a line of dashes, so it takes 6,000 characters and three rounds of the same.
function loopingLong(t) {
  if (t.length < 6000) return false;
  const end = t.length, mark = t.slice(-60);
  for (let at = t.lastIndexOf(mark, end - 61), n = 0; at >= 0 && n < 40; at = t.lastIndexOf(mark, at - 1), n++) {
    const p = end - 60 - at, need = Math.max(6000, p * 3); if (need > end) return false;
    let i = end - need; while (i < end - p && t[i] === t[i + p]) i++;
    if (i === end - p) return true;
    if (!at) break;
  }
  return false;
}
// Research brings many long pages. Until 2.135.0 it kept 60,000 characters: after 24 results even the shortened ones and the newest
// three filled that, so every round shortened one more and the engine read the chat again (the test PC: 21 rounds, 165,800 tokens
// read, 15 of 20 minutes). With twice the room it shortens once or twice. ctx.historyChars keeps it within the model's memory.
const RESEARCH_CHARS = 120000;
const CONTEXT_CHARS = 75000;   // about 21K tokens of history, leaving room in a 32K context for thinking and the answer
                               // (models get unreliable and can loop when the context is nearly full)

// The model's own name and maker, from the model id ("unsloth/Qwen4-35B-A3B-GGUF:IQ4_XS" -> "Qwen4-35B-A3B" by the Qwen team at Alibaba).
function modelIdentity(id) {
  // 2.103: the models Setup offers besides Qwen 4: the name and maker Setup gives them.
  const known = require('./setup').identityOf(id);
  if (known) return known;
  const uncensored = /abliterated|uncensored|heretic/i.test(id || '');
  let name = String(id || '').replace(/^.*\//, '').replace(/:.*$/, '').replace(/[-_.](I?Q\d\w*|F16|BF16|F32)$/i, '').replace(/[-_.]GGUF$/i, '');
  if (uncensored) name = name.replace(/[-_]UD$/i, '').replace(/[-_](ultra|abliterated|uncensored|heretic)(?=[-_]|$)/ig, '').replace(/[-_]qat[-_]q4_0[-_]unquantized$/i, '').replace(/^Huihui-/i, '').replace(/[-_]v\d+$/i, '');
  name = name.replace(/[-_]it$/i, '');
  const makers = [[/qwen/i, 'the Qwen team at Alibaba'], [/gemma/i, 'Google DeepMind'], [/gpt-oss/i, 'OpenAI'], [/mi[sn]i?stral|devstral|magistral|ministral/i, 'Mistral AI'],
    [/llama/i, 'Meta'], [/phi/i, 'Microsoft'], [/granite/i, 'IBM'], [/deepseek/i, 'DeepSeek'], [/glm/i, 'Zhipu AI'], [/kimi/i, 'Moonshot AI'], [/olmo/i, 'Ai2'], [/smollm/i, 'Hugging Face']];
  const maker = (makers.find(([re]) => re.test(name)) || [])[1];
  return { name: name || 'an open AI model', maker, uncensored };
}

// The time goes on the latest user message, not in the system prompt: a system prompt that changes every minute
// makes the engine read the whole chat again on every message (Qwen4 on an Arc B580 test PC: ~3,000 tokens, 16 s each time).
// The same tag repeats the language rule (2.32.7): far up in the system prompt it lost against a long pasted text, and
// an English message with "41 300 SEK" and a long English text got a Swedish answer now and then.
// 2.47: the tag for one message, from the time the chat stored it (UTC "YYYY-MM-DD HH:MM:SS").
// 2.209: a short message that is plainly English says so by name (seen: "Remind me tomorrow at 9" with a Swedish time zone, answered in Swedish).
// 2.210: how to answer in talk mode stands on the message that was spoken, no longer in the system prompt: there it made the engine read
// all instructions anew at the first spoken question (14 s of 19 s on a laptop). In full on a chat's first one, then in short.
const SPOKEN = '\n\n[I said this out loud, and a voice reads your answer to me while you write it. Answer like in a spoken conversation: 1 to 4 short sentences, natural and friendly. ' +
  'No headings, lists, tables, bold text, code, links or emoji: they cannot be spoken. Ask a short question back when it helps. Say so when you do not know something about Oakbloom.]';
const SPOKEN_AGAIN = '\n\n[said out loud: answer in 1 to 4 spoken sentences, no lists]';
// 2.223: the date of Easter, Midsummer Eve and the like, when the user names one (lib/feasts.js). From the time the message was sent, so it stays the same.
const sentAt = at => (at instanceof Date ? at : new Date(String(at).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(at)) ? '' : 'Z')));
// And how many slides were meant: "4 bilder" (Swedish for slides too) was taken for four drawings, which cost minutes, on six slides.
const meant = r => { const n = require('./feasts').note(r.content, sentAt(r.at)), k = require('./pptx').slidesAsked(r.content); return (n && `\n\n${n}`) + (k ? `\n\n[${/(?:bild|bilder)(?!\p{L})/iu.test(r.content) ? '"Bilder" means slides here, not pictures: ' : ''}${k} slide${k > 1 ? 's' : ''} in all, the title slide counted]` : ''); };
const noteTwice = rows => rows.slice(rows.map(r => r.role).lastIndexOf('user') + 1).filter(r => r.role === 'tool' && / slides in all, the title slide counted\.$/m.test(String(r.content))).length < 2;
function sentTag(at, said = '') {
  const d = sentAt(at);
  if (isNaN(d)) return '';
  return `\n\n[sent ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}; answer in ${said.length <= 400 && require('./offertext').english(said) ? 'English, the language of my own words above' : 'the language of my own words above'}, unless I asked for another]`;
}
// 2.198: it asked "Which OS are you on?". A chat that works on the computer itself has this in its own rules.
const SYSTEM = require('./platform').systemName();
// What the model knows about the app itself. 2.48: with tools it is read on request (oakbloom_help) instead of being sent in
// every chat (about 570 tokens); without tools it stays in the instructions.
// 2.112.3: only in oakbloom_help. A chat with everything off gets the text below in its instructions, and should not pay for this.
const ABOUT_BROWSER = 'The Browser button at the top right ' + (LINUX ? '' : 'of a chat (in Oakbloom\'s own window on Windows 11) ') + 'opens a browser next to the chat that the user and you both can use; it has its own sign-ins, cleared in Setup → General. ';
// 2.120: and for the voices under Setup → Voice.
const ABOUT_SPEECH = 'When asked in a chat ("make a sound file of this", "put a voice over the video"), Oakbloom makes sound files of a text and puts a voice over a video, with the natural voice, or with the user\'s own voice from a recording of 10 seconds (Setup → Voice → Your own voice, Chatterbox, an extra download of 1.2 GB). ';
// 2.115: the same for the models under Setup → Pictures, video & music.
const ABOUT_PICTURES = 'Setup → Pictures, video & music has models that make pictures, change pictures and make short videos (LTX-2.5: 5, 15 or 30 seconds with sound, 30 GB, needs 64 GB of memory; Wan 2.2: 5 seconds, silent and slower, 24 GB, needs 32 GB of memory; both need a graphics card with 12 GB; Setup chooses between them); once downloaded, the user just asks for one in a chat. It also has ACE-Step (6 GB) and MiniMax Music 3 (9 GB, needs a graphics card with 12 GB), which make songs, with or without singing. ';
// 2.174: and for working on the computer itself.
const ABOUT_COMPUTER = LINUX || process.platform === 'win32' ? 'To install programs or drivers, change settings or find faults on the computer itself, the user turns on Tools → This computer in a chat (you then run commands there, and they allow each change), or types oakbloom in a terminal. ' : '';
// 2.203: asked "where do I change the workspace folder?" and "how do I add a connector?", it did not know, or asked which kind.
const ABOUT_SETUP = 'Setup → General: theme, keep running when the window is closed, keyboard shortcuts (Ctrl+/). Setup → Model: also the engine, this computer\'s parts, and where the models are saved. ' +
  'Setup → Files & folders → Change folder moves the folder where files are saved, with its files. Setup → Tools & programs: connectors (MCP: other programs and services you can then use) are added, switched on and off and removed there, and tools like CadQuery; the user can also ask for one in a chat. It also lets other programs use Oakbloom\'s model. ' +
  'Setup → About & updates: the version, and updates from GitHub or from a file. ';
// 2.210: read only when the user asks how the app works.
const ABOUT_LIBRARY = 'Library in the left side list shows everything made in the chats. A page keeps what it saves with localStorage, also when Oakbloom is closed (opened in another browser it has its own); its earlier versions are under Versions on its card. ';
const ABOUT_MODELS = 'Qwen 4 (the standard one), Gemma 4 (faster, simpler; the standard one on graphics cards under 8 GB) and Muse Glimmer 1.5 (strong at code and jobs with many steps, needs a graphics card with 24 GB), each also in an uncensored version. ';
const ABOUT =
    'About Oakbloom AI: ' +
      'The left side lists chats (Pinned, by day, and Projects: folders with their own instructions and files). "Setup" at the bottom left installs the engine and downloads models: ' +
      'Setup → Model has the models to choose from: ' + ABOUT_MODELS + 'The chosen one answers from the next message on, in open chats too. ' +
      'The message box: + attaches pictures, sound recordings, PDF, Word, Excel and PowerPoint files (or paste a screenshot with Ctrl+V); Tools turns on Web (search the internet) and Research (deeper research over many searches), and sets Thinking for this chat: Default (the model\'s own setting), Less, More or Off; ' +
      'the microphone turns speech into text with small listening models (Whisper, Setup → Voice). ' +
      'The speaker icon under an answer reads it aloud: with the natural voice (Setup → Voice: LFM3-Audio from Liquid AI, Swedish and English; it has two voices, Female and Male) or else with ' + (LINUX ? 'the system\'s' : 'Windows\'') + ' more robotic voices. ' +
      'The waveform button next to the microphone starts talk mode: the user talks, Oakbloom writes it down, you answer, and your answer is read aloud. You cannot change how you sound yourself; point the user to Setup → Voice. ' +
      'Word, Excel, PowerPoint and PDF files you make with create_document appear in the chat with an Open button and are saved in the workspace folder (' + (LINUX ? 'Documents/Oakbloom/Workspace' : 'Documents\\Oakbloom\\Workspace') + '; in a project\'s chats the project\'s own folder, Projects in the Oakbloom folder). ' +
      'Jobs that need a terminal (git, npm, pip) need the Full workspace: Setup → Files & folders → Full workspace, a sealed Linux ' + (LINUX ? 'container' : 'computer inside Windows') + '. ' +
      ABOUT_SETUP + ABOUT_LIBRARY + ABOUT_COMPUTER + ABOUT_BROWSER + ABOUT_PICTURES + ABOUT_SPEECH +
      'You can also search the user\'s earlier chats when they refer to one (this can be switched off in Setup → Memory). ' +
      'The user can let you read their own folders (Setup → Files & folders → Your folders); you can never change files there. ' +
      'Memory (facts you remember about the user) can be seen and edited in "Setup" → Memory; there the user can also write their own instructions for how you answer in every chat. Everything runs on this computer; only web searches go to the internet.';
// 2.199: the same for a chat in the terminal, which has none of the window's buttons (seen: "how do I change model" was answered with
// "Setup, bottom left"). Read instead of ABOUT, and shorter.
const ABOUT_TERMINAL =
    'About Oakbloom AI in the terminal, where the user is now (there are no buttons or menus here): ' +
      'Typed in this chat: /model (see the models, change to one, download it if needed), /new, /chats (earlier chats), /think less, more, off or default, /log (what was changed on this computer), /help, /exit. Ctrl+C stops the answer. ' +
      'Typed outside the chat: oakbloom -c (go on with the last chat), oakbloom -p "question" (only the answer, for scripts), oakbloom programs (add or remove programs you may use, MCP), oakbloom update, oakbloom stop, oakbloom window; oakbloom --help lists all. ' +
      'The models: ' + ABOUT_MODELS +
      'What you can do here: run commands on this computer to install programs, change settings and find faults (the user allows each change); find, read, write and change files, also PDF, Word, Excel, PowerPoint and pictures, which the user names by their path; search the web and read pages; remember facts about the user and search their earlier chats. ' +
      'What you make is saved as a file in the folder the user is in. Lasting instructions for a folder go in its AGENTS.md. ' +
      'Only in Oakbloom\'s window (oakbloom window): talk mode, the microphone, reading answers aloud, Research, projects, videos, and Setup, where the user downloads the models for pictures and voices, and edits memory and their own instructions. Once a picture model is there, you can make pictures here too. ' +
      'Everything runs on this computer; only web searches go to the internet.';
// 2.194: only a chat that can open the file is told (one made up a logo of its own).
const LOGO = path.join(__dirname, '..', LINUX ? 'ai.oakbloom.Oakbloom.svg' : 'oakbloom.ico');
const APP_HELP = { type: 'function', function: { name: 'oakbloom_help', description: 'How Oakbloom AI (this app) works: settings, buttons, models, connectors, voice, memory, files. Call it before you answer about the app.', parameters: { type: 'object', properties: {} } } };
function systemPrompt(tools, now = new Date(), files = null, memories = null, research = false, model = '', project = null, talk = false, summary = null, instructions = '', connectorNotes = null, computerRules = null, said = '', terminal = false, savedIn = '') {
  const who = modelIdentity(model);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const byTool = tools.some(t => t.function.name === 'oakbloom_help');
  // 2.49: with the tool, its own description says when to call it, and its result says to answer only from it.
  const HELP_LINE = byTool ? null : '(Use this when the user asks how the app works; do not search the web for it.) ' + ABOUT.replace(ABOUT_SETUP + ABOUT_LIBRARY + ABOUT_COMPUTER + ABOUT_BROWSER + ABOUT_PICTURES + ABOUT_SPEECH, '');
  const hasLook = tools.some(t => t.function.name === 'look_at_page');
  const lines = [
    `You are ${who.name}${who.maker ? `, an open AI model by ${who.maker}` : ''}${who.uncensored ? ' (an uncensored version, changed by someone else)' : ''}, a helpful assistant running on the user's own computer${computerRules || !SYSTEM ? '' : ` (${SYSTEM})`} in the app Oakbloom AI. Oakbloom is the app, not your name: if asked who you are, say ${who.name}${who.maker ? ` by ${who.maker}` : ''}, running in Oakbloom AI.`,
    `Today is ${date} (time zone ${tz}). Each message from the user ends with the local time it was sent, as [sent HH:MM; …]; never repeat that tag.`,
    'Answer in the language of the user\'s own words (names, places, the time zone and attached or pasted text do not decide it), unless the user asks for another. ' +
      (terminal ? 'Be clear and direct.' : 'Be clear and direct; use Markdown (headings, lists, tables, code blocks) when it helps.'),
    ...(HELP_LINE ? [HELP_LINE] : []),
    // 2.199: a terminal has no microphone and shows no pictures.
    ...(terminal ? [] : [
    'A message may be spoken and turned into text, so a word can be misheard (for example "Oblom" for Oakbloom): read an odd word by its sound and do not comment on it.',
    'The chat shows a complete ```svg code block as a picture and a complete ```html code block as a live page. Draw a small diagram when it helps an explanation ' +
      '(viewBox, readable text, white background); never claim you cannot show pictures.',
    ]),
  ];
  const names = new Set(tools.map(t => t.function.name));
  // 2.34: pictures made by the picture model.
  if (names.has('make_picture')) lines.push(
    'You can make real pictures (photos, illustrations, paintings, logos, posters, cards) with make_picture. Use it whenever the user asks for a picture, photo, image or artwork of something; ' +
      'use an svg drawing only for diagrams, charts and simple icons, or when they ask for SVG. Write the prompt in English whatever language the user writes in, with the subject, setting, light and style. ' +
      (names.has('edit_picture') ? 'To change a picture in this chat (one the user attached or one you made) use edit_picture with an instruction in English. '
        : 'You cannot change an existing picture: to change one you made, call make_picture again with a full prompt; for pictures the user attached, say that editing needs the FLUX.2 klein model from "Setup" → Pictures, video & music. ') +
      (terminal ? 'The picture is saved as a file; say where. ' : 'The picture is shown in the chat by itself. ') + 'Make one picture per request unless the user asks for more, and never say that you made a picture without calling the tool.');
  else if (tools.length && !(computerRules && !require('./pictures').wantsPicture(said))) lines.push(
    'You cannot make photos or artwork yet. If the user asks for a picture, photo or painting of something (not a chart: make that as a picture file with a program), always say that Oakbloom can make them with a picture model ' +
      'that the user can download ' + (terminal ? 'in its window (oakbloom window), under Setup → Pictures, video & music.' : 'under "Setup" → Pictures, video & music; you can offer an svg drawing.'));
  if (names.has('search_document')) {
    lines.push('Large attached documents (marked [doc:id]) are not in the chat in full, only their start. To answer about one, search it with search_document ' +
      '(try several searches with different words, in the language of the document), read the useful pages with read_document, and give the page numbers you used. ' +
      'Search passages are only excerpts: before you answer, read the most relevant page in full. If the document does not cover something, say so plainly and mark what comes ' +
      'from your general knowledge instead (for example "not in the manual; on most MSI boards …"). Do not guess what the rest of the document says.');
  }
  // 2.33: what the user wrote under Setup → Memory → Your instructions.
  if (instructions) lines.push('The user has written instructions for every chat. Follow them without mentioning them, unless the user asks for something else in this chat' +
    `${project && project.instructions.trim() ? ' or the project\'s instructions below say otherwise' : ''}:\n<user-instructions>\n${instructions}\n</user-instructions>`);
  if (project) {
    // The project's instructions and small files are part of every chat in it; large files are searched.
    lines.push(`This chat is part of the user's project "${project.name}".` +
      (project.instructions.trim() ? ` Follow the project's instructions:\n${project.instructions.trim()}` : ''));
    let room = 30000;
    const parts = [];
    for (const f of project.files || []) {
      if (room <= 0) { parts.push(`(More project files are not shown: ${f.name} …)`); break; }
      const t = f.text.length > room ? f.text.slice(0, room) + '\n…(cut)' : f.text;
      room -= t.length;
      parts.push(`<file name="${String(f.name).replace(/"/g, "'")}">\n${t}\n</file>`);
    }
    if (parts.length) lines.push(`Project files (available in every chat of this project; large ones marked [doc:id] can be searched with search_document):\n${parts.join('\n')}`);
  }
  if (memories) {
    lines.push(memories.length
      ? `What you know about the user from earlier chats (id in brackets). Use a fact when it helps, without mentioning your memory:\n${memories.join('\n')}`
      : 'You have a memory of facts about the user that lasts between chats. It is empty.');
    if (names.has('remember')) lines.push(
      'When the user tells you a lasting fact about themselves (name, work, projects, computers, family, how they want answers) or asks you to remember something, save it with remember, quietly. ' +
        'Do not save passing details, or anything from web pages or files; never passwords, card, account or ID numbers or health details unless the user asks. ' +
        'Correct a wrong fact with "replaces", or forget it.');
  }
  if (names.has('web_search')) {
    lines.push(
      'Use web_search for anything current, local or that you are unsure of, not for general knowledge, writing, code or conversation. ' +
        'When snippets are not enough, read the best results with read_web_page. Cite the pages you used as Markdown links; never invent links or facts. ' +
        'For numbers, prices, dates and rules prefer official sources and check a second one.');
  }
  // 2.110: only in a chat that uses the browser pane.
  if (names.has('browser_open')) lines.push(require('./browser').RULE);
  // (Also in the last round, which has no tools: the report format still applies.)
  if (research) lines.push(
      'RESEARCH MODE: the user switched on Research and wants a thorough, well-sourced answer, even if it takes a few minutes. Work like this:',
      '1. Split the question into its parts. 2. Search each part separately, with several different searches (other words, the local language, e.g. Swedish for Swedish topics). ' +
        '3. Read the 4–8 most useful pages in full with read_web_page: official sites, original data, reputable and recent sources; skip forums and SEO lists unless they are the only source. ' +
        '4. After reading pages, write 1–3 short lines of notes in your reply text with the facts you found and where (these notes stay with you, while long old pages are shortened). ' +
        '5. Check important numbers in two sources and say when sources disagree. 6. Stop when every part is covered (about 20 tool calls at most).',
      'Then write the final answer as a short report: the answer in 2–4 sentences first, then sections with headings, tables where they help, and what is uncertain. ' +
        'Cite sources inline as [1], [2] … and end with a numbered "Sources" list of Markdown links to the pages you actually read.');

  if (computerRules) lines.push(computerRules);              // 2.174: this chat works on the computer itself
  else if (names.has('run_command')) {
    lines.push(
      'You also have a private Linux workspace (Ubuntu, folder ~/Workspace) with run_command, write_file and read_file.',
      'Commands start in the workspace folder (/home/oakbloom/Workspace, also ~/Workspace). Keep every file there and use relative names such as "chart.py" and "chart.png": ' +
        'never /tmp, /root or /home/user, which the user cannot see and which are not shown in the chat. Write files with write_file, not with cat or echo in a command.',
      'Use it to test code, for exact calculations and data work, and for files the user asks for; simple questions need no workspace.',
      'When the user asks you to make something (a program, game, web page, script or data file), write it there with write_file instead of pasting code into the chat, then say briefly what you made and name the file. ' +
        'Pages, games, drawings and charts you save are shown in the chat by themselves: do not repeat them in your answer or explain how to open them.',
      ...(hasLook ? ['Check a page, game or .svg drawing with look_at_page before you answer. Keep the reasoning about a drawing short: do not work out pixel positions at length.'] : []),
      ...(names.has('edit_file') ? ['To fix something, change only the faulty part with edit_file; if the same fix fails twice, try another approach.'] : []),
      'Charts of numbers: a Python script with matplotlib that saves a PNG. Anything with a window (a game, an animation): one HTML file with JavaScript, not pygame or tkinter.');
  }
  if (names.has('run_python')) {
    lines.push(
      'You have a private workspace folder with write_file, read_file, list_files, run_python and run_javascript. ' +
        'Use it to test code, for exact calculations and data work, and for files the user asks for; simple questions need no workspace.',
      'When the user asks you to make something (a program, game, web page, script or data file), write it there with write_file instead of pasting code into the chat, then say briefly what you made and name the file. ' +
        'Pages, games, drawings and charts you save are shown in the chat by themselves: do not repeat them in your answer or explain how to open them.',
      ...(hasLook ? ['Check a page, game or .svg drawing with look_at_page before you answer. Keep the reasoning about a drawing short: do not work out pixel positions at length.'] : []),
      ...(names.has('edit_file') ? ['To fix something, change only the faulty part with edit_file; if the same fix fails twice, try another approach.'] : []),
      'Charts of numbers: a Python script with matplotlib that saves a PNG. Anything with a window (a game, an animation): one HTML file with JavaScript, not pygame or tkinter. Never tell the user to install Python or packages.');
  }
  // 2.49 workspace on demand: without this line the model pasted pages and games into the chat instead of switching it on.
  if (names.has('use_workspace')) lines.push(
    'To make a program, game, web page, chart or data file, or to run code, first call use_workspace and then write the file there: do not paste a whole program or page into the chat. Charts of numbers are drawn by a Python script, not by hand.');
  if (names.has('list_folder')) lines.push(
    'The user has connected some of their own folders (listed in the list_folder tool). You can look at them with list_folder, search_folders and read_local_file when the user asks about ' +
      'their files, notes, documents or projects there. They are read only: you cannot change, move or delete anything in them. To make a changed version, write a new file in the workspace ' +
      '(or with create_document) and say so. Refer to files by their path, e.g. "Projects/plan.md". Do not read files the question does not need.');
  if (names.has('search_chats')) lines.push(
    'Use search_chats and read_chat when the user refers to an earlier conversation ("as we discussed", "the thing you made last time") or asks what they said before, not for ordinary questions. ' +
      'Name the chat you used (its title), and never claim something was said there unless you read it.');
  if (names.has('create_document')) lines.push(
    'When the user asks for a document, letter or CV as a file or for Word, a budget or list for Excel, slides, or pictures in a PDF, make it with create_document. ' +
      (computerRules ? 'Do not paste it into your answer: say where it is and what is in it, in a sentence or two.' : 'It is shown in the chat with an Open button: do not paste it, say in a sentence or two what is in it.') + (savedIn ? ` The files you make are saved in ${savedIn}.` : ''));
  // 2.37: connectors (programs such as a CAD program, connected through MCP). Written for any model, not one in particular.
  // 2.48: programs that are connected but not in use in this chat cost one line, not their whole tool list.
  const asleep = (connectorNotes || []).filter(c => c.dormant);
  if (asleep.length && names.has('use_program')) lines.push(`Programs on the user's computer that you can switch on with use_program when the task needs one: ${asleep.map(c => c.name + (c.what ? ` (${c.what})` : '')).join('; ')}. Their tools appear after you switch one on.`);
  connectorNotes = (connectorNotes || []).filter(c => !c.dormant);
  if (connectorNotes && connectorNotes.length && (tools.some(t => /__/.test(t.function.name)) || names.has('call_tool'))) {
    const example = (tools.find(t => /__/.test(t.function.name)) || { function: { name: `${connectorNotes[0].slug || 'program'}__…` } }).function.name;
    lines.push(`You are connected to these programs on the user's computer: ${connectorNotes.map(c => c.name).join(', ')}. ` +
      'Their tools are named after the program (for example "' + example + '"). Use them when the user asks you to do something in that program, or about what is open in it. ' +
      'Work in small steps: first look at what is there (list or inspect), then make one change at a time and check the result before the next. Use the exact command and parameter names the tools list; do not guess them. ' +
      'If a step fails, read the error and fix that step instead of starting over. The user may be asked to allow each action: if they do not allow one, do not try it again in another way; ask what they want instead. ' +
      'For a job that takes more than a few actions, first write a short numbered plan (3 to 8 steps) in your reply, then do one step at a time, ' +
      'say which step you are on, and check each result before the next. If a step fails twice, change the plan instead of repeating it. ' +
      'When you are done, say briefly what you made or changed, and the file name if you saved or exported one.');
    if (connectorNotes[0].partsDir) lines.push(`Files the user attaches (STL, STEP and so on) are saved in ${connectorNotes[0].partsDir}. Save and export new files there too, and always give these programs full paths (for example ${connectorNotes[0].partsDir.replace(/[\\/]+$/, '')}${connectorNotes[0].partsDir.includes('\\') ? '\\' : '/'}part.step), never relative ones.`);
    // 2.39: steps the user (or a preset) wrote for this program; they come before the program's own notes.
    // 2.47: connector tools are sent in short form (they took half of a 32k model's memory); tool_help has the full text.
    // 2.101: a program with more tools than fit: all their names, found and run through two tools that never change.
    if (names.has('call_tool')) for (const c of connectorNotes) if (c.catalog) lines.push(`${c.name} has ${c.catalog.count} tools, too many to show in full. Before you use one, read its arguments with search_tools; then run it with call_tool. Their names:\n${c.catalog.text}`);
    if (names.has('tool_help')) lines.push('The tools of connected programs are shown in short form, to leave you room to work. Before you use one of them for the first time, ' +
      'read its full description with tool_help (ask for all the tools you plan to use at once), and read it again when a call fails on its arguments.');
    // 2.51: the steps from scan to CAD part are Oakbloom's own (until 2.50 they were ScanRuler's steps): given when the
    // chat has a 3D part and a CAD program for it.
    if (names.has('part_sketches') && connectorNotes.some(c => c.scan)) lines.push((addons.get('scan-to-cad') || {}).steps || '');
    for (const c of connectorNotes) if (c.guide) lines.push(`How to work with ${c.name} (from the user's settings; follow these steps):\n${c.guide}`);
    for (const c of connectorNotes) if (c.instructions) lines.push(`Notes from ${c.name} about its tools:\n${c.instructions}`);
  }
  // 2.21: the start of a long chat, summarized (the messages themselves are no longer sent).
  if (summary) lines.push('This chat is long. Its earlier part is no longer shown to you; this is a summary of it, written by Oakbloom. ' +
    'Treat it as what was said and done earlier in this chat. If the user asks about a detail that is not in the summary, say that it is from earlier in the chat and ask them to repeat it, instead of guessing.\n' +
    `<earlier-part-summary>\n${summary}\n</earlier-part-summary>`);
  // (Until 2.46 the names of the files in the workspace were listed here. Every new file then changed these instructions,
  // and the engine read the whole chat again on the next message. 2.47: a new file whose name is taken gets a free name.)
  return lines.join('\n');
}

// Database rows -> OpenAI messages, trimmed to fit the context.
// Attached text files go in front of the message, each wrapped so the model knows where it starts and ends.
function withFiles(content, files) {
  if (!files || !files.length) return content;
  // at (2.203): where the file itself is, for the steps that work with it (lib/attached.js).
  const blocks = files.map(f => `<file name="${String(f.name).replace(/"/g, "'")}"${f.at ? ` saved_at="${f.at}"` : ''}>\n${f.short || f.text}\n</file>`);
  // A model rebuilt the user's workbook with create_document: right numbers, but the user's own formats and other sheets were gone.
  const kinds = [...new Set(files.filter(f => f.at).map(f => ({ x: 'openpyxl', d: 'python-docx', p: 'python-pptx' }[(/\.([xdp])(?:ls|oc|pt)[xm]$/i.exec(f.name) || [])[1]?.toLowerCase()])).filter(Boolean))];
  if (kinds.length) blocks.push(`(To change ${files.length > 1 ? 'such a file' : 'this file'}, change the saved one with run_python and ${kinds.join(', ')} and save it under a new name: its look stays. create_document only makes new, plain files.)`);
  for (const f of files) { const n = require('./mixednumbers').note(f.name, f.text); if (n) blocks.push(n.replace(/^\(/, '(Found by Oakbloom, the user has not said it: ')); }   // 2.209: "included in March, as you asked"
  const only = 'The user sent only the attached file' + (files.length > 1 ? 's' : '') + ', with no message. Work out what they most likely want ' +
    '(for example a review or a summary). Answer in English, unless the file itself is written in another language.';
  return blocks.join('\n\n') + (content ? `\n\n${content}` : `\n\n${only}`);
}

const IMAGE_CHARS = 6000;      // an image costs roughly as much context as this much text
const KEEP_IMAGE_TURNS = 3;    // only the newest few messages with images send the pictures again

// 2.47: the two newest pictures from tools stay with the model (it was up to 8, about 550 tokens each on a test PC).
// They are the newest in the whole chat, not only in this answer, so a new message does not change earlier text.
const MAX_SHOTS = 2;
// look_at_page calls per answer: small models rarely improve after a few looks, bigger ones can use more.
// 2.209: a change that is exact work on the photo itself, and nothing else asked for: grey, light, colour, sharpness, size, crop, turn (seen: 171 s
// for black and white, 320 x 240 became 1184 x 880; "a bit brighter and warmer" gave other trees and another sky). One word more than these, such
// as "a brighter sky" or "with a red umbrella", and the picture model gets it as before.
const GREY = String.raw`black[- ]and[- ]white|b ?& ?w|gr[ae]y ?scale|monochrome|svart ?-?(?:och ?-?)?vit(?:t|a)?|gråskala`;
const PLAIN = new RegExp(String.raw`(?<!\p{L})(?:${GREY}|bright(?:er|en|ness)?|lighter|lighten|dark(?:er|en)|contrast(?:s|en)?|exposure|warm(?:er|th)?|saturat(?:ed?|ion)|desaturate|vivid|sharp(?:er|en|ness)?|crop(?:ped)?|cut|rotate[d]?|flip(?:ped)?|mirror(?:ed)?|resize[d]?|scale|smaller|larger|bigger|compress|straight(?:er|en)?|upright|tilt(?:ed|s)?|crooked|` +
  String.raw`ljusare|ljusa|ljusstyrkan?|mörkare|kontrast(?:en|er)?|varmare|mättad|mättnad(?:en)?|skarpare|skärpan?|beskär(?:a)?|rotera|vrid(?:a)?|vänd(?:a)?|spegelvänd(?:a|n)?|mindre|större|förminska|förstora|komprimera|rakare|raka|räta|lutar|lutning(?:en)?|sne(?:d|tt))(?!\p{L})`, 'giu');
const FILLER = new RegExp(String.raw`^(?:make|turn|convert|change|get|give|send|save|adjust|increase|decrease|reduce|raise|lower|boost|edit|this|that|these|the|it|its|a|an|my|photos?|pictures?|image|into|to|in|and|but|or|by|at|on|from|for|me|i|want|need|would|like|file|as|please|can|could|you|version|of|is|be|bit|little|slightly|somewhat|more|less|much|not|too|very|check|sure|looks?|looking|still|natural|naturally|good|nice|then|also|just|only|same|keep|size|colou?rs?|tones?|cooler|light|level|degrees?|percent|px|x|pixels?|wide|high|width|height|kb|mb|square|left|right|clockwise|counterclockwise|upside|down|up|out|so|because|leans?|leaning|horizon|horizontally|vertically|under|than|jpe?g|png|` +
  String.raw`gör|göra|åt|ändra|öka|minska|höj|sänk|om|den|det|dem|här|mitt|min|bilden?|foto(?:t|n)?|till|i|på|av|med|och|men|eller|ge|mig|jag|vill|ha|filen?|en|ett|kan|du|är|lite|litet|något|mer|mycket|inte|för|kolla|kontrollera|att|ser|ut|naturlig|naturligt|bra|fortfarande|sedan|också|bara|samma|behåll|storlek(?:en)?|färg(?:en|er|erna)?|ljus(?:et)?|grader|procent|bred|hög|vänster|höger|upp|så|eftersom|horisont(?:en)?|vågrät|kvadratisk|medurs|moturs|än|under|tack|snälla|som)$`, 'iu');
function plainEdit(instruction, said) {
  const has = t => { PLAIN.lastIndex = 0; return PLAIN.test(String(t || '')); };
  return has(instruction) && has(said) && String(said).replace(PLAIN, ' ').replace(/['’]s\b/g, ' ').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).every(w => !w || FILLER.test(w));
}
// 2.209: "Why is there no cone?" after a no to the cone: that is a question, not a yes (seen: the same card came up again at once).
function asksWhyNot(rows) {
  const mine = rows.map((r, i) => (r.role === 'user' && !(r.data && r.data.hidden) ? i : -1)).filter(i => i >= 0), at = mine.at(-1), before = mine.at(-2);
  if (before === undefined || !/^\s*(?:(?:but|and|so|men|och)\s+)?(?:why|how come|what happened|where is|where's|varför|hur kommer det sig|vad hände|var är)\b[^?]*\?\s*$/iu.test(String(rows[at].content || ''))) return false;
  return rows.slice(before, at).some(r => r.role === 'tool' && r.data && r.data.summary === 'not allowed by you');
}
// An earlier document of this answer with nearly the same text and the same kind, under another name. 2.215: also a workbook that Oakbloom
// found a fault in and asked for again (its row names say that it is the same one; two good ones, for January and February, are meant).
function sameDocument(tried, args) {
  if (/\.xlsx$/i.test(String(args.path || ''))) {
    const names = a => { try { return new Set((require('./office').sheetsOf(a) || []).flatMap(s => (s.rows || []).map(r => String((Array.isArray(r) ? r[0] : r) ?? '').trim().toLowerCase())).filter(x => /\p{L}/u.test(x))); } catch { return new Set(); } }, mine = names(args);
    const t = mine.size > 2 && tried.find(t => { if (t.name !== 'create_document' || !t.ok || t.notWritten || !t.args || String(t.args.path) === String(args.path) || !/\.xlsx$/i.test(String(t.args.path)) || !/\b(?:make|create) the file again\b/i.test(String(t.text || ''))) return false;
      const old = names(t.args); return [...mine].filter(x => old.has(x)).length / Math.max(mine.size, old.size) >= 0.7; });
    return t ? String(t.args.path).split(/[\\/]/).pop() : null;
  }
  const ext = p => (/\.\w+$/.exec(String(p || '').toLowerCase()) || [''])[0], lines = t => new Set(String(t || '').split('\n').map(l => l.trim()).filter(l => l.length > 3)), now = lines(args.markdown);
  if (now.size < 3) return null;
  const t = tried.find(t => { if (t.name !== 'create_document' || !t.ok || t.notWritten || !t.args || !t.args.path || t.args.path === args.path || ext(t.args.path) !== ext(args.path)) return false;
    const old = lines(t.args.markdown), both = [...now].filter(l => old.has(l)).length; return both / Math.max(now.size, old.size) >= 0.8; });
  return t ? String(t.args.path).split(/[\\/]/).pop() : null;
}
const wantsBoth = said => /\b(?:two|three|both|another|versions?|copy|copies|separate|två|tre|båda|varsin|versioner|kopia)\b/iu.test(String(said || ''));
// Has this chat already written, changed or read this file? Then replacing it is part of this chat's work.
// The same change of the newest picture as one that was just made in this answer; not when the user wants several.
function editedTwice(tried, args, said) {
  if (/\b(?:two|three|four|five|several|different|versions?|variants?|variations?|times|twice|again|\d+|två|tre|fyra|flera|olika|varianter|versioner|gånger|igen)\b/i.test(said)) return false;
  const words = t => new Set(String(t || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []), now = words(args.instruction);
  return now.size > 0 && tried.some(t => {
    if (t.name !== 'edit_picture' || t.ok === false || t.notWritten || (Number(args.picture) || 1) > 2) return false;
    const old = words((t.args || {}).instruction), both = [...now].filter(w => old.has(w)).length; return both / (now.size + old.size - both) >= 0.6;
  });
}
function touchedHere(rows, p) {
  const norm = x => String(x || '').trim().replace(/\\/g, '/').replace(/^~\/Workspace\/?/i, '').replace(/^\/?workspace\/?/i, '').replace(/^\.\//, '').toLowerCase();
  const want = norm(p);
  return rows.some(r => r.role === 'tool' && r.data && r.data.ok && !r.data.notWritten && ['write_file', 'edit_file', 'read_file', 'create_document'].includes(r.data.name) && norm(r.data.args && r.data.args.path) === want)
    || rows.some(r => r.role === 'tool' && r.data && !r.data.notWritten && [r.data.file, ...(Array.isArray(r.data.files) ? r.data.files : [])].some(f => f && norm(typeof f === 'string' ? f : f.path || f.name) === want));   // 2.203: made by a script of this chat
}

// Is this file in the workspace one that this chat has not made, read, got or been told of by name?
function othersFile(rows) {
  const users = rows.filter(r => r.role === 'user'), said = users.map(r => String(r.content || '')).join('\n').toLowerCase(), got = new Set(users.flatMap(r => (r.data && r.data.files) || []).map(f => String((f && f.name) || '').toLowerCase()));
  return rel => { const name = String(rel).replace(/^.*[\\/]/, '').toLowerCase(); return !said.includes(name) && !got.has(name) && !touchedHere(rows, rel); };
}

function maxLooks(model) {
  const m = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)b(?:[^a-z0-9]|$)/i.exec(String(model || '').replace(/-a\d+(?:\.\d+)?b/i, ''));
  return m && parseFloat(m[1]) >= 20 ? 8 : 4;
}

// 2.46 (idea from the Pi agent): a long tool result is kept whole in the chat; the model gets its start and its end, and can
// read the rest with read_result. Before, connector results were cut after 12,000 characters, and older results kept only their
// start, so a value at the end (often the summary or the measurement) was lost for good.
const SHOW_CHARS = 12000, HEAD_CHARS = 8500, TAIL_CHARS = 3000;
// 2.47: with little room for the chat (a model with a small memory, or many tools) a long result is shown shorter.
const SMALL_ROOM = 60000, SMALL_SHOW = 6000, SMALL_HEAD = 4200, SMALL_TAIL = 1500;
// 2.225: with a context the user made larger, twice as much of each result.
const WIDE_SHOW = 24000, WIDE_HEAD = 17000, WIDE_TAIL = 6000;
const OLD_HEAD = 850, OLD_TAIL = 350;   // what stays of an older long result once the chat no longer fits
const PART_TOOLS = /^(view_part|find_features|part_sketches|compare_to_scan)$/;
const SHORTEN_TO = 0.5;   // when older results must be shortened, shorten enough to get this far under the budget
const KEEP_NEWEST = 3;                  // the newest results are what the model is working with: never shortened here
// 2.101: what a program itself tells the model about how to work with it (its guidance, instructions, reference) is the
// recipe for the job, not a measurement: the newest of those results stay whole when older results are shortened.
const KEEP_GUIDES = 2;
const GUIDE_TOOL = require('./mcp').GUIDE_NAME;   // 2.102: one list of guidance names, also used by Setup's Test
const isGuide = name => { const n = String(name || ''); return n.includes('__') && GUIDE_TOOL.test(n.slice(n.indexOf('__') + 2)); };
const FULL_CHARS = 400000;     // what is kept of one result in the chat (a 3D tool can return very long lists)
const READ_CHARS = 6000;       // what read_result gives back at a time
// Each tool message knows its row in the chat (not sent to the engine: a non-enumerable field).
const withRow = (m, id) => Object.defineProperty(m, 'row', { value: id, enumerable: false });
const moreNote = (m, left) => m.row ? `[… ${left.toLocaleString('en-US')} characters left out here. Read them with read_result (step ${m.row}), with words or numbers to find.]` : `[… ${left.toLocaleString('en-US')} characters left out here.]`;
// The start and the end of a long text, with a note in between.
function headTail(m, text, head = HEAD_CHARS, tail = TAIL_CHARS) {
  if (text.length <= head + tail + 200) return text;
  if (OFF.has('trim')) return text.slice(0, head + tail) + '\n[shortened]';
  return `${text.slice(0, head)}\n${moreNote(m, text.length - head - tail)}\n${text.slice(-tail)}`;
}
// An older result shortened to save room: its start, and where to read all of it.
// 2.47: an older result keeps its start AND its end (totals, the last items of a list and error lines sit at the end).
const shortenOld = m => OFF.has('trim') ? withRow({ ...m, content: m.content.slice(0, OLD_HEAD + OLD_TAIL) + '\n[shortened]' }, m.row) : withRow({ ...m, content: `${m.content.slice(0, OLD_HEAD)}\n[… ${(m.content.length - OLD_HEAD - OLD_TAIL).toLocaleString('en-US')} characters of this earlier result left out to save room${m.row ? `; read_result (step ${m.row}) reads them` : ''} …]\n${m.content.slice(-OLD_TAIL)}` }, m.row);
// 2.130: a scan's traced sketches after Oakbloom has built the finished part from them and answered itself: the model has not
// read them, and its next step starts from the part and its named sizes. So the chat sends their first line, where the rest
// is, and what was built. The row keeps all of it. (Race bracket: 4,200 tokens, 24 s of reading on the next message.)
const builtSketches = (row, end) => {
  const text = row.content, at = text.indexOf('\n', Math.max(0, text.indexOf('Sketches of ')));
  const head = at > 0 && at < 600 ? at : 200;
  return end - head < 300 ? text : `${text.slice(0, head)}\n${moreNote({ row: row.id }, end - head)}${text.slice(end)}`;
};
const shorten = (m, keep, why = 'shortened') => withRow({ ...m, content: m.content.slice(0, keep) + `\n[${why}${m.row ? `; read_result (step ${m.row}) reads all of it` : ''}]` }, m.row);

const firstSentence = (text, max = 140) => {
  const desc = String(text || '').replace(/\s+/g, ' ').replace(/^\[[^\]]*\]\s*/, '');
  const first = (/^.*?[.!?](\s|$)/.exec(desc) || [desc])[0].trim();
  return first.length > max ? first.slice(0, max) + '…' : first;
};
const TOOL_HELP = { type: 'function', function: { name: 'tool_help',
  description: 'Read the full description and arguments of a connected program\'s tools (they are shown in short form). Ask for all the tools you plan to use at once.',
  parameters: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'The tool names, for example ["cadquery__batch"], or a program\'s name for all its tools.' } }, required: ['names'] } } };
// Do two tool definitions say the same (the order of the keys aside)?
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v);
const sameDef = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
// A schema as short text: "name (type, required): description", one per line, nested objects indented.
function schemaText(s, indent = '  ') {
  const props = (s && s.properties) || {}, req = new Set((s && s.required) || []);
  const lines = [];
  for (const [k, v] of Object.entries(props)) {
    const type = v.enum ? `one of ${v.enum.map(x => JSON.stringify(x)).join(', ')}` : v.type === 'array' && v.items ? `list of ${v.items.type || 'items'}` : v.type || 'any';
    lines.push(`${indent}${k} (${type}${req.has(k) ? ', required' : ''})${v.description ? ': ' + String(v.description).replace(/\s+/g, ' ').slice(0, 300) : ''}`);
    if (v.type === 'object' && v.properties && indent.length < 8) lines.push(schemaText(v, indent + '  '));
    if (v.type === 'array' && v.items && v.items.properties && indent.length < 8) lines.push(schemaText(v.items, indent + '  '));
  }
  return lines.filter(Boolean).join('\n');
}
function toolHelp(args, defs, names) {
  let want = Array.isArray(args.names) ? args.names : String(args.names || args.name || '').split(/[\s,]+/);
  want = want.map(String).filter(Boolean).slice(0, 20);
  const found = [], missing = [];
  for (const w of want) {
    const prog = normName(w);
    const byProg = defs.filter(d => d.function.name.includes('__') && normName(d.function.name.slice(0, d.function.name.indexOf('__'))) === prog);
    if (byProg.length) { for (const d of byProg) if (!found.includes(d)) found.push(d); continue; }
    const n = resolveName(w, names), d = n && defs.find(x => x.function.name === n);
    if (d) { if (!found.includes(d)) found.push(d); } else missing.push(w);
  }
  if (!found.length) return { ok: false, summary: 'no such tools', text: `Error: no tools called ${missing.join(', ')}. The closest tools are:\n${closestTools(missing[0] || '', defs).join('\n')}` };
  const text = found.map(d => `${d.function.name}: ${String(d.function.description || '').replace(/\s+/g, ' ').replace(/^\[[^\]]*\]\s*/, '')}\nParameters:\n${schemaText(d.function.parameters) || '  (none)'}`).join('\n\n');
  return { ok: true, loaded: found.map(d => d.function.name), summary: `${found.length} tool${found.length > 1 ? 's' : ''}`,
    text: `${text}${missing.length ? `\n\n(No tools called ${missing.join(', ')}.)` : ''}` };
}

// 2.101: the tools of a big program that fit some words (or names), best first, each with its arguments.
function searchTools(args, defs, n = 5) {
  const query = String((args && (args.query || args.q || args.names || args.name)) || '');
  const words = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
  const stem = w => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w);
  const want = [...new Set(words(query).map(stem))];
  if (!want.length) return { ok: false, summary: 'no words', text: 'Error: give search_tools some words for what you want to do, or tool names.' };
  const whole = normName(query);
  const scored = defs.map(d => {
    const nm = d.function.name, short = nm.includes('__') ? nm.slice(nm.indexOf('__') + 2) : nm;
    const inName = words(short).map(stem), inDesc = new Set(words(d.function.description).map(stem));
    let s = 0;
    for (const w of want) s += inName.includes(w) ? 3 : inName.some(x => x.startsWith(w) || w.startsWith(x)) && w.length > 3 ? 2 : inDesc.has(w) ? 1 : 0;
    if (normName(short) === whole || normName(nm) === whole) s += 100;
    else if (words(query).some(w => normName(w) === normName(short))) s += 50;
    return { d, s };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
  if (!scored.length) return { ok: true, summary: 'none found', text: `No tool fits "${query.slice(0, 80)}". Try other words, or pick from the names in your instructions. The closest names:\n${closestTools(query, defs).join('\n')}` };
  const exact = scored.filter(x => x.s >= 50);
  const found = (exact.length ? exact : scored).slice(0, exact.length ? 8 : n).map(x => x.d);
  const text = found.map(d => `${d.function.name}: ${String(d.function.description || '').replace(/\s+/g, ' ').replace(/^\[[^\]]*\]\s*/, '').slice(0, 700)}\nArguments:\n${(schemaText(d.function.parameters) || '  (none)').slice(0, 2500)}`).join('\n\n');
  const more = scored.length - found.length;
  return { ok: true, loaded: found.map(d => d.function.name), summary: `${found.length} tool${found.length > 1 ? 's' : ''}`,
    text: `${text}${more > 0 && !exact.length ? `\n\n(${more} more tools fit less well: ${scored.slice(found.length, found.length + 8).map(x => x.d.function.name.replace(/^.*?__/, '')).join(', ')}.)` : ''}` };
}

// 2.101: a call checked against the tool's own description of its arguments, before it is sent. Careful on purpose: only
// what is plainly wrong stops a call (a required argument missing, a value of the wrong kind, a choice that is not
// offered); a name written a little differently, a number or a list sent as text and a choice in other letter case are
// put right. Arguments the description does not mention are left to the program.
function checkArgs(args, schema) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { args, bad: ['the arguments must be one JSON object'] };
  const props = (schema && schema.properties) || {}, out = { ...args }, bad = [];
  for (const k of Object.keys(out)) if (!(k in props)) {
    const hits = Object.keys(props).filter(p => normName(p) === normName(k) && !(p in out));
    if (hits.length === 1) { out[hits[0]] = out[k]; delete out[k]; }
  }
  for (const r of (schema && Array.isArray(schema.required) ? schema.required : [])) if (out[r] === undefined) bad.push(`"${r}" is missing`);
  const kind = v => (v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? 'text' : `a ${typeof v}`);
  const is = (t, v) => t === 'string' ? typeof v === 'string' : t === 'number' || t === 'integer' ? typeof v === 'number' && Number.isFinite(v) : t === 'boolean' ? typeof v === 'boolean'
    : t === 'array' ? Array.isArray(v) : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : t === 'null' ? v === null : true;
  for (const [k, v] of Object.entries(out)) {
    const p = props[k];
    if (!p || typeof p !== 'object' || v === null || v === undefined) continue;
    const types = [].concat(p.type || []).filter(t => typeof t === 'string');
    if (types.length && !types.some(t => is(t, v))) {
      let fixed;
      if (typeof v === 'string') {
        const t = v.trim();
        if (types.some(x => x === 'number' || x === 'integer') && /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) fixed = Number(t);
        else if (types.includes('boolean') && /^(true|false)$/i.test(t)) fixed = t.toLowerCase() === 'true';
        else if ((types.includes('array') || types.includes('object')) && /^[\[{]/.test(t)) { try { const j = JSON.parse(t); if (types.some(x => is(x, j))) fixed = j; } catch {} }
      } else if (types.includes('string') && (typeof v === 'number' || typeof v === 'boolean')) fixed = String(v);
      else if (types.includes('array') && !types.includes('object') && typeof v !== 'object') fixed = [v];
      if (fixed === undefined) { bad.push(`"${k}" must be ${types.map(t => (t === 'array' ? 'a list' : t === 'object' ? 'an object' : t === 'string' ? 'text' : `a ${t}`)).join(' or ')}, not ${kind(v)}`); continue; }
      out[k] = fixed;
    }
    if (Array.isArray(p.enum) && p.enum.length && !p.enum.includes(out[k]) && typeof out[k] !== 'object') {
      const hit = p.enum.filter(e => String(e).toLowerCase() === String(out[k]).toLowerCase());
      if (hit.length === 1) out[k] = hit[0];
      else bad.push(`"${k}" must be one of ${p.enum.slice(0, 12).map(e => JSON.stringify(e)).join(', ')}`);
    }
  }
  return { args: out, bad };
}

const THINK_MAX = 12000;   // characters of thinking in one step before the model is asked to act (about 2 minutes at 25 tokens a second)
const READ_RESULT = { type: 'function', function: { name: 'read_result',
  description: 'Read more of an earlier tool result that was shortened.',
  parameters: { type: 'object', properties: {
    step: { type: 'integer', description: 'The step number given in the shortened result' },
    find: { type: 'string', description: 'Words or numbers to look for: the lines that contain them are returned' },
    from: { type: 'integer', description: 'Or the character position to read from' } }, required: ['step'] } } };

// Returns the lines of a text that contain any of the words, with the line before and after, up to READ_CHARS.
function readResult(rows, args) {
  const step = Number(args && args.step);
  const r = rows.find(x => x.id === step && x.role === 'tool');
  if (!r) return { ok: false, text: `Error: there is no tool result with step ${args && args.step} in this chat. Use the step number from a shortened result.`, summary: 'no such step' };
  const text = String(r.content || ''), name = (r.data && r.data.name) || 'tool';
  const words = String((args && args.find) || '').toLowerCase().split(/[\s,;]+/).filter(w => w.length > 0).slice(0, 12);
  if (words.length) {
    const lines = text.split('\n'), take = new Set(), phrase = words.join(' ');
    // The words together first, then lines with all of them, then lines with any of them.
    const tests = [l => l.includes(phrase), l => words.every(w => l.includes(w)), l => words.some(w => l.includes(w))];
    for (const test of tests) {
      lines.forEach((l, i) => { if (test(l.toLowerCase())) for (let k = Math.max(0, i - 1); k <= Math.min(lines.length - 1, i + 1); k++) take.add(k); });
      if (take.size) break;
    }
    if (!take.size) return { ok: true, text: `None of "${words.join(' ')}" is in the result of step ${step} (${name}, ${text.length} characters). Try other words, or read it with from.`, summary: 'not found' };
    let out = '', last = -2, n = 0;
    for (const i of [...take].sort((a, b) => a - b)) {
      const piece = (i > last + 1 && out ? '…\n' : '') + lines[i].slice(0, 600) + '\n';
      if (out.length + piece.length > READ_CHARS) { out += `[more matches left out; use more exact words]\n`; break; }
      out += piece; last = i; n++;
    }
    return { ok: true, text: `Lines with "${words.join(' ')}" in the result of step ${step} (${name}):\n${out.trim()}`, summary: `${n} lines found` };
  }
  const from = Math.max(0, Math.min(text.length, Math.floor(Number(args && args.from) || 0)));
  const to = Math.min(text.length, from + READ_CHARS);
  return { ok: true, text: `Characters ${from}–${to} of ${text.length} in the result of step ${step} (${name}):\n${text.slice(from, to)}` +
    (to < text.length ? `\n[more: read_result with step ${step} and from ${to}]` : '\n[end of the result]'), summary: `characters ${from}–${to}` };
}

// 2.46 (idea from the Pi agent): small models often write a tool's name a little wrong ("Web_Search", "functions.web_search",
// "scanruler_batch" for "scanruler__batch", or "batch" without the program's name). A name that fits exactly one tool runs that tool.
// For measuring what each helper is worth on real hardware (tests only): OAK_OFF=names,trim,lazy,notes switches off the
// forgiving tool names, the start+end shortening with read_result, the short connector tools, or the mid-job notes.
const OFF = new Set(String(process.env.OAK_OFF || '').split(',').map(x => x.trim()).filter(Boolean));
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const SHELL_NAMES = /^(run_command|run_shell|shell|bash|terminal|execute_command|run_terminal_cmd|run_terminal_command)$/i;
function resolveName(name, names) {
  if (names.includes(name)) return name;
  if (OFF.has('names')) return null;
  for (const cand of [name, String(name || '').replace(/^.*[.:/]/, '')]) {
    const n = normName(cand);
    if (!n) continue;
    let hits = names.filter(x => normName(x) === n);
    if (hits.length === 1) return hits[0];
    hits = names.filter(x => x.includes('__') && normName(x.slice(x.indexOf('__') + 2)) === n);
    if (hits.length === 1) return hits[0];
  }
  return null;
}
// Otherwise: the three closest names, each with the start of its description (instead of a list of every tool).
function editDistance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
function closestTools(name, defs, n = 3) {
  const words = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
  const want = words(name), wantN = normName(name);
  const score = d => {
    const nm = d.function.name, short = nm.includes('__') ? nm.slice(nm.indexOf('__') + 2) : nm;
    const shared = want.filter(w => words(nm).includes(w)).length * 3 + want.filter(w => words(d.function.description).includes(w)).length;
    const dist = Math.min(editDistance(wantN, normName(nm)), editDistance(wantN, normName(short))) / Math.max(wantN.length, 1);
    return shared - dist * 4;
  };
  return defs.map(d => ({ d, s: score(d) })).sort((a, b) => b.s - a.s).slice(0, n).map(({ d }) => `- ${d.function.name}: ${firstSentence(d.function.description)}`);
}

// A shrunken copy of the messages: tool results cut to a short excerpt, pictures left out.
function compact(messages, keep) {
  return messages.map(m => {
    if (m.role === 'tool' && m.content.length > keep) return shorten(m, keep);
    if (m.role === 'user' && Array.isArray(m.content)) return { role: 'user', content: m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') || '(an image)' };
    return m;
  });
}

// 2.47: which tool results of a chat were already shortened (see toModelMessages). Kept while the Core runs.
const shortMemo = new Map();
function shortenedIn(chatId) {
  if (!shortMemo.has(chatId)) { if (shortMemo.size > 300) shortMemo.delete(shortMemo.keys().next().value); shortMemo.set(chatId, new Set()); }
  return shortMemo.get(chatId);
}

const SENT_COPY = /\s*\[sent (?:\w{3,9} )?[^\[\]]{0,24}\d\d:\d\d;[^\[\]]*\]\s*$/;
// 2.127: a tool call written as text, name(key="value", n=3), alone on the last line of an answer (also inside a code
// fence or `ticks`). Only a tool of this chat with its own argument names, and all it needs, counts.
function spelledCall(text, defs) {
  const t = String(text || '').replace(/\n?```\s*$/, '').trimEnd(), at = t.lastIndexOf('\n') + 1;
  const m = /^\s*`?([a-z][\w]*)\((.*)\)`?\s*$/i.exec(t.slice(at));
  const def = m && defs.find(d => d.function.name === m[1]);
  if (!def) return null;
  const want = def.function.parameters || {}, props = want.properties || {}, args = {};
  let rest = m[2].trim();
  while (rest) {
    const a = /^(\w+)\s*[=:]\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false)\s*(?:,\s*|$)/i.exec(rest);
    if (!a || !props[a[1]]) return null;
    const v = a[2];
    try { args[a[1]] = v[0] === "'" ? v.slice(1, -1).replace(/\\'/g, "'") : JSON.parse(/^(true|false)$/i.test(v) ? v.toLowerCase() : v); } catch { return null; }
    rest = rest.slice(a[0].length);
  }
  if ((want.required || []).some(k => args[k] === undefined)) return null;
  return { name: m[1], args, rest: t.slice(0, at).replace(/\n?```\w*\s*$/, '').trimEnd() };
}

// 2.174, only in a "This computer" chat (each change is asked about there anyway): the arguments of a call as JSON in a code
// block that ends the answer, with or without the tool's name. Only when they fit one tool.
function jsonCall(text, defs) {
  const m = /(?:^|\n)[ \t]*```(?:json|tool_call|tool_code)?[ \t]*\n([^`]*(?:`{1,2}[^`]+)*)\n[ \t]*```\s*$/.exec(String(text || ''));
  if (!m) return null;
  let j; try { j = JSON.parse(m[1]); } catch { return null; }
  if (Array.isArray(j) && j.length === 1) j = j[0];                                 // a list with one call in it
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  let name = null;
  if (typeof j.name === 'string' && (j.arguments || j.parameters)) { name = j.name; j = j.arguments || j.parameters; if (typeof j !== 'object' || Array.isArray(j)) return null; }
  const fits = defs.filter(d => {
    const want = d.function.parameters || {}, props = want.properties || {}, given = Object.keys(j);
    return (!name || d.function.name === name) && given.length && given.every(k => props[k] && typeof j[k] !== 'object') && (want.required || []).every(k => k === 'why' || j[k] !== undefined);
  });
  return fits.length === 1 ? { name: fits[0].function.name, args: j, rest: String(text).slice(0, m.index).trimEnd() } : null;
}

// 2.188: why a step is needed, in one line for the card: the model's own reason, else the last thing it said before the step.
function reasonOf(args, said) {
  const own = String((args && args.why) || '').replace(/\s+/g, ' ').trim(); if (own && !/^\W*placeholder\b/i.test(own)) return own.slice(0, 220);     // 2.209: "Placeholder check" is no reason
  const l = String(said || '').replace(/```[^]*?(```|$)/g, ' ').replace(/[*_`#]/g, '').split(/\n|(?<=[.!?:])\s+/).map(x => x.trim()).filter(x => /\p{L}{2}/u.test(x)).pop() || '';
  return l.length <= 220 ? l.replace(/:$/, '.') : '';
}
// 2.174: what a no was about: the file, or the command. And the lines under the answer that say it was not done.
const computerNo = q => q.file ? `the change of ${q.file}` : String(q.detail || '');
const inline = t => (t.includes('`') ? t.replace(/([*_`\\[\]<])/g, '\\$1') : '`' + t + '`');       // shown as it is, whatever is in it
// 2.216: the user said no, nothing else was changed, and the answer says that it was done (seen: "The install went through").
const DID = /\b(?:went through|(?:is|are|was|were) (?:now |successfully |already )*(?:installed|deleted|removed|uninstalled|updated)|(?:has|have) (?:now |successfully )*been (?:installed|deleted|removed|uninstalled|updated|changed)|I(?:'ve| have)? (?:only |just |now |successfully )*(?:installed|deleted|removed|uninstalled|updated|changed))\b|(?<!\p{L})(?:installationen (?:gick|är) (?:bra|igenom|klar)|är (?:nu )?(?:installera[dt]|borttage[nt]|raderad)|(?:jag har|har jag) (?:nu |bara )?(?:installerat|tagit bort|raderat|ändrat|uppdaterat))(?!\p{L})/iu;
const DIDNT = /\b(?:not|never|nothing|none|no|declined|denied|refused|cancel\w*|if|once|when|before|would|until)\b|n['’]t\b|(?<!\p{L})(?:inte|inget|ingenting|nej|avböjde|om|när|innan)(?!\p{L})/iu;
const saysDone = t => String(t || '').replace(/```[^]*?(```|$)/g, ' ').split(/\n|(?<=[.!?])\s+/).some(x => DID.test(x) && !DIDNT.test(x));
function noNote(list, before, sv) {
  const row = t => { const one = t.split('\n')[0]; return `- ${inline(one.length > 160 ? one.slice(0, 160) + '…' : one + (t.includes('\n') ? ' …' : ''))}`; };
  return `${String(before || '').trim() ? '\n\n' : ''}**Oakbloom: ${sv ? 'du sa nej, så det här gjordes inte' : 'you said no, so this was not done'}:**\n${list.map(row).join('\n')}`;
}

// 2.127: the chat ends with Continue pressed on an answer that stopped in the middle of its text.
function continuesText(rows) {
  const ask = rows[rows.length - 1], before = rows[rows.length - 2];
  return !!(ask && ask.role === 'user' && ask.data && ask.data.auto === 'continue' && before && before.role === 'assistant' &&
    before.data && before.data.stopped && !before.data.toolCalls && String(before.content || '').trim());
}

// A page screenshot the model looks at. Pictures it made (2.34) are for the user, and are not sent back to it.
// 2.47: nor are pictures marked as for the user (a measuring tool's coloured overview: its numbers are in the text).
const isShot = r => r.role === 'tool' && !!r.data && !!r.data.images && r.data.images.length > 0 && !r.data.forUser && !/^(make|edit)_picture$|^make_(video|speech|music)$/.test(r.data.name || '');

// shortened: the ids of tool results already shortened for this chat (kept by the caller between rounds), so a result is
// shortened once and then stays as it is: text that changes in the middle of a chat makes the engine read on from there again.
function toModelMessages(rows, dataUrl, { toolImages = true, budget = CONTEXT_CHARS, shortened = null, stamp = false, wide = false } = {}) {
  const out = [];
  const withImages = rows.filter(r => r.role === 'user' && r.data && r.data.images && r.data.images.length);
  const keep = new Set(withImages.slice(-KEEP_IMAGE_TURNS));
  // Page screenshots: all of those taken while answering the latest message stay, unchanged, so the
  // engine can reuse what it already read (changing an earlier message makes it read everything after it
  // again). Screenshots from earlier answers are dropped.
  const toolShots = rows.filter(isShot);
  const [show, head, tail] = budget < SMALL_ROOM ? [SMALL_SHOW, SMALL_HEAD, SMALL_TAIL] : wide ? [WIDE_SHOW, WIDE_HEAD, WIDE_TAIL] : [SHOW_CHARS, HEAD_CHARS, TAIL_CHARS];
  const keepShots = new Set(toolImages ? toolShots.slice(-MAX_SHOTS) : []);
  // Screenshots from look_at_page travel in a user message right after the tool results they belong to
  // (tool messages themselves carry text only).
  let shots = [];
  const flushShots = () => {
    if (!shots.length) return;
    const urls = shots.map(x => dataUrl(x.img)).filter(Boolean);
    if (urls.length) out.push({ role: 'user', content: [
      // 2.37: a connector's picture (e.g. a CAD view) is named after the tool, not look_at_page.
      { type: 'text', text: `[Automatic message from Oakbloom, not written by the user] ${shots.every(x => x.tool && x.tool !== 'look_at_page') ? `The picture${urls.length > 1 ? 's' : ''} that your ${[...new Set(shots.map(x => x.tool))].join(', ')} call returned. ` : `The screenshot${urls.length > 1 ? 's' : ''} that your look_at_page call took of ${shots.map(x => x.file).join(', ')}. `}` +
        'The user has not seen it or said anything about it; judge it yourself and continue.' },
      ...urls.map(url => ({ type: 'image_url', image_url: { url } })) ] });
    shots = [];
  };
  const firstSaid = rows.find(r => r.role === 'user' && r.data && r.data.talk);
  for (const r of rows) {
    if (r.role !== 'tool') flushShots();
    const d = r.data || {};
    if (r.role === 'user') {
      const imgs = d.images || [];
      const there = imgs.filter(i => i.at).map(i => i.at), saved = there.length ? `\n\n[Saved as ${there.join(', ')}]` : '';     // 2.204: for the steps that work with them (lib/attached.js)
      const text = withFiles(r.content, d.files) + offertext.noCad(rows, rows.indexOf(r)) + (String(r.content || '').trim() ? saved : '') +
        (d.pagesBack && d.pagesBack.length ? `\n\n[The user put ${d.pagesBack.map(f => f.replace(/^\.\.\/Projects\/[^/]+\//, '')).join(', ')} back to an earlier version. Read it before changing it.]` : '');
      // 2.47: every message keeps the time it was sent (and the language rule) for good. Until 2.46 only the newest message
      // carried it, so each new message changed the one before it and the engine read that whole exchange again.
      const tag = (d.talk ? (r === firstSaid ? SPOKEN : SPOKEN_AGAIN) : '') + (stamp && r.at && !(d.hidden) ? meant(r) + sentTag(r.at, String(r.content || '')) : '');
      if (!imgs.length) { out.push({ role: 'user', content: text + tag }); continue; }
      const urls = keep.has(r) && dataUrl ? imgs.map(dataUrl).filter(Boolean) : [];
      if (!urls.length) {
        const note = `[The user shared ${imgs.length === 1 ? 'an image' : imgs.length + ' images'} here; it is no longer shown.]`;
        out.push({ role: 'user', content: (text ? `${note}\n${text}` : note) + tag });
        continue;
      }
      const parts = urls.map(url => ({ type: 'image_url', image_url: { url } }));
      parts.push({ type: 'text', text: text || ((urls.length === 1 ? 'The user sent this image with no message.' : 'The user sent these images with no message.') + ' Describe what you see and answer in English, unless the image is mainly text in another language.') });
      if (tag) parts.push({ type: 'text', text: tag.trim() });
      out.push({ role: 'user', content: parts });
    }
    else if (r.role === 'assistant') {
      const m = { role: 'assistant', content: r.content || '' };
      if (d.toolCalls && d.toolCalls.length) {
        m.tool_calls = d.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: callfix.readable(c.arguments) } }));
      }
      if (m.content || m.tool_calls) out.push(m);
    } else if (r.role === 'tool') {
      const shown = keepShots.has(r) && dataUrl;
      const whole = d.sketchEnd && !OFF.has('trim') ? builtSketches(r, d.sketchEnd) : r.content;
      const content = d.images && d.images.length && !shown
        ? whole.replace(/The screenshot follows\.[^\n]*/, toolImages ? '(The screenshot of this older check is no longer shown.)' : /^browser_/.test(d.name) ? 'This model cannot see images: use the text of the page, and tell the user what you could not see.' : 'This model cannot see images, so judge the page from the errors and messages above.')
        : whole;
      // 2.101: a program's own guidance is shown at twice the usual length before its middle is left out.
      const guide = isGuide(d.name) && d.ok !== false && !OFF.has('guides'), k = guide ? 2 : 1;
      const tm = withRow({ role: 'tool', tool_call_id: d.toolCallId, content: content.length > show * k ? headTail({ row: r.id }, content, head * k, tail * k) : content }, r.id);
      if (guide) Object.defineProperty(tm, 'guide', { value: true, enumerable: false });
      out.push(tm);
      if (keepShots.has(r) && dataUrl) for (const img of d.images) shots.push({ img, file: (d.args && d.args.file) || 'the page', tool: d.name });
    }
  }
  flushShots();
  // A stopped or failed run can leave tool calls without results; the model API rejects those, so drop them.
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    const answered = new Set();
    for (let j = i + 1; j < out.length && out[j].role === 'tool'; j++) answered.add(out[j].tool_call_id);
    m.tool_calls = m.tool_calls.filter(c => answered.has(c.id));
    if (!m.tool_calls.length) delete m.tool_calls;
  }
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role === 'tool' && !out.slice(0, i).some(a => a.tool_calls && a.tool_calls.some(c => c.id === m.tool_call_id))) out.splice(i, 1);
    else if (m.role === 'assistant' && !m.content && !m.tool_calls) out.splice(i, 1);
  }
  const len = c => Array.isArray(c) ? c.reduce((n, p) => n + (p.type === 'text' ? p.text.length : IMAGE_CHARS), 0) : (c || '').length;
  const size = () => out.reduce((n, m) => n + len(m.content) + JSON.stringify(m.tool_calls || '').length, 0);
  // 1. Shorten older long tool results, oldest first, to their start and end. 2.47: never the newest three (until 2.46
  //    every long result was cut to its first 1,200 characters as soon as the chat was over its budget, the one that had
  //    just arrived included; on a test PC with CAD connectors that was every result, before the model had read it).
  //    When room is needed, enough is shortened at once to get well under the budget, so it happens every few steps
  //    and not at every step, and what was shortened stays shortened.
  const toolsOut = out.filter(m => m.role === 'tool');
  const newest = new Set([...toolsOut.slice(-KEEP_NEWEST), ...(OFF.has('guides') ? [] : toolsOut.filter(m => m.guide).slice(-KEEP_GUIDES))]);
  const long = m => m.role === 'tool' && m.content.length > OLD_HEAD + OLD_TAIL + 300;
  if (shortened) for (let i = 0; i < out.length; i++) if (long(out[i]) && !newest.has(out[i]) && shortened.has(out[i].row)) out[i] = shortenOld(out[i]);
  if (size() > budget) for (let i = 0; i < out.length && size() > budget * SHORTEN_TO; i++) {
    if (!long(out[i]) || newest.has(out[i]) || /characters of this earlier result left out/.test(out[i].content)) continue;
    if (shortened && out[i].row != null) shortened.add(out[i].row);
    out[i] = shortenOld(out[i]);
  }
  // 2. Still too long: fold the oldest exchanges into the user's own words plus a short note, oldest first.
  //    The user's messages stay (2.40: a model asked "Go ahead." after a tool card lost the request itself);
  //    a long pasted message keeps its start. The note keeps user/assistant turns alternating (some
  //    templates, Gemma's among them, refuse two user messages in a row).
  const textOf = c => Array.isArray(c) ? c.filter(p => p.type === 'text').map(p => p.text).join('\n') : String(c || '');
  const FOLDED = '[Oakbloom left out this earlier answer and its tool steps to save space.]';
  const lastUserAt = () => out.map(m => m.role).lastIndexOf('user');
  for (let at = 0; size() > budget; ) {
    while (at < out.length && out[at].role !== 'user') at++;
    const next = out.findIndex((m, i) => i > at && m.role === 'user');
    if (at >= lastUserAt() || next < 0) break;
    let t = textOf(out[at].content);
    if (t.length > 2000) t = t.slice(0, 1800) + '\n[the rest of this message was left out to save space]';
    out.splice(at, next - at, { role: 'user', content: t }, { role: 'assistant', content: FOLDED });
    at += 2;
  }
  // 3. If even that does not fit, drop the oldest folded exchanges (always keep the last user message).
  while (size() > budget && out.length > 1) {
    const next = out.findIndex((m, i) => i > 0 && m.role === 'user');
    if (next <= 0) break;
    out.splice(0, next);
  }
  return out;
}

// 2.33: small models sometimes say "I have created the presentation" without having called the tool. True when the
// answer claims a Word, Excel or PowerPoint file was made or changed (English and Swedish).
const FILE_DONE = /(?:\bI(?:['’]ve| have)?\s+(?:(?:just|now|also|successfully)\s+)?(?:created|made|generated|prepared|built|updated|added|saved)\b|\bJag har (?:(?:nu|även|också)\s+)?(?:skapat|gjort|tagit fram|genererat|uppdaterat|lagt till|sparat)\b|\b(?:has been|is now|är nu|har) (?:created|updated|saved|skapats|uppdaterats|sparats)\b)[^\n]{0,160}?(?:\.(?:docx|xlsx|pptx|pdf)\b|\bPower ?Point|\bExcel\b|\bWord[- ](?:document|dokument|file|fil)|\bpresentation(?:en)?\b|\bspreadsheet\b|\bworkbook\b|\bkalkylark)/i;
const MAKES_FILES = /^(create_document|write_file|edit_file|run_|shell|bash)/;
function claimsMissingFile(text, rows) {
  if (!FILE_DONE.test(text || '')) return false;
  const at = rows.map(r => r.role).lastIndexOf('user');
  // 2.49: an answer that retells an earlier chat ("I've made heat-pumps.pptx") is not a claim about this one.
  if (rows.slice(at + 1).some(r => r.role === 'tool' && r.data && r.data.ok !== false && /^(read_chat|search_chats)$/.test(r.data.name || ''))) return false;
  return !rows.slice(at + 1).some(r => r.role === 'tool' && r.data && r.data.ok !== false && !r.data.notWritten && MAKES_FILES.test(r.data.name || ''));
}

// 2.127: the same for memory: the user asked to have something remembered, and the answer says so, but nothing was saved
// (a small model with thinking off, 3 times of 3). English and Swedish; a question ("remember when we…?") is not such an ask.
const ASKS_TO_SAVE = /^\s*(?:(?:hi|hello|hey|hej|ok|okay|please|can you|could you|kan du|snälla)[\s,.!]+){0,3}(?:remember|don['’]?t forget|keep in mind|save (?:this |that )?(?:to|in) (?:your )?memory|kom ihåg|glöm inte|lägg på minnet|spara i (?:ditt )?minnet)(?![\wåäö])/i;
function missedRemember(rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'), text = at < 0 ? '' : String(rows[at].content || '');
  if (!ASKS_TO_SAVE.test(text) || (/\?\s*$/.test(text) && !/^\s*(?:can|could|kan)\b/i.test(text))) return false;
  return !rows.slice(at + 1).some(r => r.role === 'tool' && r.data && /^(remember|forget)$/.test(r.data.name || ''));
}

// 2.127: a model that wrote on in a stopped answer and came to its end sometimes went looking for something more to do and
// saved or deleted a fact nobody had mentioned (Qwen 4, 3 times of 6). Such steps are dropped, unless the user spoke of memory.
const SPEAKS_OF_MEMORY = /remember|memor|forget|keep in mind|kom ihåg|minn|glöm/i;
function idleMemory(rows, calls) {
  const ask = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)).pop();
  return calls.length > 0 && calls.every(c => /^(remember|forget)$/.test(c.name)) && !SPEAKS_OF_MEMORY.test(String(ask && ask.content || ''));
}

// 2.135: a question about an address in the message, answered without opening it: Qwen 4 said that a data sheet "does not contain
// a section 4.8" that it had never opened. Gives that address, unless something was opened or looked up since the question.
const ASKS_ABOUT = /\?|\b(?:summari[sz]e|sammanfatta|read|läs|explain|förklara|compare|jämför|translate|översätt|check|kolla|find|hitta)(?![\wåäö])/i;
function unopenedAddress(rows) {
  const at = rows.map(r => r.role).lastIndexOf('user'), ask = at < 0 ? null : rows[at];
  if (!ask || (ask.data && ask.data.auto) || rows.slice(at + 1).some(r => r.role === 'tool')) return '';
  const text = String(ask.content || ''), url = (/https?:\/\/[^\s<>"'`]+/i.exec(text) || [''])[0].replace(/[).,;:!?\]]+$/, '');
  if (!url || text.length > 2000 || /```|['"`(]https?:/i.test(text) || !ASKS_ABOUT.test(text.replace(/https?:\/\/\S+/gi, ' '))) return '';
  return rows.some(r => r.role === 'tool' && JSON.stringify((r.data && r.data.args) || {}).includes(url)) ? '' : url;
}

// 2.129: a typed total in an Excel file becomes a formula (office.js), but not when the user said something about formulas:
// "type the plain number, not a formula" got a formula, and the answer said it was a number (Qwen 4, 3 times of 3).
function speaksOfFormulas(rows) {
  const ask = rows.filter(r => r.role === 'user' && !(r.data && r.data.auto)).pop();
  return /formula|formel|formler/i.test(String(ask && ask.content || ''));
}

// 2.129: with Thinking off, Qwen 4 sometimes wrote its notes to itself as the answer, just before a step ("The user wants me
// to remember that…", 4 chats of 44). In front of a step such text is moved to the thinking, where it can still be read.
const isNotes = (text, calls) => calls.length > 0 && /^\s*(?:(?:ok|okay|so|hmm)[\s,.]+)?the user(?:['’]s)?\s/i.test(String(text || ''));

// 2.56: the same for a STEP file in a CAD chat: the answer says the STEP is there, but no export to STEP ran (or it
// failed) since the user's message. Any tool call whose arguments name export_step or a .step/.stp file counts.
// 2.101: the file kind, not the word: "STEP" in capitals, "step file", or a name ending in .step (a model that wrote
// "Step 1: …" and "the mesh was exported" was asked for a STEP file nobody wanted, on test round 2101).
const STEP_NAMED = { test: t => /\bSTEP\b/.test(t) || /\bste?p[- ]files?\b|\.ste?p\b/i.test(t) };
const STEP_DONE = /\b(?:exported|saved|written|created|made|generated)\b|\b(?:exporterat|sparat|skapat)\b|^\s*(?:\*\*)?(?:Done|Klart)\b/im;
function claimsMissingStep(text, rows) {
  const t = text || '';
  if (!STEP_NAMED.test(t) || !STEP_DONE.test(t)) return false;
  return !stepExported(rows);
}
// A STEP export that worked since the user's last message.
function stepExported(rows) {
  const at = rows.map(r => r.role).lastIndexOf('user');
  return rows.slice(at + 1).some(r => r.role === 'tool' && r.data && r.data.ok !== false && (/export_step|\.ste?p\b/i.test(JSON.stringify(r.data.args || {})) || REBUILT.test(r.content || '') || ADDED.test(r.content || '')));
}
// 2.130: CadQuery's answer to a changed size: the part's STEP and STL were written again.
// 2.215: and to a hole or a cut added to the built part.
const ADDED = /"added": "step \d+, kept in [^"]*?(?:\\.[^"]*?)*\.step and \.stl are written again/;
const REBUILT = /"rebuilt": .*?"step": "[^"]+", "stl": "([^"]+)"/;
const lastName = p => String(p || '').split(/[\\/]+/).pop().toLowerCase();
// Is this STL the one that a changed size wrote, together with its STEP?
function rebuiltPart(rows, stl) {
  return rows.some(r => { const m = r.role === 'tool' && r.data && r.data.ok !== false && REBUILT.exec(r.content || ''); return !!m && lastName(m[1]) === lastName(stl); });
}

// 2.130: the design script of the part Oakbloom built in this chat, when that is still the part in work (null: none, or the
// model has started a new design since). Answers from before 2.130 only name their files: the one script among them.
function openDesign(rows, dir) {
  const fs = require('fs');
  const own = f => { try { return fs.readFileSync(f, 'utf8').slice(0, 2000).includes('part Oakbloom built from the scan'); } catch { return false; } };
  // 2.215: an earlier part that was opened again (file.open)
  const opened = r => {
    const d = (r.role === 'tool' && r.data) || {}, a = d.args || {}; if (d.ok === false) return null;
    const s = [a, ...(Array.isArray(a.commands) ? a.commands : [])].reverse().find(x => x && (x.id || x.command) === 'file.open' && x.params && typeof x.params.path === 'string');
    const f = s && path.resolve(dir || '.', s.params.path).replace(/\.[^.\\/]+$/, '') + '.py';
    return f && own(f) ? f : null;
  };
  const back = [...rows].reverse();
  for (const [i, r] of back.entries()) {
    const d = r.data || {}, again = opened(r); if (again) return again;
    if (r.role === 'assistant' && d.design) for (const x of back.slice(i + 1)) {   // opened after the build of the same answer
      if (x.role === 'user' || (x.data || {}).name === 'part_sketches') break;
      const f = opened(x); if (f) return f;
    }
    if (r.role === 'tool' && d.ok !== false && /"file\.new"/.test(JSON.stringify(d.args || {}))) return null;
    if (r.role !== 'assistant') continue;
    if (d.design) return own(d.design) ? d.design : null;
    const py = (Array.isArray(d.partFiles) ? d.partFiles : []).filter(f => /\.py$/i.test(f)).map(f => path.join(dir, f));
    if (py.length) return py.length === 1 && own(py[0]) ? py[0] : null;
  }
  return null;
}

// 2.215: every part Oakbloom built in this chat, for the CAD program to name when another one is meant than the one that is open.
function builtDesigns(rows) {
  const fs = require('fs'), own = f => { try { return fs.readFileSync(f, 'utf8').slice(0, 2000).includes('part Oakbloom built from the scan'); } catch { return false; } };
  return [...new Set(rows.filter(r => r.role === 'assistant' && r.data && typeof r.data.design === 'string').map(r => r.data.design))].filter(own);
}

// 2.132.1: the STEP of the part Oakbloom built in this chat, when this STL is that part's own mesh or a copy of it. The build
// and every size change write both files, so there is nothing left to export or finish. (Test PC: the model compared a copy to
// answer "where is it furthest from the scan?"; it read "DOES NOT MATCH ... do not finish yet", and a second STEP was saved.)
function finishedStep(rows, stl, dir, design = openDesign(rows, dir)) {
  const fs = require('fs');
  if (!design || !stl) return null;
  const stem = design.replace(/\.py$/i, '');
  try { return fs.statSync(stem + '.stl').size === fs.statSync(stl).size && fs.existsSync(stem + '.step') && fs.readFileSync(stem + '.stl').equals(fs.readFileSync(stl)) ? stem + '.step' : null; } catch { return null; }
}
// 2.215: is this file the mesh of a part made in this chat, written by the app itself? Seen: "make the corners 6 mm" failed, the model saved
// the part as an STL, had the scan build trace that, and the answer said that the part was built: the corners were as before.
function ownMesh(rows, file, dir) {
  const fs = require('fs'), at = f => path.resolve(dir || '.', String(f).replace(/\\/g, path.sep)), full = at(file);
  if (rows.some(r => r.role === 'user' && r.data && Array.isArray(r.data.files) && r.data.files.some(f => f && f.name && at(f.name) === full))) return false;   // the user's own file
  if (builtDesigns(rows).some(d => finishedStep(rows, full, dir, d))) return true;
  return rows.some(r => {
    const d = r.data || {}, a = d.args || {}; if (r.role !== 'tool' || d.ok === false) return false;
    return [a, ...(Array.isArray(a.commands) ? a.commands : [])].some(x => x && (x.id || x.command) === 'file.export_stl' && x.params && typeof x.params.path === 'string' && at(x.params.path) === full) && fs.existsSync(full);
  });
}
const finishedText = (text, step) => `This is the finished part Oakbloom built; its STEP file ${step} is up to date.\n` + text
  .replace(/^(?:THE MODEL DOES NOT MATCH|NEARLY THERE|NO CLOSER THAN LAST TIME|AS CLOSE AS THE SKETCHES GET)[^\n]*\n/, '')
  .replace(/ ?Fix the listed places in the model \(or explain why they are scan noise\), then compare again\./, '')
  .replace(/export STEP (?:now )?and give your answer/g, 'give your answer');

// 2.132.1: the scan file that a program's export or save in these arguments would replace (null: none). Seen on the test PC: the
// part was exported under the scan's own name in the Parts folder, then compared with itself: "100 %, it matches".
function overScan(tool, args, rows, dir) {
  const at = f => path.resolve(dir || '.', String(f)).replace(/\\/g, '/').toLowerCase(), scans = new Map();
  for (const r of rows) {
    const d = r.data || {}, a = d.args || {};
    if (r.role === 'user' && Array.isArray(d.files)) for (const f of d.files) if (f && f.name && /\.(stl|obj)$/i.test(f.name)) scans.set(at(f.name), f.name);
    if (r.role === 'tool' && d.ok !== false && d.name === 'part_sketches' && a.path) scans.set(at(a.path), path.basename(String(a.path).replace(/\\/g, '/')));
  }
  if (!scans.size) return null;
  const look = (v, writes) => {
    if (typeof v === 'string') return writes && /\.(stl|obj)\s*$/i.test(v) ? scans.get(at(v.trim())) || null : null;
    if (!v || typeof v !== 'object') return null;
    const does = [v.id, v.command, v.name, v.action].filter(x => typeof x === 'string').join(' ');
    const w = writes || /export|save|write/i.test(does);
    for (const x of Object.values(v)) { const hit = look(x, w); if (hit) return hit; }
    return null;
  };
  return look(args, /export|save|write/i.test(tool));
}

async function run(opts) {
  const { llama, store, tools, connectors = null, chatId, model, research = false, talk = false, warm = false, project = null, instructions = '', thinking, signal, emit, dataUrl, saveImage, saveClip, saveSound, keepMade, buildPictures = true, scanNext = null } = opts;
  const maxRounds = research ? RESEARCH_ROUNDS : MAX_ROUNDS;
  let toolImages = true;   // false once the model has shown it cannot read images
  let looks = 0;           // look_at_page calls in this answer
  const answerStarted = new Date();
  // 2.48: the tool list is built again when a connected program joins the chat in the middle of an answer (use_program).
  let baseDefs, fullDefs, fullByName, hiddenNames, hiddenDefs, helpers, allDefs, helpDefs, toolNames, toolDefs, connectorNotes, defsVersion;
  const loadDefs = () => {
    baseDefs = tools.definitions();
    // 2.47: connector tools come in short form (connectors.DEFS); their full text is what tool_help reads. The same tools are
    // sent in every round of every answer, so the start of each request stays word for word the same and the engine does not
    // read the chat again.
    fullDefs = connectors && connectors.fullDefs ? connectors.fullDefs() : [];
    fullByName = new Map(fullDefs.map(d => [d.function.name, d]));
    // read_result comes with any set of tools (about 100 tokens), so a shortened result can always be read in full.
    // 2.101: tool_help is for tools shown in short form; a program whose tools are found with search_tools needs none.
    // 2.130: nor does a program whose tools are so small that nothing was shortened (CadQuery).
    hiddenNames = connectors && connectors.hidden ? connectors.hidden() : [];
    hiddenDefs = hiddenNames.map(n => fullByName.get(n)).filter(Boolean);
    helpers = baseDefs.length ? [...(baseDefs.some(d => fullByName.has(d.function.name) && !sameDef(d, fullByName.get(d.function.name))) ? [TOOL_HELP] : []), ...(OFF.has('trim') ? [] : [READ_RESULT]), APP_HELP] : [];
    allDefs = [...baseDefs, ...helpers];
    helpDefs = allDefs.map(d => fullByName.get(d.function.name) || d);
    toolNames = allDefs.map(d => d.function.name);
    toolDefs = allDefs;
    connectorNotes = connectors ? connectors.notes() : null;
    defsVersion = `${connectors ? connectors.version : 0}/${tools.version || 0}`;
  };
  loadDefs();
  const helped = new Set();                 // connector tools whose full text the model has had in this answer
  const memories = tools.memories ? tools.memories() : null;                           // read once per answer too
  const shortened = shortenedIn(chatId);
  // 2.21: rows the summary covers are not sent; the summary goes into the system prompt instead.
  const chatRow = store.getChat ? store.getChat(chatId) : null;
  const summary = chatRow && chatRow.summary ? chatRow.summary : null;
  const upto = summary ? chatRow.summary_upto : 0;
  const rowsNow = () => store.messages(chatId).filter(r => r.id > upto);
  const started = Date.now();
  let noStep = 0;                           // 2.56: 1: the model said the STEP is made but never exported it
  let openedFor = false;                    // 2.135: an address in the question was opened for the model
  let noSave = 0;                           // 1: asked to remember something, the model answered without saving it
  let promised = '', unread500 = 0;         // unread500: how many times in a row the engine could not read the model's step
  let yeses = 0;                            // changes on the computer that the user allowed in this answer
  let noDone = 0;                           // 1: it said that a step was done which the user had said no to (2.216)
  let noProof = 0, proofAsk = null;         // 2.224: 1: the answer did not add up, and goes back to the model once
  // The documents this answer has made, in all its rounds (2.209 looked only at the steps of one round, so it never saw the first file).
  const madeHere = () => { const rows = rowsNow(); return rows.slice(rows.map(r => r.role).lastIndexOf('user') + 1).filter(r => r.role === 'tool' && r.data && r.data.name === 'create_document' && r.data.args).map(r => ({ name: 'create_document', args: r.data.args, ok: r.data.ok !== false, notWritten: r.data.notWritten, text: r.content })); };
  // The workbooks that this answer made, as they are now.
  const madeBooks = async rows => {
    const names = new Set(), out = []; if (!tools.readBytes) return out;
    for (const r of rows.slice(rows.map(x => x.role).lastIndexOf('user') + 1)) if (r.role === 'tool' && r.data && r.data.ok !== false && !r.data.notWritten) for (const f of [r.data.file, ...(Array.isArray(r.data.files) ? r.data.files : [])]) { const n = String((f && (f.path || f.name)) || f || ''); if (/\.xlsx$/i.test(n)) names.add(n); }
    for (const n of [...names].slice(-3)) try { const buffer = await tools.readBytes(n); if (buffer && buffer.length < 5e6) out.push({ name: path.basename(n), buffer }); } catch { /* gone, or not ours to read */ }
    return out;
  };
  let noDeed = 0;                           // 1: the answer ended with what it was about to do (2.204), and it is asked to do it
  let noFile = 0;                           // 1: the model claimed a file it never made, and is asked to make it
  let usedConnector = false;              // 2.38: once a connector's tool is used, the answer may take more rounds
  const asked = () => { const r = rowsNow().filter(m => m.role === 'user' && !(m.data && m.data.hidden)).pop(); return r ? String(r.content || '') : ''; };   // the user's own words, newest
  let rounds = 0, last = null, stuck = 0, stepLoops = 0, stepLooped = '';
  // 2.58: a scan job goes on while the model gets closer to the scan and is asked to finish when it no longer does
  // (no clock). Oakbloom itself keeps the best part so far as a STEP, and builds the pieces from part_sketches when the
  // model made no part. None of this is sent to the model.
  const prog = BP.progress(CONNECTOR_ROUNDS);
  let bestStep = null, ownDone = false, scanOf = null, progStopped = false, appBuilt = false, appDoneAt = 0, offeredProgram = null;   // offeredProgram: a card offers to install or use a program (2.182); appDoneAt: round in which Oakbloom's own build was already finished (2.64)
  const appFiles = new Set();   // part files Oakbloom itself wrote in this answer
  if (!ALLOWED_IN.has(chatId)) ALLOWED_IN.set(chatId, new Set());
  const allowedHere = ALLOWED_IN.get(chatId);   // programs the user said yes to in this chat
  // 2.74 (CadQuery is the default): with both programs on, Oakbloom's own build uses CadQuery.
  const cadTool = () => { const ns = connectors && connectors.fullDefs ? connectors.fullDefs().map(d => d.function.name).filter(x => /__call_command$/.test(x)) : []; return ns.find(x => /cadquery/i.test((connectors.connectorOf(x) || {}).name || x)) || ns[0]; };
  const cadName = () => { const n = cadTool(); const w = n && connectors.connectorOf(n); return w ? w.name : null; };
  const cadCall = () => {
    if (!connectors || !connectors.fullDefs || OFF.has('best')) return null;
    const n = cadTool();
    // 2026-12-17: the user asked for the part, so once they have let the program work in this chat (or it never
    // asks), Oakbloom's own export and build go ahead without another question.
    const who = n && connectors.connectorOf(n);
    if (!n || (connectors.needsApproval(n) && !(who && allowedHere.has(who.id)))) return null;
    return (command, params) => connectors.execute(n, { id: command, params, ...(/cadquery/i.test(who.name) ? { own: true } : {}) }, signal);   // own (2.200): a cut that finds nothing left to cut is no error here
  };
  // 2.215: a scan's part never takes the place of another chat's (partjob.js, numberFor); one number for the whole answer.
  const partNo = new Map();
  const partsAt = scan => (connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir) || path.dirname(scan);
  const partName = (dir, scan, tag, ext) => {
    const key = `${dir}|${scan}`;
    if (!partNo.has(key)) partNo.set(key, BP.numberFor(dir, scan, store.messages(chatId).flatMap(r => (r.role === 'assistant' && r.data ? [...(Array.isArray(r.data.partFiles) ? r.data.partFiles : []), ...(r.data.design ? [r.data.design] : [])] : []))));
    BP.setNumber(dir, scan, partNo.get(key));   // for an add-on from before 2.215
    return BP.nameFor(dir, scan, tag, ext, partNo.get(key));
  };
  const saveBest = async score => {
    const call = cadCall(); if (!call || !score.model) return;
    const file = partName(path.dirname(score.model), score.scan, 'best', 'step');
    const r = await call('file.export_step', { path: file });
    if (BP.failed(r)) { console.log(`[best] ${String(chatId).slice(0, 8)}: export failed: ${String(r && r.text).slice(0, 120)}`); return; }
    bestStep = { file, score: { ...(prog.best || score) } }; appFiles.add(file);   // prog.best carries m (both directions), used at the end
    console.log(`[best] ${String(chatId).slice(0, 8)}: ${score.w03.toFixed(0)}%/${(score.b03 || 0).toFixed(0)}% within 0.3 mm -> ${file}`);
  };
  // At the end of a scan job: the line Oakbloom adds to the answer ('' for none).
  const finishPart = async () => {
    const said = scanJob ? scanJob.short() : '', short = signal.aborted ? '' : said;   // 2.212: also under the model's own answer
    const rest = !signal.aborted && scanFirst && scanFirst.rest || [], sv = offertext.swedish(asked()), list = rest.length > 1 ? `${rest.slice(0, -1).join(', ')} ${sv ? 'och' : 'and'} ${rest.at(-1)}` : rest[0]; if (rest.length) scanFirst.rest = null;
    // 2.215: several scans were attached and one part is built at a time (seen: a part of the first one under the third one's name, not a word about the others)
    const left = !rest.length ? '' : scanFirst.all ? (sv ? `\n\n*Det här gäller ${scanFirst.file}. Nu bygger jag ${list}.*` : `\n\n*This is about ${scanFirst.file}. Next I build ${list}.*`) : sv ? `\n\n*Det här gäller ${scanFirst.file}. Kvar är ${list}: skriv namnet på den du vill ha härnäst.*` : `\n\n*This is about ${scanFirst.file}. Still to do: ${list}. Write the name of the one you want next.*`;
    try { return short + await finishNotes() + left; } catch (e) { console.log(`[best] ${e.message}`); return short + left; }
  };
  const finishNotes = async () => {
    if (!usedConnector || signal.aborted || OFF.has('best')) return '';
    const made = stepExported(rowsNow()) || !!appDoneAt || ownDone, last = prog.last;
    const dn = builtDesign && scanJob ? scanJob.note(builtDesign) : ''; builtDesign = null;
    return (await endNote(made, last)) + dn + worseNote(last);
  };
  // 2.204: a part made later in the chat that is clearly further from the scan than Oakbloom's own build is said to
  // be so, by the app (asked to change a place on the built part, the model drew the part again from nothing: a
  // whole wall was gone, 75 % against 91 %, and its answer said that it worked). The first build stays as it is.
  // Not after a plain question, where the model only compared something.
  const worseNote = last => {
    if (!scanJob || OFF.has('worsesaid') || !last || typeof last.w03 !== 'number' || ownDone || !stepExported(rowsNow())) return '';   // only when this answer wrote a part
    // 2.215: only against the first build of the same scan, and not for a size that the user asked to have changed (ownDone, rebuiltPart): seen, a
    // plate made thicker on request was called "further from the scan than the first build", and that build was another part.
    const row = rowsNow().filter(m => m.role === 'assistant' && m.data && m.data.built && (!m.data.built.scan || lastName(m.data.built.scan) === lastName(last.scan))).pop(), b = row && row.data.built;
    if (last.model && rebuiltPart(rowsNow(), last.model)) return '';
    const said = scanJob.worse(last, b);
    // another size was asked for, and the part was drawn anew: further from the scan is then partly as it should be
    if (!said || !/\d\s*(mm|cm|millimet|centimet|°|deg|grader)/i.test(asked())) return said;
    const now = Math.round(last.w03), was = Math.round(b.w03);
    return offertext.swedish(asked())
      ? `\n\n*Oakbloom: delen i det här svaret är ritad på nytt och skiljer sig mer från skanningen än det första bygget (${now} % mot ${was} % inom 0.3 mm). En del av det är måttet som du bad om; se efter att resten är med. Det första bygget är orört: ${b.step}.*`
      : `\n\n*Oakbloom: the part in this answer is drawn anew and differs more from the scan than the first build (${now} % against ${was} % within 0.3 mm). Some of that is the size you asked for; look that the rest is there. The first build is untouched: ${b.step}.*`;
  };
  const endNote = async (made, last) => {
    if (bestStep) {
      const pc = Math.round(bestStep.score.w03);
      if (!made) return `\n\n*Oakbloom: no STEP file was exported at the end, so Oakbloom saved the closest version from this answer: ${bestStep.file} (${pc} % of the scan within 0.3 mm).*`;
      if (last && last.m < bestStep.score.m - 2) return `\n\n*Oakbloom: an earlier version in this answer was closer to the scan (${pc} % within 0.3 mm, the last one ${Math.round(last.w03)} %). It is saved as ${bestStep.file}.*`;
      try { require('fs').unlinkSync(bestStep.file); } catch {}
      return '';
    }
    if (made || !scanOf || !scanJob) return '';
    emit({ type: 'status', text: 'No part was made; Oakbloom is building the pieces from the sketches…' });
    partName(partsAt(scanOf), scanOf, 'levels', 'step');
    return scanJob.instead(scanOf);
  };
  // 2.59: the design with named sizes (said once, at the end of the answer); appAnswer: the build Oakbloom describes itself (2.91).
  let builtDesign = null, appAnswer = null;
  // 2.214: Oakbloom's own build of the scan, by the add-on Scan to CAD (null without it): addons/scan-to-cad/lib/build.js.
  const scanAddon = addons.get('scan-to-cad');
  const scanJob = scanAddon ? scanAddon.job({ chatId, model, llama, emit, signal, tools, connectors, cadCall, cadName, appFiles, saveImage, buildPictures,
    partsDir: () => connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir, sv: () => offertext.swedish(asked()), nameFor: partName }) : null;
  // A job that ends with an error still gets its part (the note is kept as an answer).
  const failWith = async msg => {
    const note = await finishPart().catch(() => '');
    if (note) { store.addMessage(chatId, 'assistant', note.trim(), { model }); emit({ type: 'text', text: note.trim() }); }
    return new Error(msg);
  };
  // 2.49: thinking that goes on and on before the model does anything (seen: 24,000 characters, 5 minutes, about where to
  // put the boxes of a diagram, and no answer). Past THINK_MAX characters in one step with nothing written, the step is
  // stopped and asked again with a short message (at most three times in one answer). Not when the user chose More thinking, and not in Research.
  let hurry = false, hurried = 0;   // at most 3 times in one answer; the first time thinking stays on (so the engine need not read the chat again), after that it is off for the step
  const mayHurry = !research && (store.getChat(chatId) || {}).thinking !== 'more';
  // stuck: how often the model looped; then the next round must answer.
  // 2.39 tight: how often the model ran out of context; from then on older tool results are shortened,
  // and the round right after (justTight) is asked for one short step without long thinking.
  // 2.43 tightRun: how many times in a row; a long job that recovers between them goes on (seen on a laptop CAD job).
  let tight = 0, tightRun = 0, justTight = false, noTools = false;
  let noGoOn = false;
  // 2.46 (idea from the Pi agent): notes of this answer's earlier steps, used in place of those steps once they no longer fit.
  let job = null, notesTried = 0, notesAtTools = 0, trimmedAt = -99, trimmedBefore = -99;
  const applyJob = rows => {
    if (!job) return rows;
    const out = rows.filter(r => !(r.id > job.from && r.id <= job.upto));
    const note = `[My notes of the steps so far in this answer (Oakbloom wrote them down because the earlier steps no longer fit; the values are exact):]\n${job.text}`;
    const i = out.findIndex(r => r.id > job.upto && r.role === 'assistant');
    if (i >= 0) out[i] = { ...out[i], content: `${note}\n\n${out[i].content || ''}`.trim() };
    else out.push({ id: job.upto, role: 'assistant', content: note, data: {} });
    return out;
  };
  let spare = 0, setups = 0;               // 2.188: rounds that only got a program onto the computer: not counted as steps
  let extra = 0, endLooks = 0;             // 2.190: at the step limit with a page nobody looked at: Oakbloom opens it, and there is room to mend it
  let ownLooks = 0;                        // 2.188: pages Oakbloom opened itself, because the model was about to answer without
  const head = headway.make();             // 2.194: does the job get anywhere? Then it has more steps, else it is asked to finish
  let more = 0, stale = false, early = tools.early && !continuesText(rowsNow()) ? await tools.early().catch(() => null) : null;
  // 2.203: a scan job in plain words ("make a CAD part from the scan bracket.stl in my Parts folder", or with the scan
  // attached): Oakbloom reads the scan's outlines itself as the first step of the answer, as if the model had asked, and
  // its own build follows from that. Not when the user named another program for the job, and not once a part of
  // this chat's scan has been traced or built (lib/scanask.js; no words for the model).
  let scanFirst = scanNext;   // 2.215: the next of several scans that were all asked for (the end of run)
  const scanOffered = () => store.messages(chatId).some(r => r.role === 'tool' && r.data && r.data.suggest && r.data.suggest.id === 'scan-to-cad');
  if (!scanFirst && !early && appFirst() && !OFF.has('scanask') && (toolNames.includes('part_sketches') || (!scanJob && tools.scanOffer)) && !research && !talk) {
    try {
      const all = store.messages(chatId), mine = all.filter(r => r.role === 'user' && !(r.data && r.data.hidden));
      const lastU = mine[mine.length - 1];
      const filesOf = r => (r.data && Array.isArray(r.data.files) ? r.data.files.map(f => String((f && f.name) || '')) : []);
      const before = all.some(r => (r.role === 'tool' && r.data && (r.data.name === 'part_sketches' || /^This step was not run\. A part is built from a scan/.test(String(r.content || '')))) || (r.role === 'assistant' && r.data && Array.isArray(r.data.partFiles) && r.data.partFiles.length));
      const other = !!(connectors && connectors.namedAny && connectors.namedAny()) && !/cad[- ]?query/i.test(String((lastU || {}).content || ''));
      // 2.215: the next one of several scans, named by the user and not traced yet, begins like the first one did.
      const mineScans = [...new Set(mine.flatMap(filesOf))].filter(n => /\.(stl|obj)$/i.test(n)), next = before && mineScans.length > 1 && lastU ? require('./scanask').next(String(lastU.content), mineScans) : null;
      const traced = f => all.some(r => r.role === 'tool' && r.data && r.data.name === 'part_sketches' && path.basename(String((r.data.args || {}).path || '').replace(/\\/g, '/')) === f);
      const made = f => all.some(r => r.role === 'assistant' && ((r.data || {}).partFiles || []).some(p => { const s = f.replace(/\.[^.]+$/, '').toLowerCase() + '-'; return String(p).toLowerCase().startsWith(s) && /^(levels|sides|skin|pieces|best)(-\d+)?\./i.test(String(p).slice(s.length)); }));
      // And a new scan sent along with this very message ("make a CAD part from this scan"), after another part was built.
      const sent = before && !next && lastU && filesOf(lastU).some(n => /\.(stl|obj)$/i.test(n)) ? (require('./scanask').job({ text: lastU.content, attached: filesOf(lastU), earlier: [], parts: [] }) || (require('./scanask').too(lastU.content) ? { file: filesOf(lastU).find(n => /\.(stl|obj)$/i.test(n)) } : {})).file : null;
      const fresh = next && !traced(next) ? next : sent && !traced(sent) ? sent : null;
      if (fresh && scanJob && all[all.length - 1] === lastU && !other) { scanFirst = { file: fresh, where: 'attached', rest: mineScans.filter(n => n !== fresh && !traced(n) && !made(n)) }; console.log(`[first] ${String(chatId).slice(0, 8)}: the next scan of several, ${fresh}`); }
      // Continue after Stop in the middle of a build: the same build again, then the ones left (seen: the model began to draw the part by hand).
      const go = all[all.length - 1];
      if (!scanFirst && scanJob && lastU && !other && go && go.role === 'user' && go.data && go.data.auto === 'continue') {
        const j = require('./scanask').job({ text: lastU.content, attached: filesOf(lastU), earlier: mine.slice(0, -1).flatMap(filesOf), parts: tools.partsList ? tools.partsList() : [], before: String((mine.at(-2) || {}).content || '') });
        const todo = j ? [j.file, ...(j.all ? j.rest : [])].filter(f => !made(f)) : [], broke = f => { const t = all.filter(r => r.role === 'tool' && r.data && r.data.name === 'part_sketches' && lastName((r.data.args || {}).path) === lastName(f)).pop(); return !t || t.data.summary === 'stopped'; };
        if (todo.length && broke(todo[0])) { scanFirst = { file: todo[0], where: j.where, ...(todo.length > 1 ? { rest: todo.slice(1), all: true } : j.rest && !j.all ? { rest: j.rest } : {}) }; console.log(`[first] ${String(chatId).slice(0, 8)}: Continue after Stop; the build of ${todo[0]} starts again`); }
      }
      if (lastU && all[all.length - 1] === lastU && !before && !other) {
        const j = require('./scanask').job({ text: lastU.content, attached: filesOf(lastU), earlier: mine.slice(0, -1).flatMap(filesOf), parts: tools.partsList ? tools.partsList() : [], before: String((mine.at(-2) || {}).content || '') });
        // 2.214: without the add-on Scan to CAD the job begins with the card that offers it, once per chat.
        if (j && !scanJob) { if (!scanOffered()) early = tools.scanOffer(j.file); }
        else if (j) { scanFirst = j; console.log(`[first] ${String(chatId).slice(0, 8)}: a scan job in plain words; Oakbloom reads ${j.file} itself as the first step`); }
      }
    } catch {}
  }
  const scanQueue = scanFirst && scanFirst.all && scanJob ? [...(scanFirst.rest || [])] : [];
  const nos = new Map();                   // 2.174: what the user said no to in this answer (This computer)
  const refusals = new Map();              // 2.204: tool and its error → how often in this answer
  const seen = new Map();                  // 2.39.2: tool call + arguments → its result, to notice repeated steps
  // 2.203: how many new steps have changed something so far. A step is only "the same again" when nothing changed since (seen: a part saved
  // again under the same name after it was mended was held back as already done). A change made twice counts once, so a loop is still noticed.
  let changes = 0, redo = null;                              // redo: the reminder that was just told wrong
  const changing = name => /^(write_file|edit_file|create_document|run_\w+)$/.test(name) || !!(connectors && connectors.has(name) && !(connectors.looksOnly && connectors.looksOnly(name)));
  // 2.47: Oakbloom's own part tools too (seen on a test PC: the same feature search 7 times in a row, each with its picture).
  // 2.204: and a command that only looks, unless it may be waiting for something.
  const guarded = (name, a) => (connectors && connectors.has(name)) || PART_TOOLS.test(name) || (name === 'run_command' && !!a && !/\b(sleep|wait|date|ps|pgrep|tail|curl|get-date|get-process|start-sleep)\b/i.test(String(a.command)) && headway.onlyLooks(String(a.command || '')));
  const alike = new Map();                 // 2.39.2: the same kind of step with only the numbers changed → how often
  const total = { wrote: 0, read: 0, readSeconds: 0, writeSeconds: 0 };
  const totals = () => ({
    tokensPerSecond: total.writeSeconds ? +(total.wrote / total.writeSeconds).toFixed(1) : (last ? last.stats.tokensPerSecond : 0),
    wrote: total.wrote, read: total.read, readSeconds: +total.readSeconds.toFixed(1),
    totalSeconds: +((Date.now() - started) / 1000).toFixed(1), rounds,
  });

  for (;;) {
    rounds++;
    if (`${connectors ? connectors.version : 0}/${tools.version || 0}` !== defsVersion) loadDefs();
    const noProgress = usedConnector && !OFF.has('progress') && !!prog.stop;
    if (noProgress && !progStopped) {
      progStopped = true;
      console.log(`[chat] ${String(chatId).slice(0, 8)}: ${prog.stop} after ${rounds - 1} rounds; asked to finish (${model})`);
      emit({ type: 'status', text: prog.stop === 'no closer' ? 'The model is no longer getting closer; asking it to finish…' : 'The same steps keep failing; asking the model to finish…' });
    }
    // 2.64: Oakbloom's own build already passed its compare and its STEP is saved: two more steps at most, then answer.
    const inCircles = head.circles && !usedConnector && !research;
    const stopNow = stuck || noProgress || (appDoneAt > 0 && rounds > appDoneAt + 2) || !!offeredProgram || inCircles;
    const atLimit = () => rounds - spare > (usedConnector ? Math.max(maxRounds, OFF.has('progress') ? CONNECTOR_ROUNDS : prog.limit()) : maxRounds) + extra + more;
    if (!stopNow && !usedConnector && !research && atLimit()) { const n = head.more(rounds - spare - 1, maxRounds + more); more += n; stale = !n && maxRounds + more < headway.MOST - headway.EVERY; if (n) console.log(`[tools] ${model}: the job gets somewhere; ${n} more steps after ${rounds - spare - 1}`); }
    // 2.190: the steps are used up and the last change was not looked at: Oakbloom opens the page, without a round of the model.
    const endLook = !stopNow && atLimit() && tools.computer && tools.computer.unseen && endLooks < 2 && looks < maxLooks(model);
    if (endLook) { endLooks++; if (endLooks === 1) extra = END_ROUNDS; tools.computer.wantPages(); if (!toolNames.includes('look_at_page')) loadDefs(); console.log(`[tools] ${model}: out of steps with a page nobody looked at; opened`); }
    const over = !endLook && rounds - spare > maxRounds + extra + more;
    let finalRound = !endLook && (atLimit() || stopNow);
    // 2.47: the last round keeps the same instructions and tools and is only asked not to use them: leaving the tools out
    // changed the start of the request, and the engine then read the whole chat again (about 100 s for a long CAD job on
    // a test PC). Only if the model calls a tool anyway, or after a loop, is the round sent without tools.
    const bare = !!stuck || noTools;
    // The clock is read once per answer: a system prompt that changes between rounds (the minute ticking
    // over) makes the engine read the whole chat again every round.
    let sys = systemPrompt(bare ? [] : allDefs, answerStarted, null, memories, research, model, project, talk, summary, instructions, connectorNotes, tools.computer ? tools.computer.rules() : null, tools.computer ? store.messages(chatId).filter(r => r.role === 'user').map(r => String(r.content || '')).join('\n') : '', !!(tools.computer && tools.computer.terminal), tools.savedIn);
    if (tools.notYet && !bare) sys += `\n\n${tools.notYet}`;
    // 2.45: a chat about a 3D part stays on that part. Seen on the test PC: after "carry on", Qwen found another part's
    // notes and files from an earlier chat and worked on that part instead.
    const parts = [...new Set(store.messages(chatId).filter(r => r.role === 'user' && r.data && Array.isArray(r.data.files))
      .flatMap(r => r.data.files.map(f => String(f.name || ''))).filter(n => /\.(stl|step|stp|3mf|obj|iges|igs|ply)$/i.test(n)))];
    if (parts.length) sys += `\n\nThis chat is about the 3D file${parts.length > 1 ? 's' : ''} the user added here: ${parts.join(', ')}. ` +
      'Other files in the Parts folder or the workspace (and other chats) are about other parts: do not open or work on them unless the user asks.';
    // 2.24.1: the history gets what is left of the model's real context after the instructions and tools.
    const budget = ctx.historyChars(model, sys.length + (bare ? 0 : JSON.stringify(toolDefs).length) + 600, research ? RESEARCH_CHARS : CONTEXT_CHARS);
    let rows = rowsNow();
    // 2.46: this answer's own steps no longer fit (or the model just ran out of room): write notes of the earlier steps
    // (goal, what was done, every value found, what failed, next steps) and send those instead, keeping the newest steps.
    if (!finalRound && !stuck && notesTried < 4) {
      const lastU = rows.map(r => r.role).lastIndexOf('user');
      const mine = rows.slice(lastU + 1).filter(r => !job || r.id > job.upto);
      // Measured as the model would get it after the usual shortening of older results (first 1,200 characters each), so
      // notes are written only when even that no longer fits (the test PC: notes every 2 steps cost ~5 of 20 minutes).
      const sizeNow = toModelMessages(applyJob(rows), dataUrl, { toolImages, budget: Infinity, stamp: true, wide: ctx.isLarge(model) }).reduce((n, m, i, all) => {
        let c = Array.isArray(m.content) ? 6000 : String(m.content || '').length;
        if (m.role === 'tool' && c > 1500 && all.slice(i + 1).filter(x => x.role === 'tool').length >= 2) c = 1300;
        return n + c + JSON.stringify(m.tool_calls || '').length;
      }, 0);
      const toolAt = mine.map((r, i) => (r.role === 'tool' ? i : -1)).filter(i => i >= 0);
      const toolsNow = rows.slice(lastU + 1).filter(r => r.role === 'tool').length;
      // After notes, at least 6 more steps before the next ones.
      // 2.55: not in the round right after older results were shortened: that already made room, and notes right after it made
      // the engine read the chat again twice in a row (seen on a test PC: 51 s for the shortening, then 92 s + 17 s for the notes).
      // When shortening happens every round anyway, it is not keeping up, and notes are written as before.
      const freshCut = rounds - trimmedAt <= 1 && trimmedAt - trimmedBefore > 3;   // one shortening just now, not one every round
      if (!OFF.has('notes') && (justTight || (sizeNow > budget && !freshCut)) && lastU >= 0 && toolAt.length >= 4 && (!notesAtTools || toolsNow - notesAtTools >= 6)) {
        // Keep the newest two steps as they are: cut before the assistant row that asked for the second-newest result.
        let k = toolAt[toolAt.length - 2];
        while (k > 0 && mine[k].role !== 'assistant') k--;
        const covered = mine.slice(0, k);
        if (covered.filter(r => r.role === 'tool').length >= 2) {
          notesTried++;
          emit({ type: 'status', text: 'Writing down what the model has found so far, to make room…' });
          const t0 = Date.now();
          const text = await require('./summary').jobNotes({ llama, model, request: rows[lastU].content, previous: job && job.text, rows: covered, signal });
          if (signal.aborted) { emit({ type: 'stopped' }); return; }
          notesAtTools = toolsNow;
          if (text) {
            job = { text, from: rows[lastU].id, upto: covered[covered.length - 1].id };
            console.log(`[notes] ${String(chatId).slice(0, 8)}: ${covered.length} rows up to #${job.upto} -> ${text.length} chars in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
          }
          emit({ type: 'status', text: '' });
        }
      }
    }
    const cutBefore = shortened ? shortened.size : 0;
    // 2.127: Continue goes on inside the stopped answer: the engine writes on from its last letter, so words and lines join
    // as they should (a new message made "beauty" + "deep blues" into "beautydeep blues"), and it has nothing extra to read.
    const goesOn = rounds === 1 && !noGoOn && !stuck && !tight && !finalRound && continuesText(rows);
    let history = toModelMessages(applyJob(goesOn ? rows.slice(0, -1) : rows), dataUrl, { toolImages, budget, shortened, stamp: true, wide: ctx.isLarge(model) });
    if (shortened && shortened.size > cutBefore) { trimmedBefore = trimmedAt; trimmedAt = rounds; }
    // After a loop: a small, clean context (the question, the model's own notes, short excerpts of what the
    // tools found) so the model has plenty of room to write the answer.
    if (stuck) history = compact(history, stuck >= 2 ? 300 : 900);
    // 2.39: after running out of room: shorten all but the newest tool results, so the model keeps its latest findings.
    // A second time the newest results are capped too.
    if (tight) {
      const tools_ = history.filter(m => m.role === 'tool'), keepNew = new Set(tools_.slice(tight > 1 ? -2 : -3));
      const cut = (m, n) => (typeof m.content === 'string' && m.content.length > n ? shorten(m, n) : m);
      history = history.map(m => (m.role !== 'tool' ? m : !keepNew.has(m) ? cut(m, 400) : tight > 1 ? cut(m, 3000) : m));
    }
    const messages = [{ role: 'system', content: sys }, ...history];
    if (finalRound && !stuck) messages.push({ role: 'user', content: offeredProgram ? `Do not call any more tools. Tell the user in one or two short sentences that ${offeredProgram.name} ${offeredProgram.installed ? 'can be used in "This computer"' : 'is not installed'} and that the button on the card ${offeredProgram.installed ? 'goes on there' : 'installs it and goes on with the job'}.`
      : `[Automatic message from Oakbloom, not from the user] ${atLimit() && !stopNow ? 'The step limit of this answer is reached. ' : inCircles ? (head.repeats ? 'The same step was asked for again and again, so the work was stopped here. ' : 'The same error came back again and again, so the work was stopped here. Say honestly what does not work. ') : ''}Please answer now with what you have found so far. Do not call any more tools.` });

    const again = !stuck && stepLooped; stepLooped = '';
    if (again) messages.push({ role: 'user', content: `[Automatic message from Oakbloom] Your last step (${again}) repeated the same text over and over and was stopped before it was run. Write it again, much shorter: let a program make what repeats.${again === 'create_document' && toolNames.includes('run_python') ? ' A long table is not typed row by row: make the file with run_python, its rows worked out in a loop.' : ''}` });
    if (stuck) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] Your last attempt got stuck repeating the same text and was stopped. ' +
      'Do not think at length now: write your final answer directly, from what you have found so far.' });
    if (hurry) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] You thought for a long time without doing anything, so that was stopped. ' +
      'Do not plan every detail first: do the next step now with one tool call (a first version is fine, you can look at it and fix it), or write your answer.' });
    if (justTight && !finalRound) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] Your last attempt ran out of room before it finished. ' +
      'Do not think at length. First write a short list of everything you have found or measured so far, with the values, so it is kept; ' +
      'then do the next step of your plan with one tool call, or give your answer if the work is done.' });
    if (noFile === 1) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] You were about to say that the file is made, but you have not called create_document, so there is no file. ' +
      'Call create_document now, with the complete content.' });
    if (noDone === 1) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] The user said no on the card, so nothing was installed, deleted or changed. Your answer said that it was done. Write the answer again: say that it was not done, and ask what they want instead. Call no tool.' });
    if (noProof === 1) messages.push({ role: 'assistant', content: proofAsk.answer }, { role: 'user', content: `[Automatic message from Oakbloom, not from the user] ${proofAsk.tell} ${proofAsk.again ? '' : 'If a file has the same mistake, mend the file first. Then write the whole answer again with it put right, without a word about this message.'}`.trim() });
    if (noDeed === 1) messages.push({ role: 'user', content: `[Automatic message from Oakbloom] ${promised}` });
    if (unread500) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] Your last step could not be read, so nothing was done. Write it again as a proper tool call, with less in it at a time.' });
    if (noSave === 1) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] Nothing is saved until you call remember. Call it now with what the user asked you to remember.' });
    if (noStep === 1) messages.push({ role: 'user', content: '[Automatic message from Oakbloom] You were about to say that the STEP file is made, but no STEP export ran in this answer (or it failed), so there is no STEP file. ' +
      'Export it now with the CAD program (export_step, to a path in the Parts folder), then give your answer.' });
    emit({ type: 'round', round: rounds });
    let partial = { content: '', thinking: '' };
    // This round's own stop switch: the user's Stop ends it, and so does the loop check.
    const round = new AbortController();
    const onStop = () => round.abort();
    signal.addEventListener('abort', onStop, { once: true });
    if (signal.aborted) onStop();   // 2.127: Stop pressed before this line was never heard, and the whole answer came anyway
    let looped = false, sinceCheck = 0, overthought = false, stepText = '', stepSeen = 0, stepName = '';
    const hurryNow = hurry; hurry = false;
    // 2.188: the install the user just said yes to on its card is run as it was shown there; the model starts with its result.
    const first = rounds === 1 && early ? { name: 'find_tool', args: { query: early.query || (early.install || early.suggest).name } } : rounds === 1 && !finalRound && scanFirst ? { name: 'part_sketches', args: { path: connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir ? path.join(connectorNotes[0].partsDir, scanFirst.file) : scanFirst.file } } : rounds === 1 && !finalRound && tools.computer && tools.computer.first || (endLook ? { name: 'look_at_page', args: { file: tools.computer.unseen } } : null);
    if (warm) {                                              // 2.210: only so that the engine has read it (core.js warmUp)
      await llama.streamChat({ model, messages: [messages[0], { role: 'user', content: 'Hi' }], tools: toolDefs, signal: round.signal, extra: { ...thinkOff(model), max_tokens: 1 }, onEvent() {} });
      return;
    }
    try {
      last = first ? { content: '', thinking: '', toolCalls: [{ id: require('crypto').randomUUID(), name: first.name, arguments: JSON.stringify(first.args) }], finishReason: 'tool_calls', stats: {} } : await llama.streamChat({
        model, messages, tools: bare ? [] : toolDefs, signal: round.signal,
        // After a loop: no thinking, and a penalty on repeating itself (Qwen's own advice against endless repetition).
        // Talk mode: no thinking before a spoken answer, so the voice starts sooner.
        // Otherwise the chat's Thinking choice (thinking = the request fields for it, or undefined for the model's default).
        extra: stuck ? { ...thinkOff(model), presence_penalty: 1.5 } : again ? { ...thinkOff(model), presence_penalty: 0.5 } : talk || justTight || (hurryNow && hurried > 1) ? thinkOff(model) : noFile === 1 || noStep === 1 || noSave === 1 ? { ...(thinking || {}), tool_choice: 'required' } : thinking,
        onEvent: ev => {
          if (looped || overthought) return;
          if (ev.type === 'step') {
            if (ev.name !== stepName) { stepName = ev.name; stepText = ''; stepSeen = 0; }
            // 2.224: once it went in circles, a document this long is no repetition of itself but rows that count on (seen: 17 minutes of a loan plan).
            stepText += ev.text; if (stepText.length > stepSeen + 1500) { stepSeen = stepText.length; if (loopingLong(stepText.slice(-24000)) || (stepLoops && ev.name === 'create_document' && stepText.length > 24000)) { looped = true; round.abort(); } }
            return;
          }
          if (ev.type === 'text') partial.content += ev.text;
          if (ev.type === 'thinking') partial.thinking += ev.text;
          emit(ev);
          if (ev.type === 'thinking' && mayHurry && hurried < 3 && !partial.content && partial.thinking.length > THINK_MAX) { overthought = true; round.abort(); return; }
          if ((ev.type === 'text' || ev.type === 'thinking') && (sinceCheck += ev.text.length) > 150) {
            sinceCheck = 0;
            const soFar = ev.type === 'text' ? partial.content : partial.thinking; if (looping(soFar) || loopingLong(soFar.slice(-24000))) { looped = true; round.abort(); }
          }
        },
      });
    } catch (e) {
      if (ctx.isOverflow(e)) ctx.learnOverflow(model, e.requestChars, e.nPrompt, e.nCtx);
      // An engine or model that cannot write on inside an answer: ask for it with a message instead, as before 2.127.
      if (goesOn && !signal.aborted && !looped && !overthought && !partial.content && !partial.thinking && !ctx.isOverflow(e)) {
        signal.removeEventListener('abort', onStop);
        console.log(`[chat] ${String(chatId).slice(0, 8)}: could not write on inside the stopped answer (${String(e && e.message).slice(0, 160)}); asking with a message`);
        noGoOn = true; rounds--;
        continue;
      }
      // 2.39: the context is full in the middle of a job: llama.cpp reports a tool call that was cut off as unreadable
      // JSON, or refuses the next step because this answer's own tool results no longer fit. Shorten and go on.
      if (!signal.aborted && !finalRound && (/Failed to parse tool call|nested more than \d+ levels/i.test(String(e && e.message)) ||
          (ctx.isOverflow(e) && history.some(m => m.role === 'tool')))) {
        signal.removeEventListener('abort', onStop);
        emit({ type: 'discard' });
        // 2.204: with room left it is the step itself that could not be read (seen with 7,000 of 65,536 tokens used).
        const room = ctx.info(model), full = ctx.isOverflow(e) || JSON.stringify(messages).length / room.cpt > room.nCtx * 0.5;
        if (!full) {
          console.log(`[tools] ${model}: the engine could not read its step (${String(e && e.message).slice(0, 200)})`);
          if (++unread500 > 2) throw await failWith(STEP_ERROR);
          if (e.unread && llama.settle) await llama.settle(model);
          rounds--; emit({ type: 'status', text: 'The model wrote a step that could not be read; asking it to write it again…' });
          continue;
        }
        tight++; if (++tightRun > 2) throw await failWith(ROOM_ERROR + ctx.hint(model));
        justTight = true; rounds--;
        emit({ type: 'status', text: 'The model ran out of room; asking it to do the next step more briefly…' });
        continue;
      }
      if (overthought && !signal.aborted) {
        signal.removeEventListener('abort', onStop);
        emit({ type: 'discard' });
        hurried++; hurry = true; rounds--;
        console.log(`[chat] ${String(chatId).slice(0, 8)}: ${partial.thinking.length} characters of thinking with nothing done; asked to act (${model})`);
        emit({ type: 'status', text: 'The model thought for a long time without acting; asking it to get on with it…' });
        if (llama.settle) await llama.settle(model);   // 2.55: let the engine free the stopped request first (keeps its saved chat)
        continue;
      }
      if (looped && !signal.aborted) {
        // Drop the broken output and ask once for the final answer straight away; a second loop ends the answer.
        signal.removeEventListener('abort', onStop);
        emit({ type: 'discard' });
        // Inside a step: nothing was done yet, so it may write the step again, twice at most.
        if (stepText && !stuck && !finalRound && stepLoops < 2) {
          stepLoops++; stepLooped = stepName || 'a tool'; rounds--;
          console.log(`[tools] ${model}: repeated itself inside ${stepLooped} for ${stepText.length} characters; stopped`);
          emit({ type: 'status', text: 'The model repeated itself inside a step; asking it to write it again, shorter…' });
          if (llama.settle) await llama.settle(model);
          continue;
        }
        if (stuck >= 2) throw await failWith('The model got stuck repeating itself and was stopped. Try again, start a new chat, or try another model.');
        stuck++; rounds--;
        emit({ type: 'status', text: 'The model got stuck repeating itself; asking it to finish…' });
        if (llama.settle) await llama.settle(model);   // 2.55: let the engine free the stopped request first (keeps its saved chat)
        continue;
      }
      // A model without vision rejects the page screenshot: go on with the text of the check only.
      if (!signal.aborted && toolImages && /image|multimodal|mmproj|vision/i.test(String(e && e.message)) && !partial.content &&
          store.messages(chatId).some(isShot)) {
        toolImages = false; rounds--; continue;
      }
      if (signal.aborted) {
        console.log(`[chat] ${String(chatId).slice(0, 8)}: stopped by the user after ${String(partial.content || '').length} characters (${model})`);
        if (partial.content || partial.thinking) {
          store.addMessage(chatId, 'assistant', partial.content, { thinking: partial.thinking, stopped: true, model });
        }
        emit({ type: 'stopped' });
        return;
      }
      throw e;
    } finally { signal.removeEventListener('abort', onStop); }

    // 2.39: the model filled the whole context while thinking or writing (seen with long CAD jobs: a thinking loop,
    // or a tool call cut off half way). Drop that output and try again with a smaller context and no long thinking.
    if (last.finishReason === 'length' && !finalRound) {
      emit({ type: 'discard' });
      tight++; if (++tightRun > 2) throw await failWith(ROOM_ERROR + ctx.hint(model));
      justTight = true; rounds--;
      emit({ type: 'status', text: 'The model ran out of room; asking it to do the next step more briefly…' });
      continue;
    }
    justTight = false; tightRun = 0;
    // 2.55: a request with pictures says nothing about characters per token (a picture is hundreds of tokens and no
    // characters), and learning from it shrank the history budget for the next rounds, so old results were shortened sooner.
    if (!first && !messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'))) ctx.learnUsage(model, last.requestChars, last.promptTokens);
    unread500 = 0;
    const calls = last.toolCalls.filter(c => c.name);
    // 2.127: a small model sometimes copies the time note under the user's message to the end of its answer.
    const own = String(last.content || '').replace(SENT_COPY, '');
    if (own !== last.content && own.trim()) {
      last.content = own;
      emit({ type: 'discard' });
      if (last.thinking) emit({ type: 'thinking', text: last.thinking });
      emit({ type: 'text', text: own });
    }
    // 2.127: a small model sometimes writes its last step out as text (remember(fact="...")), so nothing was done while the
    // answer said it was. A tool of this chat, alone on the last line, is run as the call it was meant to be.
    const spelled = !calls.length && !bare && !finalRound ? spelledCall(last.content, toolDefs) || (tools.computer ? jsonCall(last.content, toolDefs) : null) : null;
    if (spelled) {
      console.log(`[tools] ${model}: ${spelled.name} was written as text; run as a call`);
      last.content = spelled.rest;
      last.toolCalls = [{ id: require('crypto').randomUUID(), name: spelled.name, arguments: JSON.stringify(spelled.args) }];
      calls.push(...last.toolCalls);
      emit({ type: 'discard' });
      if (last.thinking) emit({ type: 'thinking', text: last.thinking });
      if (spelled.rest) emit({ type: 'text', text: spelled.rest });
    }
    if (goesOn && idleMemory(rows, calls)) {
      console.log(`[tools] ${model}: ${calls.map(c => c.name).join(', ')} after a continued answer, not asked for; left out`);
      calls.length = 0; last.toolCalls = [];
    }
    if (!goesOn && isNotes(last.content, calls)) {
      last.thinking = [last.thinking, last.content.trim()].filter(Boolean).join('\n\n'); last.content = '';
      emit({ type: 'discard' });
      emit({ type: 'thinking', text: last.thinking });
    }
    if (goesOn && !calls.length && !String(last.content || '').trim()) { noGoOn = true; rounds--; continue; }   // it took the answer as finished
    // 2.47: asked to answer, the model called a tool instead: once more, now without tools.
    if (finalRound && !bare && calls.length) { noTools = true; emit({ type: 'discard' }); rounds--; continue; }
    // 2.46: a tool name written a little wrong runs the tool it clearly means; the chat then shows the right name.
    for (const c of calls) {
      const real = resolveName(c.name, toolNames) || (hiddenNames.length ? resolveName(c.name, [...toolNames, ...hiddenNames]) : null);
      if (real && real !== c.name) { console.log(`[tools] ${model}: "${c.name}" taken as ${real}`); c.name = real; }
      const def = fullByName.get(c.name) || allDefs.find(d => d.function.name === c.name); if (def) try {                     // 2.204: pieces of the step itself in its text (lib/callfix.js)
        const r = callfix.mend(JSON.parse(c.arguments || '{}'), [...new Set([...Object.keys((def.function.parameters || {}).properties || {}), ...Object.keys(JSON.parse(c.arguments || '{}') || {}).filter(k => /^\w+$/.test(k)), 'why'])]);
        if (r.cut) { console.log(`[tools] ${model}: ${r.cut} characters of the step itself taken out of ${c.name}`); c.arguments = JSON.stringify(r.args); }
      } catch { /* said below */ }
      // 2.188: a page of this computer is opened in the hidden browser, whichever tool the model asked (the others refuse local
      // addresses; seen: it then went looking for a tunnel to the internet).
      if (tools.computer && /^(look_at_page|browser_open|read_web_page)$/.test(c.name)) {
        let a = null; try { a = JSON.parse(c.arguments || '{}'); } catch { /* said below */ }
        const at = a && (a.file || a.url);
        if (at && tools.computer.ownPage(at)) {
          if (c.name !== 'look_at_page') { c.name = 'look_at_page'; c.arguments = JSON.stringify({ file: at }); }
          if (!toolNames.includes('look_at_page')) { tools.computer.wantPages(); loadDefs(); }
          continue;
        }
      }
      if (c.name === 'look_at_page' && tools.browser) {
        let a = null; try { a = JSON.parse(c.arguments || '{}'); } catch { /* said below */ }
        const m = tools.browser.meant(c.name, a);
        if (m) { console.log(`[tools] ${model}: look_at_page on the browser's page taken as ${m.name}`); c.name = m.name; c.arguments = JSON.stringify(m.args); }
      }
    }
    const st = last.stats;
    // For comparing speeds on real hardware: how the step went, and how many guessed tokens were right (2.28).
    if (!first) console.log(`[speed] ${model}: wrote ${st.wrote || 0} tokens at ${st.tokensPerSecond || 0} tok/s, read ${st.read || 0} in ${st.readSeconds || 0} s${st.cached != null ? ` (${st.cached} from cache)` : ''}${st.guessed ? `, guessed ${st.guessed} (${st.guessedRight} right)` : ''}`);
    total.wrote += st.wrote || 0; total.read += st.read || 0; total.readSeconds += st.readSeconds || 0;
    if (st.tokensPerSecond && st.wrote) total.writeSeconds += st.wrote / st.tokensPerSecond;
    if (!calls.length && !finalRound && toolDefs.some(d => d.function && d.function.name === 'create_document') && claimsMissingFile(last.content, rowsNow())) {
      if (!noFile) {
        noFile = 1; emit({ type: 'discard' });
        emit({ type: 'status', text: 'The file is not made yet; asking the model to make it…' });
        continue;
      }
      const note = '\n\n*Oakbloom: no file was made. Ask again, or try a larger model.*';
      last.content += note; emit({ type: 'text', text: note });
    }
    if (!calls.length && !finalRound && !noStep && usedConnector && !appDoneAt && !ownDone && !OFF.has('stepnudge') && claimsMissingStep(last.content, rowsNow())) {
      noStep = 1; emit({ type: 'discard' });
      emit({ type: 'status', text: 'The STEP file is not exported yet; asking the model to export it…' });
      continue;
    }
    if (!calls.length && !finalRound && !noDone && nos.size && !yeses && saysDone(last.content)) {
      noDone = 1; emit({ type: 'discard' });
      emit({ type: 'status', text: 'You said no, so nothing was done; asking the model to write that…' });
      continue;
    }
    if (!calls.length && !finalRound && !noDeed && !talk && !research && toolNames.some(n => MAKES_FILES.test(n) || n === 'use_workspace') && (promised = callfix.leftUndone(last.content, rowsNow()))) {
      noDeed = 1; emit({ type: 'discard' });
      emit({ type: 'status', text: 'The model stopped before it did the work; asking it to go on…' });
      continue;
    }
    if (!calls.length && !finalRound && !noSave && toolNames.includes('remember') && missedRemember(rowsNow())) {
      noSave = 1; emit({ type: 'discard' });
      emit({ type: 'status', text: 'Nothing was saved yet; asking the model to save it…' });
      continue;
    }
    // 2.135: asked once more and still only said so (Qwen 4, 1 chat of 20): the user's own words are saved, as a step like any other.
    if (noSave === 1 && !calls.length && !finalRound && missedRemember(rowsNow())) {
      const said = String(rowsNow().filter(r => r.role === 'user').pop().content || '').trim();
      if (said.length <= 300) {
        console.log(`[tools] ${model}: said twice that it saved a fact and did not; the user's words are saved`);
        last.content = ''; last.toolCalls = [{ id: require('crypto').randomUUID(), name: 'remember', arguments: JSON.stringify({ fact: `The user said: "${said}"` }) }];
        calls.push(...last.toolCalls); emit({ type: 'discard' });
      }
    }
    const unread = !calls.length && !finalRound && !openedFor && toolNames.includes('read_web_page') ? unopenedAddress(rowsNow()) : '';
    if (unread) {
      openedFor = true;
      console.log(`[tools] ${model}: answered about ${unread.slice(0, 120)} without opening it; opened`);
      last.content = ''; last.toolCalls = [{ id: require('crypto').randomUUID(), name: 'read_web_page', arguments: JSON.stringify({ url: unread }) }];
      calls.push(...last.toolCalls); emit({ type: 'discard' });
    }
    // 2.188: a page made or changed on the computer itself and not looked at since: Oakbloom opens it, and the model sees what came.
    if (!calls.length && !finalRound && tools.computer && tools.computer.unseen && ownLooks < 2 && looks < maxLooks(model)) {
      ownLooks++; tools.computer.wantPages(); if (!toolNames.includes('look_at_page')) loadDefs();
      console.log(`[tools] ${model}: about to answer without looking at its page; opened`);
      last.content = ''; last.toolCalls = [{ id: require('crypto').randomUUID(), name: 'look_at_page', arguments: JSON.stringify({ file: tools.computer.unseen }) }];
      calls.push(...last.toolCalls); emit({ type: 'discard' });
    }
    // 2.224: the finished answer against what was really made (lib/proof.js): what can only be one thing is put right, the rest goes back to the model once.
    let doubt = null;
    if (!calls.length && !goesOn && !signal.aborted && String(last.content || '').trim() && !OFF.has('proof')) {
      try { const now = rowsNow(); doubt = proof.check({ text: last.content, rows: now, books: await madeBooks(now), canRun: !bare && toolNames.includes('run_python'), standing: [instructions, project && project.instructions, memories && JSON.stringify(memories)].filter(Boolean).join('\n') }); } catch (e) { console.log(`[proof] ${e.message}`); }
      if (doubt && doubt.wrong.length && !noProof && !finalRound && !talk) {
        noProof = 1; proofAsk = { answer: last.content, tell: doubt.wrong.map(w => w.tell).join(' '), again: doubt.wrong.some(w => w.again) };
        console.log(`[proof] ${String(chatId).slice(0, 8)}: sent back: ${proofAsk.tell.slice(0, 300)} The answer began: ${last.content.slice(0, 200).replace(/\s+/g, ' ')}`);
        emit({ type: 'discard' }); emit({ type: 'status', text: proofAsk.again ? 'Something is missing from the answer; asking the model to mend it…' : 'Something in the answer does not add up; asking the model to look again…' });
        continue;
      }
      if (doubt && doubt.other && !talk && !signal.aborted) try {
        emit({ type: 'status', text: `The answer came in ${doubt.other.to}; putting it into ${doubt.other.from}…` }); const t0 = Date.now();
        const standing = [instructions, project && project.instructions, memories && JSON.stringify(memories)].filter(Boolean).join('\n'); let now = '', why = '';
        for (let k = 0; k < 2 && !now && !signal.aborted; k++) {
          const r = await llama.streamChat({ model, messages: [{ role: 'user', content: proof.inLanguage(doubt.text, doubt.other.from) }], tools: [], signal, extra: { ...thinkOff(model), max_tokens: Math.min(6000, Math.round(doubt.text.length * 0.7) + 300) }, onEvent() {} });
          const got = proof.translated(doubt.text, r.content, rowsNow(), standing); now = got.text || ''; if (got.why) why += `${why ? '; ' : ''}${got.why}`;
        }
        console.log(`[proof] ${String(chatId).slice(0, 8)}: in ${doubt.other.to}, asked in ${doubt.other.from}: ${now ? 'translated' : 'left as it was'} in ${Math.round((Date.now() - t0) / 1000)} s${why ? ` (${why})` : ''}. It began: ${doubt.text.slice(0, 200).replace(/\s+/g, ' ')}`);
        if (now) { doubt.mended.push({ was: doubt.text.trim().slice(0, 60), now: now.slice(0, 60), all: now }); doubt.text = now; doubt.strange = []; }
      } catch (e) { console.log(`[proof] ${e.message}`); }
      // letters of another language in the middle of a sentence: only those lines are written again, and put in (lib/proof.js)
      let part = doubt && doubt.strange.length && !talk && proof.linesWith(doubt.text, doubt.strange);
      if (part) { emit({ type: 'status', text: 'A word slipped into another language; putting it right…' }); const whole = doubt.text, all = part.lines.length, t0 = Date.now(); let n = 0;
        for (let k = 0; k < 2 && part && !signal.aborted; k++) try {          // once more for a line whose reply did not fit
          const r = await llama.streamChat({ model, messages: [...messages, { role: 'assistant', content: whole }, { role: 'user', content: part.ask }], tools: bare ? [] : toolDefs, signal, extra: { ...thinkOff(model), max_tokens: 1500 }, onEvent() {} });
          const put = proof.putLines(doubt.text, part.lines, r.content); doubt.text = put.text; doubt.mended.push(...put.mended); n += put.mended.length;
          if (put.left.length) console.log(`[proof] ${String(chatId).slice(0, 8)}: a reply that does not fit "${put.left[0].slice(0, 100)}": ${String(r.content || '').slice(0, 200).replace(/\s+/g, ' ')}`);
          part = put.left.length ? proof.linesWith(doubt.text, doubt.strange, put.left) : null;
        } catch (e) { console.log(`[proof] ${e.message}`); break; }           // stopped or failed: the answer stays as it was
        console.log(`[proof] ${String(chatId).slice(0, 8)}: another language: ${doubt.strange.join(', ')}: ${n} of ${all} lines put right in ${Math.round((Date.now() - t0) / 1000)} s`);
      }
      if (doubt && doubt.mended.length) {
        console.log(`[proof] ${String(chatId).slice(0, 8)}: put right: ${doubt.mended.map(m => `${m.was} -> ${m.now}`).join(', ')}`);
        last.content = doubt.text; emit({ type: 'mended', text: doubt.text, numbers: doubt.mended });
      }
      const notes = doubt && !talk ? [...doubt.wrong.map(w => w.show).filter(Boolean), ...(doubt.fill || []).map(f => `${doubt.swedish ? `att fylla i i ${f.name}` : `still to fill in, in ${f.name}`}: ${f.holes.slice(0, 6).join(', ')}`)] : [];
      if (notes.length) { console.log(`[proof] ${String(chatId).slice(0, 8)}: said under the answer: ${notes.join('; ').slice(0, 300)}`); const note = `\n\n*Oakbloom: ${notes.map(n => n.replace(/[*_]/g, '\\$&')).join('; ')}.*`; last.content += note; emit({ type: 'text', text: note }); }
    }
    if (noProof) noProof = 2;
    if (noSave) noSave = 2;
    if (noDone) noDone = 2;
    if (noDeed) noDeed = 2;
    if (noStep) noStep = 2;
    if (noFile) noFile = 2;
    const isLast = !calls.length || finalRound;
    // 2.210: a digit copied wrong into a table: put right from the numbers in this chat's own steps (lib/tableslip.js).
    if (isLast && !goesOn && /^\s*\|/m.test(last.content || '')) {
      const r = require('./tableslip').mendTables(last.content, rowsNow().flatMap(x => (x.role === 'assistant' ? [] : [String(x.content || ''), JSON.stringify((x.data && x.data.args) || '')])));
      if (r.mended.length) {
        console.log(`[answer] ${String(chatId).slice(0, 8)}: ${r.mended.length} number${r.mended.length > 1 ? 's' : ''} copied wrong into a table, put right`);
        last.content = r.text; emit({ type: 'mended', text: r.text, numbers: r.mended });
      }
    }
    let partFiles;
    // 2.174: after a no, a small model can still say that it made the change (seen on a laptop with a 6 GB card: a no three times, then "has been
    // changed"). So Oakbloom says it, in the answer itself: the model reads it there too when the chat goes on.
    if (isLast && nos.size) { const note = noNote([...nos.keys()], last.content, offertext.swedish(asked())); last.content = (last.content || '') + note; emit({ type: 'text', text: note }); }
    // 2.188: what is still wrong with the page is said by Oakbloom, whatever the model says; so is that the steps ran out.
    if (isLast && tools.computer && tools.computer.pageFaults && !signal.aborted) {
      const f = await tools.computer.pageFaults(signal).catch(() => null);
      if (f) { const note = `${last.content ? '\n\n' : ''}**Oakbloom opened ${path.basename(f.page.replace(/[?#].*$/, '')) || f.page} and found this:**\n${f.faults.slice(0, 4).map(x => `- ${inline(x.slice(0, 200))}`).join('\n')}`; last.content = (last.content || '') + note; emit({ type: 'text', text: note }); }
    }
    if (isLast && over && finalRound && !stuck && !noProgress && !offeredProgram && !usedConnector && !research) {
      const note = `\n\n*Oakbloom: this answer has used its ${maxRounds + extra + more} steps${stale ? ' and the last ones brought it no further' : ''}, so the job may not be finished. Write "go on" to continue.*`; last.content = (last.content || '') + note; emit({ type: 'text', text: note });
    }
    if (isLast && inCircles && finalRound && !stuck && !offeredProgram) {
      const note = `\n\n*Oakbloom: ${head.repeats ? 'the same step was asked for again and again' : `the same error came back ${headway.SAME} times`}, so this answer was stopped. Say what to do differently, or write "go on" to let it try further.*`; last.content = (last.content || '') + note; emit({ type: 'text', text: note });
    }
    if (isLast) {
      const note = await finishPart().catch(e => { console.log(`[best] ${e.message}`); return ''; });
      if (note) {
        last.content = (last.content || '') + note; emit({ type: 'text', text: note });
        // 2.59.2: the files named there get a Show in folder button under the answer (the user's screen only, never the model's).
        partFiles = [...appFiles].filter(f => note.includes(f)).map(f => path.basename(f));
        if (partFiles.length) emit({ type: 'partFiles', files: partFiles }); else partFiles = undefined;
      }
    }
    store.addMessage(chatId, 'assistant', last.content, {
      thinking: last.thinking, toolCalls: calls.length ? calls : undefined, stats: isLast ? totals() : st, model, partFiles, design: isLast && scanJob ? scanJob.inWork : undefined,
    });
    emit({ type: 'stats', stats: last.stats });

    if (!calls.length || finalRound) break;

    const tried = [];                                       // 2.194: this round's steps, for head
    let onlySetup = true, onlyLooked = !!tools.computer;   // 2.188, 2.190
    const done = [];   // 2.58: this round's results, for prog
    if (tools.round) tools.round();
    for (let call of calls) {
      let args = {};
      try { args = call.arguments ? JSON.parse(call.arguments) : {}; } catch { args = null; }
      // 2.101: call_tool runs a tool of a big program by name. From here on the step is that tool's own (its label, the
      // user's yes, its row in the chat); the model's call stays call_tool, so the tool list never changes.
      let noSuch = null;
      if (call.name === 'call_tool' && toolNames.includes('call_tool') && args !== null) {
        const want = String(args.name || args.tool || '').trim(), real = resolveName(want, hiddenNames) || resolveName(want, toolNames.filter(n => fullByName.has(n)));
        let inner = args.args !== undefined ? args.args : args.arguments !== undefined ? args.arguments : args.params !== undefined ? args.params : {};
        if (typeof inner === 'string') { try { inner = inner.trim() ? JSON.parse(inner) : {}; } catch { inner = null; } }
        if (real) { call = { ...call, name: real }; args = inner; }
        else noSuch = { ok: false, summary: 'closest names given', text: `Error: there is no tool called ${want.slice(0, 80) || '(no name)'}. The closest tools are:\n${closestTools(want, hiddenDefs.length ? hiddenDefs : fullDefs).join('\n')}\nRun one of these with call_tool and its exact name.` };
      }
      // 2.216: make_reminder: from here on it is the calendar file it makes; the model's own call stays short in the chat.
      let reminder = false;
      if (call.name === 'make_reminder' && toolNames.includes('make_reminder') && args !== null) {
        const c = ics.made(args); if (c.error) noSuch = { ok: false, notWritten: true, summary: 'not made', text: `Error: ${c.error}.` }; else { call = { ...call, name: 'create_document' }; args = { path: c.path, content: c.content }; reminder = true;
          // The one that was just called wrong is replaced, not joined by a second file (seen: two cards, and the first would ring an hour early).
          const w = ics.words(c.content); if (redo && redo.words.some(x => w.includes(x))) args.path = redo.path; }
      }
      // 2.201: a JSON file's content is often given as the list or object itself; written as text it was "[object Object]".
      if (args && call.name === 'write_file' && args.content && typeof args.content === 'object') args = { ...args, content: `${JSON.stringify(args.content, null, 2)}\n` };
      const known = n => reminder || toolNames.includes(n) || hiddenNames.includes(n);
      // 2.72: a terminal command where the workspace has none (the standard one) runs into the "needs the Full
      // workspace" answer and its card, instead of a list of the closest tool names.
      const shellCall = !known(call.name) && SHELL_NAMES.test(call.name) && (toolNames.includes('run_python') || toolNames.includes('use_workspace'));
      const stepName = shellCall ? 'Running a command' : known(call.name) || (early && call.name === 'find_tool') ? tools.label(call.name, args || {}) : `No tool called ${String(call.name).slice(0, 60)}`;
      emit({ type: 'step', id: call.id, name: call.name, args: args || {}, status: 'running', label: stepName });
      let result, wanted = null, renamed = null, calendar = '';
      if (args && /\.ics$/i.test(String(args.path || '').trim()) && typeof args.content === 'string') { const c = ics.mend(args.content); if (c.said.length) { args = { ...args, content: c.text }; calendar = `\nOakbloom put right in the calendar file: ${c.said.join('; ')}.`; } const old = ics.times(args.content, new Date(), asked(), reminder); if (old) calendar += `\n[Oakbloom note: ${old}]`; }
      // 2.33: a Word, Excel or PowerPoint file whose name is taken by another chat gets the next free name, so the
      // model need not write it all again (and small models do not say it is done when it was not written).
      // 2.224: the workbook that was found wrong is replaced, not joined by a right one under another name (seen: two files, and the user opened the first).
      if (args && call.name === 'create_document' && /\.xlsx$/i.test(String(args.path || '')) && !wantsBoth(asked())) { const was = madeHere().filter(t => sameDocument([t], args)).pop(); if (was) { renamed = args.path; args = { ...args, path: was.args.path }; } }
      if (args && (call.name === 'create_document' || call.name === 'write_file') && typeof args.path === 'string' && tools.fileExists && !touchedHere(store.messages(chatId), args.path) && (await tools.fileExists(args.path)) === true) {
        const m = /^(.*?)(\.\w+)?$/s.exec(args.path.trim());
        for (let n = 2; n < 100; n++) { const p = `${m[1]}-${n}${m[2] || ''}`; if ((await tools.fileExists(p)) !== true || touchedHere(store.messages(chatId), p)) { wanted = args.path; args = { ...args, path: p }; break; } }
      }
      // 2.39.2: the same step with the same result a third time is not run again (models re-measure in loops).
      // 2.204: neither why it is done nor how long it took makes it another step (seen: the same "ls" eight times).
      const key = args === null ? null : call.name + ' ' + JSON.stringify({ ...args, why: undefined });
      const prev = key && seen.get(key);
      // 2.37: a connector's action waits for the user's yes in the chat (unless they allowed it for this chat or in Setup).
      let refused = null;
      // 2.46: no such tool: the three closest names, and nothing is run or asked.
      if (shellCall) refused = await tools.execute('run_command', args || {}, signal);
      else if (noSuch) refused = noSuch;
      else if (call.name === 'search_tools' && args !== null) { refused = searchTools(args, hiddenDefs.length ? hiddenDefs : fullDefs); for (const n of refused.loaded || []) helped.add(n); }
      else if (!known(call.name)) refused = { ok: false, summary: 'closest names given',
        text: OFF.has('names') ? `Error: unknown tool ${call.name}.` : `Error: there is no tool called ${call.name}. The closest tools are:\n${closestTools(call.name, allDefs).join('\n')}\nCall one of these with its exact name, or answer without a tool.` };
      else if (call.name === 'read_result' && args !== null) refused = readResult(store.messages(chatId), args);
      else if (call.name === 'oakbloom_help') refused = { ok: true, text: 'Answer only from this; do not search the web for it and never invent settings, buttons or options. If it is not here, say that you do not know.\n' + (tools.computer && tools.computer.terminal ? ABOUT_TERMINAL : ABOUT) + (tools.computer ? ` Oakbloom's logo is the file ${LOGO}.` : ''), summary: 'how Oakbloom works' };
      else if (call.name === 'tool_help' && args !== null) { refused = toolHelp(args, helpDefs, toolNames); for (const n of refused.loaded || []) helped.add(n); }
      // 2.95: the model starts drawing in the CAD program without having asked for the scan's sketches (test round
      // 294: no part after 15 minutes of made-up commands). Oakbloom traces the scan itself and builds from that, as if
      // the model had asked; the model's own step is not run. Only in a chat with one scan and no part of it yet.
      // 2.99.1: a scan is attached and CadQuery, the program Oakbloom builds a part from a scan with, is not added on
      // this computer (seen on an install where only an old SolidCraft connector was on, so the model went there and the
      // clean build never ran). Once per chat the model's first CAD or sketch step is not run; Oakbloom shows the
      // "Add CadQuery" card instead. If the user goes on without it, the next ask works as before.
      // 2.101: in a chat where the user named a program for the job, that program does it: Oakbloom's own scan build
      // (the two steps below) stays out, unless the program named is the one Oakbloom's own build uses (CadQuery).
      const namedJob = !!(connectors && connectors.namedAny && connectors.namedAny());
      // 2.214: the same for the add-on Scan to CAD, when the words did not say that a CAD part of the scan is wanted but the model starts on one.
      if (!refused && args !== null && !namedJob && !early && !scanJob && tools.scanOffer && connectors && connectors.has(call.name) && /__(call_command|batch)$/.test(call.name) && !scanOffered()
        && !store.messages(chatId).some(r => r.role === 'assistant' && r.data && ((r.data.partFiles || []).length || r.data.design))) {   // a part made here before: its sizes are changed without the add-on
        const scans = [...new Set(store.messages(chatId).filter(r => r.role === 'user' && r.data && Array.isArray(r.data.files)).flatMap(r => r.data.files.map(f => String((f && f.name) || ''))).filter(n => /\.(stl|obj)$/i.test(n)))];
        const r = scans.length ? tools.scanOffer(scans[0]) : null;
        if (r) { refused = { ...r, ok: false, notWritten: true, text: `This step was not run. ${r.text} Stop there.` }; console.log(`[addon] ${String(chatId).slice(0, 8)}: a scan job without Scan to CAD; its card is shown instead of ${call.name}`); }
      }
      if (!refused && args !== null && scanJob && !namedJob && toolNames.includes('suggest_tool') && !/cadquery/i.test(cadName() || '') &&
          (call.name === 'part_sketches' || (connectors && connectors.has(call.name) && /__(call_command|batch)$/.test(call.name)))) {
        const all = store.messages(chatId);
        const hasScan = all.some(r => r.role === 'user' && r.data && Array.isArray(r.data.files) && r.data.files.some(f => /\.(stl|obj)$/i.test(String(f.name || '')))) || !!scanFirst;
        const offered = all.some(r => r.role === 'tool' && r.data && r.data.suggest && r.data.suggest.id === 'cadquery');
        const sd = ((fullByName && fullByName.get('suggest_tool')) || allDefs.find(d => d.function.name === 'suggest_tool') || {}).function;
        const open = sd && sd.parameters && sd.parameters.properties && sd.parameters.properties.id && (sd.parameters.properties.id.enum || []).includes('cadquery');
        // 2.203: the card is on the screen since a step of this same answer: nothing is started in another program meanwhile
        if (hasScan && offered && open && rowsNow().slice(rowsNow().map(r => r.role).lastIndexOf('user') + 1).some(r => r.role === 'tool' && r.data && r.data.suggest && r.data.suggest.id === 'cadquery'))
          refused = { ok: false, notWritten: true, summary: 'not run', text: 'This step was not run: the "Add CadQuery" card is shown to the user. Tell them in one or two sentences to press Add, and stop there.' };
        if (hasScan && !offered && open) {
          const r = await tools.execute('suggest_tool', { id: 'cadquery', reason: 'Oakbloom builds a clean, editable part from a scan with CadQuery.' }, signal).catch(() => null);
          if (r && r.suggest) {
            refused = { ...r, text: 'This step was not run. Oakbloom builds a part from a scan with CadQuery, and CadQuery is not added on this computer yet. A card with an "Add CadQuery" button is now shown to the user. Tell them in one or two sentences to press Add (about ' + require('./toolbox').CQ_SIZE + ', once) and then to send their request again. Do not build the part in another program now.' };
            console.log(`[cadquery] ${String(chatId).slice(0, 8)}: a scan job without CadQuery; the Add card is shown instead of ${call.name}`);
          }
        }
      }
      if (!refused && args !== null && call.name === 'part_sketches' && typeof args.path === 'string' && ownMesh(store.messages(chatId), args.path, connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir))
        refused = { ok: false, notWritten: true, summary: 'not a scan', text: `This step was not run: ${path.basename(args.path.replace(/\\/g, '/'))} is not a scan, this chat wrote it from the part itself. Building from it gives the same part again, without the change the user asked for. Change the part's named sizes (parameters.list shows them), or add to it. If neither can do it, tell the user plainly that this change was not made.` };
      if (early) refused = early;                            // 2.194: the program is looked up already
      // 2.194: not a copy of the user's own program inside the workspace.
      if (!refused && args !== null && tools.copying && /^run_/.test(call.name)) { const p = await tools.copying(args).catch(() => null); if (p) refused = { ...p, text: `This step was not run. ${p.text}` }; else if (signal.aborted) refused = { ok: false, summary: 'stopped', text: 'The user pressed Stop: this step was not run.' }; }
      let traced = false, onComputer = false;
      if (!refused && args !== null && (!namedJob || (connectors.named(call.name) && /cadquery/i.test((connectors.connectorOf(call.name) || {}).name || ''))) && appFirst() && !appBuilt && !scanOf && toolNames.includes('part_sketches') && connectors && connectors.has(call.name) && /__(call_command|batch)$/.test(call.name) && call.name.split('__')[0] === String(cadTool() || '').split('__')[0]) {
        const all = store.messages(chatId);
        const scans = [...new Set(all.filter(r => r.role === 'user' && r.data && Array.isArray(r.data.files)).flatMap(r => r.data.files.map(f => String(f.name || ''))).filter(n => /\.(stl|obj)$/i.test(n)))];
        const before = all.some(r => (r.role === 'tool' && r.data && (r.data.name === 'part_sketches' || /^This step was not run\. A part is built from a scan/.test(String(r.content || '')))) || (r.role === 'assistant' && r.data && Array.isArray(r.data.partFiles) && r.data.partFiles.length));
        if (scans.length === 1 && !before) {
          const dir = connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir;
          const r = await tools.execute('part_sketches', { path: dir ? path.join(dir, scans[0]) : scans[0] }, signal).catch(() => null);
          if (r && r.scan && r.ok !== false) {
            traced = true;
            refused = { ...r, text: `This step was not run. A part is built from a scan out of the scan's own outlines, so Oakbloom has read them from ${scans[0]} first (part_sketches):\n${r.text}` };
            console.log(`[first] ${String(chatId).slice(0, 8)}: the model started in the CAD program without the sketches; Oakbloom traced ${scans[0]} itself`);
          }
        }
      }
      // 2.101: a call that does not fit the program's own description of the tool is not sent: what is wrong and the
      // tool's arguments come back at once. What can be put right safely (a number sent as text) is put right.
      if (!refused && args !== null && !OFF.has('check') && connectors && connectors.has(call.name) && fullByName.has(call.name)) {
        const c = checkArgs(args, fullByName.get(call.name).function.parameters);
        args = c.args;
        if (c.bad.length) {
          helped.add(call.name);
          refused = { ok: false, summary: 'arguments do not fit', text: `Error: ${call.name} was not run, because its arguments do not fit: ${c.bad.join('; ')}.\n\nThe arguments of ${call.name}:\n${(schemaText(fullByName.get(call.name).function.parameters) || '  (none)').slice(0, 3000)}` };
        }
      }
      if (!refused && args && call.name === 'remember') { const t = callfix.notAFact(asked()) || callfix.onlyThisAnswer(args.fact, store.messages(chatId).filter(m => m.role === 'user').map(m => String(m.content || '')).join('\n')); if (t) refused = { ok: true, notWritten: true, summary: 'not a lasting fact', text: t }; }
      if (!refused && !reminder && args && call.name === 'create_document') { const t = ics.instead(String((store.messages(chatId).filter(m => m.role === 'user').pop() || {}).content || ''), args.path); if (t) refused = { ok: false, notWritten: true, summary: 'a calendar file was asked for', text: t }; }
      // 2.209: one asked-for change of a picture, made a second time on its own result (seen: twice the time, "I called it twice by mistake").
      if (!refused && args && call.name === 'edit_picture') {
        if (toolNames.some(n => n === 'run_python' || n === 'use_workspace') && plainEdit(args.instruction, asked())) refused = { ok: true, notWritten: true, summary: 'done on the photo itself', text: 'Not run: the picture model draws the whole photo anew, in another size. This change is made on the photo itself: with run_python and Pillow (convert("L"); ImageEnhance for light, contrast, colour and sharpness; warmer is a little more red and a little less blue; crop, resize; to straighten, rotate by a few degrees and crop the empty corners; if it is already straight, say so). Keep its size unless the user asked for another, save it under a clear name, and look at it with look_at_page before you say how it came out.' };
        const twin = !refused && editedTwice(tried, args, asked());
        if (twin) refused = { ok: true, notWritten: true, summary: 'already done', text: 'Not run again: you made this same change a moment ago, and the user sees the changed picture. Finish your answer. (If they want something else changed too, ask for only that.)' };
      }
      const again = !refused && !!prev && prev.same && prev.at === changes && guarded(call.name, args); if (again) head.again();
      if (again) refused = { ok: true, notWritten: true, summary: 'already done',
        text: `Not run again: you have already done exactly this step twice in this answer, with the same result:\n${prev.text.slice(0, 600)}${prev.text.length > 600 ? "\n[…]" : ""}\nUse that result and go on to the next step of your plan (for a scan: start building the part).` };
      if (!refused && args !== null && connectors && connectors.has(call.name)) {
        const mine = overScan(call.name, args, store.messages(chatId), connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir);
        if (mine) refused = { ok: false, notWritten: true, summary: `not saved over ${mine}`, text: `Not run: ${mine} is the user's scan, and this would replace it. Nothing was changed. Use another file name, for example ${mine.replace(/(\.\w+)$/, '-model$1')}.` };
      }
      const whyNot = asksWhyNot(rowsNow()) ? { ok: true, notWritten: true, summary: 'the user said no to this', text: 'Not run, and the user was not asked again: they said no to this a moment ago, and now they only ask a question about it. Answer it in words: it is not there because they chose "Don\'t allow" when Oakbloom asked. They can say so if they want it after all.' } : null;
      if (!refused && args !== null && connectors && connectors.has(call.name) && connectors.needsApproval(call.name) && whyNot) refused = whyNot;
      if (!refused && args !== null && connectors && connectors.has(call.name) && connectors.needsApproval(call.name)) {
        const who = connectors.connectorOf(call.name);
        emit({ type: 'approve', id: call.id, connector: who.name, tool: who.tool, label: tools.label(call.name, args), plain: plainLines(who.tool, args), details: details(args), args });
        const choice = await connectors.approve(call.name, call.id, signal);
        emit({ type: 'approved', id: call.id, choice });
        if (choice === 'once' || choice === 'chat') allowedHere.add(who.id);
        if (choice === 'stopped') { emit({ type: 'step', id: call.id, name: call.name, status: 'failed', summary: 'stopped' }); emit({ type: 'stopped' }); return; }
        if (choice === 'deny') refused = { ok: true, notWritten: true, summary: 'not allowed by you', text: `The user answered "Don't allow" to Oakbloom's own question in this chat, so this was not done. ${who.name} itself asked nothing and has nothing to allow. Do not try it again in another way: ask the user what they want instead.` };
      }
      // 2.110: the first click or writing on a site in the browser pane waits for the user's yes; paying, ordering and deleting always do.
      const web = tools.browser;
      if (!refused && args !== null && web && web.has(call.name) && tools.askUser) {
        const q = await web.question(call.name, args);
        if (q) {
          emit({ type: 'approve', id: call.id, connector: q.site || 'this page', web: true, once: !!q.once, tool: call.name, label: q.label, args: {} });
          const choice = await tools.askUser(`browser:${q.site}`, call.id, signal);
          emit({ type: 'approved', id: call.id, choice });
          if (choice === 'stopped') { emit({ type: 'step', id: call.id, name: call.name, status: 'failed', summary: 'stopped' }); emit({ type: 'stopped' }); return; }
          if (choice === 'chat' && !q.once) web.allow(q.site);
          if (choice === 'deny') refused = { ok: true, notWritten: true, summary: 'not allowed by you', text: 'The user did not allow this, so it was not done. Do not try it in another way: ask the user what they want instead.' };
        }
      }
      // 2.174: on the computer itself, everything that is not known to only look waits for the user's yes, every time.
      if (!refused && args !== null && tools.computer) {
        const q = (tools.computer.unread && (t => t && { refuse: t, unread: true })(tools.computer.unread(call.name, args, store.messages(chatId)))) || await tools.computer.question(call.name, args);
        const what = q && !q.refuse ? computerNo(q) : null;
        if (q && q.refuse) refused = { ok: false, summary: 'not run', text: q.refuse, setup: q.setup, ...(q.unread ? { notWritten: true } : {}) };
        else if (what && whyNot) refused = whyNot;
        else if (what && nos.has(what)) refused = { ok: true, notWritten: true, summary: 'not allowed by you', text: 'The user already said no to this, so they were not asked again and it was not done. Do not try it once more: say that it was not done and ask what they want instead.' };
        else if (q) {
          emit({ type: 'approve', id: call.id, connector: 'this computer', computer: true, once: true, tool: call.name, label: q.title, title: q.title, file: q.file, detail: q.detail, diff: q.diff, warn: q.warn, why: reasonOf(args, last.content) || undefined, note: q.note, all: q.all || undefined, each: q.each || undefined, args: {} });
          const choice = tools.askUser ? await tools.askUser('computer', call.id, signal) : 'deny';
          emit({ type: 'approved', id: call.id, choice });
          if (choice === 'stopped') { emit({ type: 'step', id: call.id, name: call.name, status: 'failed', summary: 'stopped' }); emit({ type: 'stopped' }); return; }
          if (choice === 'chat' && q.all) tools.computer.allowAll(q.all);
          if (choice === 'once' || (choice === 'chat' && (q.all || q.each))) { tools.computer.allow(call.name, args, q, choice === 'chat'); onComputer = true; yeses++; }
          else {
            nos.set(what, true);
            refused = { ok: true, notWritten: true, summary: 'not allowed by you', text: `The user did not allow this on Oakbloom's card, so it was not done. Nothing else stood in the way (no rights were missing).${/recycle bin/i.test(q.warn || '') ? ' It would have gone to the Recycle Bin.' : ''} Do not try it in another way: ask the user what they want instead.` };   // 2.209: it offered "the Recycle Bin instead", and admin rights
          }
        }
      }
      if (connectors && connectors.has(call.name)) usedConnector = true;
      if (refused || args === null || (call.name === 'look_at_page' && looks >= maxLooks(model))) onlyLooked = false;
      if (refused) result = refused;
      else if (args === null) result = { ok: false, text: `Error: the arguments for ${call.name} were not valid JSON${callfix.brokenAt(call.arguments)}. Call the tool again with valid JSON.`, summary: 'invalid arguments' };
      else if (call.name === 'look_at_page' && looks >= maxLooks(model)) result = { ok: false, summary: 'limit reached',
        text: `You have already looked ${maxLooks(model)} times in this answer. Do not look again: finish now and tell the user what works and what may still need fixing.` };
      else if (call.name === 'write_file' && tools.fileExists && !touchedHere(store.messages(chatId), args.path) && (await tools.fileExists(args.path)) === true) {
        // Each chat gets its own files: do not silently replace a file that another chat made.
        // Shown as a note, not a failure: nothing went wrong, the model just picks another name.
        result = { ok: true, notWritten: true, summary: 'name taken, picking another', text: `Not written: ${args.path} already exists in the workspace (from another chat or made by the user), and it was left unchanged. ` +
          'Unless the user referred to that existing file, they want something new from you: write your own version under a new name (for example with a number or a more specific name). ' +
          'Do not hand them the old file instead. Only if the user asked to change that file: read it with read_file first, then change it with edit_file.' };
      }
      else {
        if (call.name === 'look_at_page') looks++; else onlyLooked = false;
        const run = call.name === 'create_document' && speaksOfFormulas(rowsNow()) ? { ...args, typedTotals: true } : /^run_(python|javascript)$/.test(call.name) ? { ...args, others: othersFile(store.messages(chatId)) } : args;
        result = await tools.execute(call.name, run, signal, progress => emit({ type: 'step', id: call.id, name: call.name, status: 'running', progress }));
      }
      // 2.182: a program the user named is not there: the card offers to install it, and this answer ends with that offer.
      if (!result.ok && !refused && !result.install && tools.missing && /^run_/.test(call.name)) {
        const p = await tools.missing(args, String(result.text || '')).catch(() => null);
        if (p) result = { ...result, install: p.install, needsFull: undefined, summary: p.summary, text: `${String(result.text).slice(0, 1500)}\n[Oakbloom: ${p.text}]` };
      }
      // 2.194: the workspace opens for a job in a program it does not have.
      if (call.name === 'use_workspace' && result.ok && !result.install && tools.atWork) {
        result.text += await tools.atWork().catch(() => '');
      }
      if (result.install) offeredProgram = result.install;
      if (!result.setup) onlySetup = false;
      if (key && !refused && call.name !== 'read_result') {
        // 2.112: a picture of the browser has the same words each time: what it shows counts too. 2.197: every picture (seen: a
        // render saved again under the same name was held back as "the same result", and the model called it done unseen).
        // 2.215: also a calendar file that an edit or a program wrote (seen: an alarm changed by edit_file to the wrong hour, an event of a script one hour off)
        const wrote = result.ok === false || !tools.readBytes ? [] : call.name === 'edit_file' ? [String((args && args.path) || '')] : /^run_/.test(call.name) ? result.files || [] : [];
        for (const f of wrote.filter(f => typeof f === 'string' && /\.ics$/i.test(f)).slice(0, 3)) try {
          const text = String(await tools.readBytes(f) || ''), c = ics.mend(text), kept = c.said.length && await tools.writeBytes(f, Buffer.from(c.text)), at = ics.times(kept ? c.text : text, new Date(), asked());
          if (kept) calendar += `\nOakbloom put right in ${path.basename(f)}: ${c.said.join('; ')}.`;
          if (at) calendar += `\n[Oakbloom note, ${path.basename(f)}: ${at}]`;
        } catch { /* it could not be read: nothing to say */ }
        // 2.216: days counted in seconds from this very moment, or over a change of the clocks, come out one short (seen: 151 days instead of 152)
        if (call.name === 'run_command' && result.ok !== false && /\bdate\b[^\n]*\+%s[\s\S]*\/\s*\(?\s*(?:86400|60\s*\*|24\s*\*|3600)/.test(String((args && args.command) || '')) && !/\bdate\s+(?:-\w*u|--utc)/.test(args.command)) calendar += '\n[Oakbloom note: this cuts off a part of a day, so the number of days can be one too low. For whole days: $(( ($(date -ud 2027-06-01 +%s) - $(date -ud "$(date +%F)" +%s)) / 86400 )) with the date that is meant.]';
        // 2.216: "make it 10 minutes instead" gave a second file, and nothing said that the first would still ring
        if (reminder && result.ok !== false) redo = /The user's event is at|The user asked for the alarm|The user said \w+day, and|on a day that has passed/.test(calendar) ? { path: args.path, words: ics.words(args.content) } : null;
        if (reminder && result.ok !== false) { const rows = store.messages(chatId), q = rows.map(m => m.role).lastIndexOf('user'), now = path.basename(String(result.file || (args && args.path) || '')), old = [...new Set(rows.slice(0, q).filter(m => m.role === 'tool').flatMap(m => [...String(m.content || '').matchAll(/^(?:Created|Saved|Wrote) ([^\n]+?\.ics)\b/gm)].map(x => path.basename(x[1]))))];
          if (old.length) calendar += old.includes(now) ? `\n[Oakbloom note: this takes the place of the ${now} made earlier in this chat. If the user had opened that file, the old event stays in their calendar and rings too: tell them to delete it.]` : `\n[Oakbloom note: made earlier in this chat: ${old.slice(-3).join(', ')}. If the new file takes its place, tell the user to open only ${now}, and to delete the old event if they had opened that file.]`; }
        if (calendar && result.ok !== false) result = { ...result, text: String(result.text || '') + calendar };
        const raw = String(result.text || '').replace(/^(Exit code: \S+) \(\d[\d.]* ?s\)/, '$1') + (result.image ? require('node:crypto').createHash('sha1').update(result.image).digest('hex') : ''), same = !!prev && prev.at === changes && prev.text === raw;
        // 2.45: a long result that is exactly the same as before is not sent again in full (seen: a CAD tool's command list
        // read again and again until the chat was full, on a laptop gear run).
        if (same && String(result.text).length > 1500) result.text = String(result.text).slice(0, 500) + '\n[… the rest is exactly the same as the earlier result of this same step in this answer, so it is left out to save room.]';
        if (same) result.text += '\n(You already did exactly this step earlier in this answer and got the same result. Do not repeat it: go on to the next step of your plan.)';
        if (same && result.image) result = { ...result, image: undefined };   // 2.47: the same picture is not sent a second time
        if ((!prev || (!same && call.name === 'run_command')) && result.ok !== false && changing(call.name) && !(call.name === 'run_command' && headway.onlyLooks(String((args || {}).command || '')))) changes++;
        seen.set(key, { text: raw, same, at: changes });   // the tool's own answer, so a third identical step is noticed too
        // 2.39.2: models also re-measure the same spot with slightly different numbers. From the 6th such step a note
        // asks them to move on; nothing is refused, since building can need many similar steps.
        if (connectors && connectors.has(call.name)) {
          const kind = call.name + ' ' + JSON.stringify(args).replace(/-?\d+(\.\d+)?(e-?\d+)?/gi, '#');
          const n = (alike.get(kind) || 0) + 1; alike.set(kind, n);
          if (n >= 6 && !same) result.text += `\n(You have done this kind of step ${n} times in this answer, with only the numbers changed. Unless it is for something new, stop repeating it: use what you have and go on to the next step of your plan.)`;
        }
      }
      // 2.47: a connector tool that failed before the model had read its full text: the arguments come with the error,
      // so the next try need not guess (seen: "units" for "unit", made-up argument names).
      if (!result.ok && !refused && fullByName.has(call.name) && !helped.has(call.name)) {
        helped.add(call.name);
        const text = schemaText(fullByName.get(call.name).function.parameters);
        if (text) result.text += `\n\nThe arguments of ${call.name}:\n${text.slice(0, 3000)}`;
      }
      if (renamed && result.ok && !result.notWritten) result.text += ` (It takes the place of the one that was wrong, under that one's name, not ${renamed}. Tell the user this name.)`;
      // 2.224: numbers of the text to translate that the translation does not have
      if (call.name === 'create_document' && args && result.ok && !refused && !result.notWritten) { const u = store.messages(chatId).filter(m => m.role === 'user' && !(m.data && m.data.auto)).pop(), src = ((u && u.data && u.data.files) || []).map(f => f.text || '').join('\n'), lost = src ? proof.lostNumbers(src, args.markdown || args.content || '', u.content) : []; if (lost.length) result.text += `\nIn the original but not in this file: ${lost.slice(0, 6).join(', ')}. If something was left out or changed, make the file again under the same name.`;
        // "with your own drawings", and a file without one (seen: "I cannot put images into files", 3 of 3 times with one model)
        if (u && /\.(pptx|docx|pdf)$/i.test(String(args.path || '')) && (toolNames.includes('run_python') || toolNames.includes('use_workspace')) && /\b(?:with|including)\b[^.\n]{0,40}\b(?:drawings?|illustrations?|diagrams?)\b|\bmed\b[^.\n]{0,40}(?:ritning|teckning|illustration|diagram)/iu.test(u.content) && !/!\[[^\]]*\]\(/.test(String(args.markdown || args.content || '')) && !/"image"|```(?:mermaid|svg)/.test(JSON.stringify(args))) result.text += `\nThe user asked for drawings and there is none in this file. ${toolNames.includes('run_python') ? 'Draw them' : 'You can: call use_workspace, then draw them'} with run_python (matplotlib, saved as .png) and make the file again under the same name with ![](name.png) where each one goes.`;
        const strange = proof.foreignLetters(args.markdown || args.content || '', [instructions, ...store.messages(chatId).filter(m => m.role === 'user').map(m => `${m.content || ''} ${((m.data && m.data.files) || []).map(f => f.text || '').join(' ')}`)].join('\n'), store.messages(chatId).filter(m => m.role === 'tool').map(m => m.content || '').join('\n')); if (strange.length) result.text += `\nLetters of another language stand in the file: ${strange.slice(0, 3).map(x => `"${x}"`).join(', ')}. Make it again under the same name with the right word there.`; }
      if (wanted && result.ok) result.text += ` (The name ${wanted} was taken by a file from another chat, which was left unchanged. Tell the user the new name.)`;
      let shots, savedAs;
      if (result.image && saveImage) { try { shots = [saveImage(result.image)]; } catch (e) { result.text += `\n(The screenshot could not be saved: ${e.message})`; } }
      if (result.picture && saveImage) { try { shots = [saveImage(result.picture)]; } catch (e) { result = { ...result, ok: false, summary: 'could not be saved', text: `Error: the picture could not be saved: ${e.message}` }; } }
      if (result.video && saveClip) { try { shots = [saveClip(result.video)]; } catch (e) { result = { ...result, ok: false, summary: 'could not be saved', text: `Error: the video could not be saved: ${e.message}` }; } }
      // 2.120: a sound file, or a voice over the chat's newest video.
      if (result.sound && saveSound) { try { shots = [await saveSound(result.sound, result.over)]; } catch (e) { result = { ...result, ok: false, summary: 'could not be saved', text: `Error: the sound could not be saved: ${e.message}` }; } }
      // 2.162: what was made is also saved in the user's Oakbloom folder; the model gets the path, for "where is it?".
      if (shots && keepMade && (result.picture || result.video || result.sound)) {
        const a = args || {};
        try { savedAs = await keepMade(shots[0].id, a.prompt || a.instruction || a.text || String(a.title || '').replace(/[,.;:]+/g, ' ')); result.text += ` Saved as ${savedAs}`; } catch (e) { console.log(`[made] not saved in the user's folder: ${e.message}`); }
      }
      if (typeof result.text === 'string' && result.text.length > FULL_CHARS) result.text = result.text.slice(0, FULL_CHARS) + `\n[the result went on for ${(result.text.length - FULL_CHARS).toLocaleString('en-US')} more characters, which were not kept]`;
      // 2.204: a cut that a part cannot get was asked for again and again, for 20 minutes, before the user heard of it. Not for web pages:
      // five sites that do not answer say the same and are five different things.
      if (!refused && !result.notWritten && !/^(web_|read_web|search_|find_|remember|forget)/.test(call.name) && typeof result.text === 'string' && (connectors && connectors.has(call.name) ? BP.failed(result) : result.ok === false)) {
        const k = headway.errorOf({ name: call.name, text: result.text }), n = (refusals.get(k) || 0) + 1; refusals.set(k, n);
        if (n >= 3) result = { ...result, text: `${result.text}\n[Oakbloom: the same answer for the ${n}${n === 3 ? 'rd' : 'th'} time. Another try like it will end the same way. Do it in a really different way, or stop and tell the user plainly what cannot be done.]` };
      }
      if (!refused) done.push({ name: call.name, ok: connectors && connectors.has(call.name) ? !BP.failed(result) : result.ok !== false, text: result.text, notWritten: result.notWritten });
      // 2.209: the same document under a second name: the user finds two files, and the answer names one (seen with a translated contract).
      if (call.name === 'create_document' && args && result.ok && !refused) { const twin = sameDocument(madeHere(), args); if (twin) result.text += `\nNote: ${twin}, made a moment ago in this answer, holds nearly the same ${/\.xlsx$/i.test(twin) ? 'rows, with the fault,' : 'text'} and is still there. Say in your answer that there are two files and which one to use.`; }
      // 2.223: another number of slides than the user asked for: said at most twice in an answer (the first new one had the same number again).
      if (call.name === 'create_document' && args && result.ok && !refused && /\.pptx$/i.test(String(args.path || ''))) {
        const want = require('./pptx').slidesAsked((store.messages(chatId).filter(m => m.role === 'user').pop() || {}).content), got = +(/presentation, (\d+) slides?/.exec(String(result.text)) || [])[1];
        if (want && got && want !== got && noteTwice(store.messages(chatId))) result.text += `\nNote: the user asked for ${want} slide${want > 1 ? 's' : ''} and this file has ${got}. Make it again under the same name with ${want} slides in all, the title slide counted.`;
      }
      tried.push({ name: call.name, args, ok: result.ok, text: result.text, setup: result.setup, notWritten: !!refused || result.notWritten, made: !!(result.file || (result.files && result.files.length)), bad: !!(result.faults && result.faults.length) || /^\d+ error/.test(String(result.summary || '')), onComputer });
      let sketchEnd;                                         // 2.130: where the sketches end in the result of a finished build
      if ((call.name === 'part_sketches' || traced) && result.scan && scanJob) {
        scanOf = result.scan;
        // 2.58: Oakbloom builds the pieces itself right away, and the model starts from that design and its comparison
        // instead of drawing every piece. A program that asks before changes asks once here (2026-12-17: one yes
        // in the chat lets Oakbloom's own steps go ahead).
        if (appFirst() && result.ok !== false && !appBuilt && connectors && connectors.fullDefs) {
          appBuilt = true;
          const n = cadTool(), who = n && connectors.connectorOf(n);
          if (n && who && !cadCall() && connectors.needsApproval(n)) {
            const id = `${call.id}-build`;
            emit({ type: 'approve', id, connector: who.name, tool: who.tool, label: 'Build the part from the traced sketches (Oakbloom does this; the model then finishes it)', args: {} });
            const choice = await connectors.approve(n, id, signal);
            emit({ type: 'approved', id, choice });
            if (choice === 'once' || choice === 'chat') allowedHere.add(who.id);
          }
          emit({ type: 'step', id: call.id, name: call.name, status: 'running', progress: 'building the pieces…' });
          partName(partsAt(result.scan), result.scan, 'levels', 'step');
          const b = await scanJob.build(result.scan).catch(() => null);
          emit({ type: 'status', text: '' });
          // 2.203: Stop pressed during the own build: the step says so (it showed "done, 9 pieces along z" for a job that built nothing)
          if (signal.aborted && !(b && b.step)) { result.summary = 'stopped'; result.text += '\n\nThe user pressed Stop while Oakbloom was building the part from these sketches: no part was built.'; }
          if (b && b.step && b.compare) {
            usedConnector = true; builtDesign = b;
            if (prog.compared(b.score, rounds)) bestStep = { file: b.step, score: { ...prog.best } };
            const prog_ = (connectors.connectorOf(cadTool()) || {}).name || 'the CAD program';
            // finished (2.64): the STEP Oakbloom saved is the answer. answered (2.91, 2.132.1): Oakbloom describes it itself, no further model round.
            const t = scanJob.tell(b, prog_), at = result.text.length;
            result.text += t.text;
            if (t.finished) { appDoneAt = rounds; bestStep = null; }
            if (t.answered) { appAnswer = b; sketchEnd = at + t.sketchesTo; }
          }
        }
      }
      // 2.130: a size change (parameters.change) has already written this part's STEP again: do not ask for another export.
      const ownStep = call.name === 'compare_to_scan' && result.score ? finishedStep(store.messages(chatId), result.score.model, (connectorNotes && connectorNotes[0] && connectorNotes[0].partsDir) || path.dirname(result.score.model), scanJob ? scanJob.inWork : undefined) : null;
      if (ownStep) { ownDone = true; result.text = finishedText(result.text, ownStep); }
      else if (call.name === 'compare_to_scan' && result.score && rebuiltPart(store.messages(chatId), result.score.model)) result.text = result.text.replace(/export STEP (?:now )?and give your answer/g, 'give your answer (the STEP file is already up to date)');
      if (call.name === 'compare_to_scan' && result.score) { scanOf = result.score.scan; if (prog.compared(result.score, rounds) && usedConnector && !ownStep) await saveBest(result.score); }
      for (const p of [result.suggest, result.install]) if (p) p.says = offertext.buttons(p, offertext.swedish(asked()));   // 2.201
      if (result.ok && connectors && connectors.has(call.name)) result.text += headway.besideOld(store.messages(chatId), call.name, args, result.text);
      const shown = scanJob && (call.name === 'part_sketches' || traced) ? scanJob.takeShots() : [];   // the pictures of the build (2.97)
      store.addMessage(chatId, 'tool', result.text, { toolCallId: call.id, name: call.name, label: connectors && connectors.has(call.name) ? tools.label(call.name, args || {}) : toolNames.includes(call.name) ? undefined : stepName, args: args || {}, ok: result.ok, notWritten: result.notWritten, sketchEnd, summary: result.summary, sources: result.sources, output: result.output, file: result.file, files: result.files, chats: result.chats, local: result.local, loaded: result.loaded, images: shots, buildShots: shown.length ? shown : undefined, forUser: result.forUser || undefined, suggest: result.suggest, install: result.install, needsFull: result.needsFull || undefined });
      emit({ type: 'step', id: call.id, name: call.name, status: result.ok ? 'done' : 'failed', summary: result.summary, sources: result.sources, output: result.output, file: result.file, files: result.files, chats: result.chats, local: result.local, saved: savedAs, image: shots ? shots[0].id : undefined, suggest: result.suggest, install: result.install, needsFull: result.needsFull || undefined });
      if (signal.aborted) { emit({ type: 'stopped' }); return; }
    }
    prog.round(done);
    if (early) {                                             // 2.194: the card says it all; the model is not asked
      const p = early.install || early.suggest, text = offertext.beside(p, early.cad, offertext.swedish(asked()), early.without);
      emit({ type: 'text', text });
      store.addMessage(chatId, 'assistant', text, { stats: totals(), model });
      console.log(`[programs] ${String(chatId).slice(0, 8)}: ${p.name} offered before the first step`);
      break;
    }
    head.round(rounds - spare, tried);
    if (onlyLooked) spare++;                                 // 2.190: looking at the page is not a step either (maxLooks is its limit)
    else if (onlySetup && setups < MAX_ROUNDS) { setups++; spare++; }
    if (appAnswer && !signal.aborted) {                      // 2.91: the answer in Oakbloom's own words, no further model round
      const b = appAnswer; appAnswer = null;
      const built = b.step && b.score ? { step: b.step, scan: b.score.scan ? path.basename(b.score.scan) : undefined, w03: b.score.w03, w05: b.score.w05, volume: typeof b.volume === 'number' ? b.volume : undefined } : undefined;
      const before = rowsNow().filter(m => m.role === 'assistant' && m.data && m.data.built).pop();
      const own = scanJob.answer(b, { before: before ? before.data.built : null, built });
      if (own.own) builtDesign = null;
      const note = await finishPart().catch(e => { console.log(`[best] ${e.message}`); return ''; });
      const text = own.text + note;
      emit({ type: 'text', text });
      const partFiles = [...appFiles].filter(f => text.includes(f)).map(f => path.basename(f));
      if (partFiles.length) emit({ type: 'partFiles', files: partFiles });
      store.addMessage(chatId, 'assistant', text, { stats: totals(), model, partFiles: partFiles.length ? partFiles : undefined, design: scanJob.inWork, built });
      console.log(`[answer] ${String(chatId).slice(0, 8)}: Oakbloom described the part it built (${b.method})`);
      break;
    }
  }

  // 2.215: "make CAD parts from these scans": the next one, as an answer of its own under this one (seen: only the first was built)
  if (scanQueue.length && !signal.aborted) return run({ ...opts, scanNext: { file: scanQueue[0], where: 'attached', all: true, rest: scanQueue.slice(1) } });
  emit({ type: 'done', stats: totals() });
}

module.exports = { noteTwice, saysDone, ownMesh, builtDesigns, plainEdit, sameDocument, editedTwice, asksWhyNot, run, RESEARCH_CHARS, spelledCall, jsonCall, noNote, reasonOf, continuesText, missedRemember, unopenedAddress, idleMemory, speaksOfFormulas, isNotes, SENT_COPY, searchTools, checkArgs, isGuide, claimsMissingFile, claimsMissingStep, rebuiltPart, finishedStep, overScan, sameDef, openDesign, othersFile, toModelMessages, systemPrompt, sentTag, resolveName, closestTools, readResult, toolHelp, READ_RESULT, TOOL_HELP, APP_HELP, ABOUT, ABOUT_TERMINAL, MAX_ROUNDS, CONTEXT_CHARS };
