// When does an answer claim a file that was never made?  node claim_unit.js
const assert = require('assert'); const { claimsMissingFile: c } = require('../app/core/lib/agent.js');
const u = { role: 'user', data: {} }, t = name => ({ role: 'tool', data: { name } });
for (const s of ['I have created a PowerPoint presentation file for you titled "X".', "I've made the Word document.", 'Jag har skapat en PowerPoint-presentation på 6 bilder.', 'Jag har uppdaterat din PowerPoint-presentation.', 'I made **budget.xlsx** with two sheets.', 'Filen rapport.docx finns. Jag har nu lagt till en bild i presentationen.'])
  assert(c(s, [u]), s);
for (const s of ['You can make a PowerPoint in three steps.', 'I have created a short poem for you.', 'Save it as report.docx in Word.', 'I can create a Word document if you want.', 'Excel is a spreadsheet program.', 'Vill du att jag gör en presentation?', 'In 2019 I think Excel was updated.'])
  assert(!c(s, [u]), s);
const said = 'I have created the presentation deck.pptx.';
assert(!c(said, [u, t('create_document')])); assert(!c(said, [u, t('run_python')])); assert(c(said, [t('create_document'), u])); assert(c(said, [u, t('web_search')]));
assert(c(said, [u, { role: 'tool', data: { name: 'create_document', ok: false } }])); assert(c(said, [u, { role: 'tool', data: { name: 'create_document', ok: true, notWritten: true } }]));
// 2.49: retelling an earlier chat is not a claim about this one
assert(!c('In that chat I\'ve made heat-pumps.pptx with 4 slides.', [u, t('search_chats'), t('read_chat')]));
// 2.56: an answer that says the STEP is there when no export to STEP ran
const { claimsMissingStep: st } = require('../app/core/lib/agent.js');
const tc = (name, args, ok = true) => ({ role: 'tool', data: { name, args, ok } });
const stepSaid = ['Done. The model matches well enough. **What I made:** `race-bracket.step` in your Parts folder.', 'I have exported the STEP file to Parts/gear.step.', 'Klart. Jag har sparat STEP-filen.'];
for (const x of stepSaid) { assert(st(x, [u]), x); assert(st(x, [u, tc('compare_to_scan', { model: 'a.stl' })]), x); }
for (const x of stepSaid) {
  assert(!st(x, [u, tc('solidcraft__call_command', { command: 'file.export_step', args: { path: 'C:/p/gear.step' } })]), x);
  assert(!st(x, [u, tc('solidcraft__batch', { commands: [{ command: 'file.export_step', args: { path: 'x.stp' } }] })]), x);
  assert(st(x, [u, tc('solidcraft__call_command', { command: 'file.export_step', args: { path: 'g.step' } }, false)]), 'a failed export does not count');
  assert(st(x, [tc('solidcraft__call_command', { command: 'file.export_step' }), u]), 'an export before the user message does not count');
}
for (const x of ['Shall I export a STEP file?', 'I will export the STEP next.', 'The plate is 40 x 20 mm.', 'Done. I made the STL for checking.']) assert(!st(x, [u]), x);
// 2.101: the word "step" is not the file kind (test round 2101: "Step 1 … the mesh was exported" set off the STEP nudge)
for (const x of ['Step 1: I read the guidance. Step 2: the mesh was exported successfully.', 'First step: done. The sketch was mirrored and saved.']) assert(!st(x, [u]), x);
for (const x of ['I saved it as a step file.', 'The Step-file is exported.']) assert(st(x, [u]), x);
console.log('CLAIM TESTS PASSED');
