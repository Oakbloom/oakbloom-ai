// 2.117: a model whose chat template has thinking levels but no way to stop thinking (Muse Glimmer 1.5) gets its lowest
// level where Oakbloom wants no thinking. Sent "none", the engine left it at its own setting, which is its highest.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const t = require('../app/core/lib/thinking');
t.configure(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oak117-')), 'model-thinking.json'));
const props = (levels, tmpl) => ({ props: async () => ({ chat_template: tmpl, chat_template_caps: { supports_reasoning_effort: levels.length > 0, reasoning_effort_levels: levels } }) });
const NONE = { reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } };
(async () => {
  assert.deepStrictEqual(t.off('new'), NONE);   // not known yet: as before
  await t.learn(props(['low', 'medium', 'high', 'xhigh'], "{%- set reasoning_effort = reasoning_effort | default('xhigh', true) -%}"), 'glimmer');
  assert.deepStrictEqual(t.off('glimmer'), { reasoning_effort: 'low' });
  assert.deepStrictEqual(t.requestFields('off', 'glimmer'), { reasoning_effort: 'low' });
  assert.deepStrictEqual(t.quick('glimmer', 1000), { reasoning_effort: 'low', max_tokens: 1500 });
  assert.deepStrictEqual(t.info('glimmer'), { known: true, canThink: true, less: 'low', more: 'xhigh', always: true });
  // Models that can stop: nothing changes (Qwen 4 has "none" as a level, others a switch in the template or no levels).
  await t.learn(props(['none', 'low', 'high', 'xhigh'], '{% if reasoning_effort %}'), 'qwen');
  await t.learn(props(['low', 'high'], '{% if enable_thinking %}'), 'switch');
  await t.learn(props([], '{% if enable_thinking %}'), 'gemma');
  for (const m of ['qwen', 'switch', 'gemma']) {
    assert.deepStrictEqual(t.off(m), NONE); assert.strictEqual(t.info(m).always, false);
    assert.deepStrictEqual(t.quick(m, 24), { ...NONE, max_tokens: 24 });
  }
  console.log('t117_thinking_unit: ok');
})();
