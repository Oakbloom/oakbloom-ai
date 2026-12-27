// 2.40 test catalog (OAK_TEST_TOOLS) with OAK_TEST_TOOL_SOURCES=http://127.0.0.1:9940: a local server (python -m
// http.server 9940 in /tmp/t40/srv, filled by t40_tools.js) answers like npm, PyPI and GitHub, and every connector is
// the fake CAD server, so the whole flow runs without the real programs.
const path = require('path');
const FAKE = path.join(__dirname, 'fake_mcp.js');
const conn = name => () => ({ name, command: process.execPath, args: [FAKE], ask: 'changes' });
const base = { licence: 'MIT', size: '1 KB', home: 'https://example.com' };
module.exports = [
  { ...base, id: 'demo', name: 'Demo CAD', what: 'A test CAD program that the model can build boxes in.', kind: 'download', exe: 'demo-cli.exe',
    source: { type: 'github', repo: 'x/demo', asset: /^demo-[\d.]+\.zip$/ }, connector: conn('Demo CAD') },
  { ...base, id: 'helper', name: 'Helper', what: 'Runs the tools that need it.', kind: 'download', helper: true, exe: 'demo-cli.exe',
    source: { type: 'pypi', pkg: 'helper', wheel: /win_amd64\.whl$/ } },
  { ...base, id: 'needer', name: 'Needs helper', what: 'A tool that needs the helper first.', kind: 'uvx', needs: ['helper'],
    // Like Git: it runs with the helper's program, so a helper update must move it along (the path is only carried here).
    source: { type: 'pypi', pkg: 'needer' }, fallback: '2.0', connector: (dir, ctx) => ({ name: 'Needs helper', command: process.execPath, args: [FAKE, '--with', ctx.exeOf('helper')], ask: 'changes' }) },
  { ...base, id: 'npxdemo', name: 'Npm tool', what: 'A tool that npm fetches.', kind: 'npx', source: { type: 'npm', pkg: 'npxdemo' }, fallback: '1.0.0', connector: conn('Npm tool') },
  { ...base, id: 'bad', name: 'Broken download', what: 'Its checksum is wrong, so it must be refused.', kind: 'download', exe: 'demo-cli.exe',
    source: { type: 'github', repo: 'x/bad', asset: /\.zip$/ }, connector: conn('Broken') },
  { ...base, id: 'nodigest', name: 'No checksum', what: 'GitHub gives no checksum, so it must be refused.', kind: 'download', exe: 'demo-cli.exe',
    source: { type: 'github', repo: 'x/nodig', asset: /\.zip$/ }, connector: conn('No checksum') },
  { ...base, id: 'needsprog', name: 'Needs a program', what: 'Needs a program that is not installed.', kind: 'npx', program: 'not-there-at-all.exe',
    note: 'Install Not-there first (example.com).', source: { type: 'npm', pkg: 'needsprog' }, fallback: '1.0', connector: conn('Needs a program') },
  // 2.41: a tool with an add-on step inside its program (like Blender and FreeCAD).
  { ...base, id: 'addondemo', name: 'Add-on tool', what: 'Has an add-on inside its program, like Blender.', kind: 'npx', source: { type: 'npm', pkg: 'npxdemo' }, fallback: '1.0.0',
    connector: conn('Add-on tool'), setup: async h => { h.tell('Putting the add-on in place…'); return { ok: true, text: 'Open Add-on tool: the add-on starts its server by itself.' }; },
    undo: async () => 'The add-on stays in Add-on tool: switch it off there if you like.' },
  // 2.44: a tool that works through a web page (like ScanRuler): Oakbloom keeps the page hidden and shows it live.
  { ...base, id: 'pagedemo', name: 'Page tool', what: 'Works through a web page, like ScanRuler.', kind: 'npx', source: { type: 'npm', pkg: 'npxdemo' }, fallback: '1.0.0',
    connector: () => ({ name: 'Page tool', command: process.execPath, args: [path.join(__dirname, 'fake_page_mcp.js')], ask: 'changes' }),
    livePage: { url: 'http://127.0.0.1:9946/', origin: 'http://127.0.0.1:9946', statusTool: 'pagetool_status', openTool: 'pagetool_open', permissions: ['localNetworkAccess'], waitSeconds: 4 } },
];
