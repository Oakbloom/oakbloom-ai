// 2.201: what Oakbloom itself writes in the chat beside a card for a program, and what the card's buttons say for the user.
// The model has no part in these texts, so they follow the user's language here: Swedish for Swedish, English for the rest.
'use strict';
const W = s => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'giu');
const SV = W('och|att|det|som|för|på|med|inte|ett|jag|mig|dig|mitt|kan|vill|ska|skulle|hur|vad|gör|göra|är|har|av|till|från|här|hjälpa|hjälp|snälla|installera|använd|använda|behöver|åt|rita|tack'),
  EN = W('the|and|a|an|is|to|of|that|for|with|not|it|you|me|my|can|could|would|how|what|make|help|please|want|need|use|install|from|this|draw|thanks');
const NEAR = /[æø]|(?<!\p{L})(?:jeg|ikke|hvordan|af|og|ich|und|der|que|para|avec|vous)(?!\p{L})/iu;      // Danish, Norwegian and others share small words with it
const swedish = t => { const s = String(t || '').slice(0, 2000), n = re => (s.match(re) || []).length; return n(SV) > n(EN) && !NEAR.test(s); };
const english = t => { const s = String(t || '').slice(0, 2000), n = re => (s.match(re) || []).length; return n(EN) >= 2 && n(EN) > 2 * n(SV) && !NEAR.test(s); };   // 2.209

const NO = ['Go on without it.', 'Fortsätt utan det.'], goesWithout = t => NO.includes(String(t || '').trim());      // the button's message, see buttons()
// The answer beside the card. without: they said no to working in that program on this computer. p: the card (programs.js, toolbox.js); cad: the CAD program that was asked for, if the card is CadQuery's.
function beside(p, cad, sv, without = false) {
  if (p.id === 'scan-to-cad') { const big = /CadQuery/.test(String(p.size)), mb = String(p.size || '').replace(/^about /, '').replace(/ with .*/, ''); return sv      // 2.214
    ? `För att göra en CAD-del av skanningen behövs tillägget Scan to CAD${big ? ` (ungefär ${mb.replace('.', ',')} tillsammans med CadQuery, en gång)` : ' (under 1 MB, en gång)'}. Knappen på kortet lägger till det och fortsätter sedan med jobbet.`
    : `Making a CAD part from the scan needs the add-on Scan to CAD (${big ? `about ${mb} together with CadQuery` : 'under 1 MB'}, once). The button on the card adds it and then goes on with the job.`; }
  const size = String(p.size || '').replace(/ \(.*/, '');
  if (cad && without) return sv
    ? `Då gör jag delen själv med CadQuery i stället, och du kan öppna STEP-filen i ${cad}. Knappen på kortet lägger till CadQuery (${size.replace('about', 'ungefär').replace('.', ',')}, en gång) och fortsätter sedan med jobbet.`
    : `Then I make the part myself with CadQuery instead, and you can open its STEP file in ${cad}. The button on the card adds CadQuery (${size}, once) and then goes on with the job.`;
  if (cad !== undefined) return sv
    ? `${cad ? `Jag hittade inte ${cad} på den här datorn, så jag kan inte arbeta i det. Jag kan göra delen själv med CadQuery i stället, och du kan öppna STEP-filen i ${cad}. ` : ''}Knappen på kortet lägger till CadQuery (${size.replace('about', 'ungefär').replace('.', ',')}, en gång) och fortsätter sedan med jobbet.`
    : `${cad ? `I did not find ${cad} on this computer, so I cannot work in it. I can make the part myself with CadQuery instead, and you can open its STEP file in ${cad}. ` : ''}The button on the card adds CadQuery (${size}, once) and then goes on with the job.`;
  if (p.connect) return sv
    ? `${p.name} finns på den här datorn men är inte anslutet till Oakbloom. Knappen på kortet ansluter det, sedan kan jag arbeta i ${p.name}.`
    : `${p.name} is on this computer but not connected to Oakbloom. The button on the card connects it, and then I can work in ${p.name}.`;
  if (p.turnOn) return sv
    ? `För att installera ${p.name} behöver jag arbeta på själva datorn, och "This computer" är avstängt i den här chatten. Knappen på kortet slår på det och fortsätter där: jag tar reda på hur det installeras, och du godkänner varje ändring.`
    : `To install ${p.name} I have to work on the computer itself, and "This computer" is off in this chat. The button on the card turns it on and goes on there: I look up how it is installed, and you allow each change.`;
  if (p.already) return sv
    ? `${p.name} är redan installerat på den här datorn: du hittar det bland dina program. Knappen på kortet fortsätter i "This computer", om jag ska göra något i det.`
    : `${p.name} is already installed on this computer: you find it among your apps. The button on the card goes on in "This computer", if you want me to do something in it.`;
  if (p.installed) return sv
    ? `${p.name} finns på den här datorn, men den här chatten arbetar i en avskild arbetsyta som inte når det. Knappen på kortet fortsätter i "This computer", där jag kan använda det.`
    : `${p.name} is on this computer, but this chat works in a sealed workspace that cannot reach it. The button on the card goes on in "This computer", where I can use it.`;
  return sv ? `${p.name} är inte installerat på den här datorn. Knappen på kortet installerar det${p.only ? '' : ' och fortsätter sedan med jobbet'}.`
    : `${p.name} is not installed on this computer. The button on the card installs it${p.only ? '' : ' and then goes on with the job'}.`;
}

// The messages the buttons send in the user's name: { go, no }.
function buttons(p, sv) {
  const no = NO[sv ? 1 : 0], starts = String(p.start || '').includes(' ') ? p.start : '';
  if (p.connect) return { no, go: sv ? `${p.name} är anslutet. Använd ${p.name} till det jag bad om.` : `${p.name} is connected. Use ${p.name} for what I asked.` };
  if (p.id === 'scan-to-cad') return { no, go: sv ? `Scan to CAD är tillagt. Gör CAD-delen av skanningen${p.file ? ` ${p.file}` : ''}.` : `Scan to CAD is added. Make the CAD part from the scan${p.file ? ` ${p.file}` : ''}.` };
  if (p.id) return { no, go: sv ? `${p.name} är tillagt. Använd ${p.name} till det jag bad om.` : `${p.name} is added. Use ${p.name} for what I asked.` };
  if (p.already) return { no, go: sv ? `Visa att ${p.name} fungerar på den här datorn, och säg hur jag startar det.` : `Check that ${p.name} works on this computer, and tell me how to start it.` };
  if (p.installed) return { no, go: sv ? `Använd ${p.name} på den här datorn till det jag bad om.${starts ? ` Det startas med: ${starts}` : ''}` : `Use ${p.name} on this computer for what I asked.${starts ? ` It starts with: ${starts}` : ''}` };
  if (p.turnOn) return { no, go: sv ? `Installera ${p.name} på den här datorn. Ta först reda på hur tillverkaren själv installerar det här.` : `Install ${p.name} on this computer. First look up its maker's own way to install it here.` };
  return { no, go: sv ? `Ja, installera ${p.name} med det här kommandot${p.only ? '' : ' och använd det sedan till det jag bad om'}: ${p.command}` : `Yes, install ${p.name} with this command${p.only ? '' : ', then use it for what I asked'}: ${p.command}` };
}
// 2.204: what the model reads after a no to CadQuery. Left alone it wrote a mesh program of its own for half an hour and said last that there is no STEP file.
const NO_CAD = ' [Oakbloom: no CAD program is available in this chat, so no STEP file can be made. Say that first. Then give the exact steps and sizes to draw the part in a CAD program of the user\'s own, ' +
  'and offer to make it as an STL mesh with a script, which takes longer. Start on the mesh only if the user asked for an STL.]';
const noCad = (rows, i) => { if (!goesWithout(rows[i].content)) return ''; while (--i >= 0 && rows[i].role !== 'user') { const s = rows[i].data && rows[i].data.suggest; if (s) return s.id === 'cadquery' ? NO_CAD : ''; } return ''; };
module.exports = { noCad, goesWithout, swedish, english, beside, buttons };
