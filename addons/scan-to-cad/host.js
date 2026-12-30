// The app this add-on runs in: lib('parts3d') is the app's core/lib/parts3d.js. The app says where that is when it opens the
// add-on (index.js); in a checkout of the repository, where tests load these files on their own, it is app/core/lib.
'use strict';
const path = require('node:path');
let dir = path.join(__dirname, '..', '..', 'app', 'core', 'lib');
module.exports = { use: d => { dir = d; }, lib: name => require(path.join(dir, name)) };
