// 2.215: "Show in folder" on Windows with a space in the path (a user name of two words): Explorer opened Documents and selected nothing,
// because the quotes stood around "/select,…" instead of around the path. Tried by hand in a real Windows; here only what Explorer is given.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), { selectArgs } = require('../app/core/lib/platform');
assert.deepStrictEqual(selectArgs('C:\\Users\\First Last\\Oakbloom\\Parts\\plate, 2-levels.step'), ['/select,"C:\\Users\\First Last\\Oakbloom\\Parts\\plate, 2-levels.step"']);
assert.deepStrictEqual(selectArgs('C:/Users/x/a.step'), ['/select,"C:\\Users\\x\\a.step"']);
assert.deepStrictEqual(selectArgs('C:\\a" /root,C:\\b'), ['/select,"C:\\a \\root,C:\\b"'], 'a quote cannot end the path');
assert(/execFile\('explorer\.exe', selectArgs\(file\), \{ windowsVerbatimArguments: true \}/.test(fs.readFileSync(path.join(__dirname, '../app/core/lib/platform.js'), 'utf8')), 'given as it is, without quotes from Node');
console.log('t234_show_in_folder_unit: 4 passed');
