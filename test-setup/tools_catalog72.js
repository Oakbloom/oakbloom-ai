// 2.72 test catalog (OAK_TEST_TOOLS): the 2.40 test tools with the 2.72 offers. demo and helper are built in (like
// SolidCraft and uv), npxdemo is a registry tool Oakbloom knows how to set up (like Playwright), needer is retired
// (like Git and Blender: no longer offered, kept only while added).
const base = require('./tools_catalog');
const offers = { npxdemo: { offer: 'registry', registryName: 'io.github.x/npxdemo' }, needer: { offer: 'retired' }, bad: { offer: 'retired' }, nodigest: { offer: 'retired' }, needsprog: { offer: 'retired' }, addondemo: { offer: 'retired' }, pagedemo: { offer: 'retired' } };
module.exports = base.map(t => ({ ...t, ...(offers[t.id] || {}) }));
