// Scan to CAD, an add-on to Oakbloom AI: a clean, editable CAD part from a 3D scan (STL or OBJ).
// open(<the app's core/lib>) gives what the app uses:
//   DEFS, has, label, execute  - the model's two tools for a scan: find_features and part_sketches
//   steps                      - the steps from scan to part, for the model (only in a chat with a 3D part and a CAD program)
//   job(ctx)                   - Oakbloom's own build of the part, with no words for the model (lib/build.js)
// Its Python (cad/) runs inside the app's CAD program: the app's core/cad/oak_cq.py hands every scan.* command to cad/oak_scan.py.
// What it uses of the app: lib/parts3d.js and lib/partjob.js there, and oak_cq.py's design (see cad/oak_scan.py). When any of this
// changes, "api" in addon.json and API in the app's lib/addons.js go up together.
'use strict';
const path = require('node:path');

const steps = "Turning a scan into a CAD part, in small steps:\n1. Look first: call view_part with the scan file, then find_features with it (flat faces, holes, hole circles and teeth, measured in one step). Say what the part is and check the counts against the picture. Do not measure the file again yourself.\n2. Call part_sketches with the scan file. Oakbloom then builds the part from it in the CAD program, compares it with the scan and tells you what is left to do, if anything. Do not draw the part yourself before that.\n3. Only if the part was not built: build exactly those sketches, the pieces first, then the cuts, then holes across the slicing direction from find_features. Keep hole sizes as measured. Export STEP and STL into the Parts folder and call compare_to_scan with the STL and the scan file.\n4. When the comparison says the part matches or is good enough, stop. Otherwise fix the places it lists that are real features and compare again, at most 3 times.\n5. Finish: name the STEP file and say what was measured, what was guessed and what the comparison showed. Never say the scan confirms a feature that the comparison marks as off.";

const DEFS = [
  { type: 'function', function: { name: 'find_features', description: 'Measure a scan (or any STL/OBJ part) in one step: Oakbloom finds its flat faces (direction, position, size), round holes and bosses (diameter, axis, length, keyways), hole circles (count and pitch circle) and teeth (count, tip and root diameter), in the part\'s own axes. Use it right after view_part, before measuring anything else.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The STL or OBJ file.' } }, required: ['path'] } } },
  // 2.50 (lib/sketches.js): the outlines themselves, as sketch points.
  { type: 'function', function: { name: 'part_sketches', description: 'Get a scan\'s outlines as ready sketches: each solid piece of the part with its outline as sketch points, and the holes with their depth (a gear comes as one tooth gap to cut and repeat). Use it after find_features and draw these points instead of working out an outline yourself.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The STL or OBJ file.' }, along: { type: 'string', enum: ['x', 'y', 'z'], description: 'Slicing direction; normally left out' } }, required: ['path'] } } },
];
const NAMES = new Set(DEFS.map(d => d.function.name));
const off = n => String(process.env.OAK_OFF || '').split(',').includes(n);

function open(appLib) {
  require('./host').use(appLib);
  return {
    DEFS, steps,
    has: name => NAMES.has(name),
    label: (name, args) => `${name === 'find_features' ? 'Finding faces and holes' : 'Tracing outlines'}: ${path.basename(String(args.path || ''))}`,
    // file: the scan's full path. The result as the app's own tools give theirs, with data: what was measured (not for the model).
    execute(name, file, args = {}) {
      if (name === 'find_features') return require('./lib/features').find(file);
      return require('./lib/sketches').find(file, { along: args.along, measure: !off('edges') });
    },
    job: ctx => require('./lib/build').job(ctx),
  };
}

module.exports = { open };
