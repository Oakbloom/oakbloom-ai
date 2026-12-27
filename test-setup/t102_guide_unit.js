// 2.102: which tools Setup's Test may read as the program's own guidance (only looking, no arguments needed).
'use strict';
const assert = require('node:assert');
const { guideTool } = require('../app/core/lib/mcp');
const t = (name, extra = {}) => ({ name, inputSchema: { type: 'object', properties: {} }, ...extra });
assert.ok(guideTool(t('get_server_instructions')));
assert.ok(guideTool(t('get_reconstruction_guidance', { inputSchema: { type: 'object', properties: { topics: { type: 'array' } } } })));
assert.ok(guideTool(t('skill_reference', { annotations: { readOnlyHint: true } })));
assert.ok(!guideTool(t('skill_reference')), 'not marked as only looking and not a get_ name');
assert.ok(!guideTool(t('run_workflow')), 'a name that acts');
assert.ok(!guideTool(t('get_guide', { inputSchema: { type: 'object', properties: { topic: {} }, required: ['topic'] } })), 'needs an argument');
assert.ok(!guideTool(t('fit_plane', { annotations: { readOnlyHint: true } })), 'not guidance');
assert.ok(require('../app/core/lib/agent').isGuide('quicksurface__get_server_instructions'), 'the tool loop uses the same names');
console.log('T102 GUIDE TESTS PASSED');
