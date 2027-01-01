// Loaded before the Core (node -r) by compare.js --effort LEVEL: chats at the default Thinking choice ask for this level, to try another default.
'use strict';
const thinking = require('../../app/core/lib/thinking'), plain = thinking.requestFields;
thinking.requestFields = (choice, model) => (choice === 'off' || choice === 'less' || choice === 'more' ? plain(choice, model) : { reasoning_effort: process.env.OAK_TEST_EFFORT });
