// Joining a continued answer to the part before it (2.31.1).  node test-setup/t311_join_unit.js
const src = require('fs').readFileSync(require('path').join(__dirname, '../app/core/ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const m = /function joinContinued[\s\S]*?\n}\n/.exec(src)[0];
const joinContinued = new Function(m + 'return joinContinued;')();
const a = require('assert');
a.strictEqual(joinContinued('text\n\n-', 'Fortifications'), ' Fortifications');
a.strictEqual(joinContinued('text\n  *', 'Item'), ' Item');
a.strictEqual(joinContinued('text\n3.', 'Third'), ' Third');
a.strictEqual(joinContinued('ending the', ' Union'), ' Union');
a.strictEqual(joinContinued('ending th', 'e Union'), 'e Union', 'mid-word stays joined');
a.strictEqual(joinContinued('a - b', 'c'), 'c', 'a dash inside a line is not a marker');
a.strictEqual(joinContinued('-', 'x'), ' x');
console.log('join unit passed');
