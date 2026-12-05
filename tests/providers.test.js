import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProvider, structuredCall, PROVIDERS } from '../lib/providers.js';

test('default, legacy and explicit provider modes', () => {
  assert.equal(resolveProvider({}, {}), null);
  assert.equal(resolveProvider({ provider: 'default' }, { OPENAI_API_KEY: 'server' }), null);
  assert.equal(resolveProvider({ legacyKey: 'sk-ant-abcdefghijklmnopqrstuvwxyz' }, { DJ_PROVIDER: 'openai' }).provider, 'anthropic');
  assert.equal(resolveProvider({}, { DJ_PROVIDER: 'openai', OPENAI_API_KEY: 'secret' }).provider, 'openai');
  assert.equal(resolveProvider({ provider: 'gemini' }, { GEMINI_API_KEY: 'server-key' }).planner, 'gemini-3.5-flash-lite');
  assert.equal(resolveProvider({ provider: 'gemini' }, { GEMINI_API_KEY: 'server-key', GEMINI_MODEL: 'configured-model' }).planner, 'configured-model');
  assert.throws(() => resolveProvider({ provider: 'openai' }, {}), { status: 401 });
  assert.throws(() => resolveProvider({ provider: '__proto__' }, {}), { status: 400 });
  assert.throws(() => resolveProvider({ provider: 'ollama' }, {}), { status: 400 });
  assert.equal(resolveProvider({ provider: 'ollama' }, { OLLAMA_ENABLED: 'true' }).provider, 'ollama');
  assert.throws(() => resolveProvider({ provider: 'openai', model: 'custom' }, { OPENAI_API_KEY: 'server' }), { status: 400 });
  assert.equal(resolveProvider({ provider: 'openai', key: 'user', model: 'gpt-4.1' }, { OPENAI_API_KEY: 'server' }).planner, 'gpt-4.1');
});

for (const provider of ['openai','gemini','openrouter','groq','ollama']) {
  test(provider + ' sends structured tool calls and parses results', async () => {
    const config = resolveProvider({ provider, key: provider === 'ollama' ? '' : 'test-key' }, { OLLAMA_ENABLED: 'true' });
    const mock = async (url, options) => {
      assert.equal(url, PROVIDERS[provider].url + '/chat/completions');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, provider === 'ollama' ? undefined : 'Bearer test-key');
      const body = JSON.parse(options.body);
      assert.equal(body.tools[0].function.name, 'return_plan');
      if (provider !== 'ollama') assert.equal(body.tool_choice.function.name, 'return_plan');
      return { ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ function: { name: 'return_plan', arguments: '{"setName":"test"}' } }] } }] }) };
    };
    assert.deepEqual(await structuredCall(config, 'planner', 'system','user','return_plan',{ type:'object' },100,mock), { setName:'test' });
  });
}
test('provider failures and malformed output do not leak response text', async () => {
  const c = resolveProvider({ provider: 'openai', key: 'test-key' }, {});
  const args = [c,'planner','system','user','result',{type:'object'},100];
  await assert.rejects(structuredCall(...args, async () => ({ok:false,status:429})), {status:429});
  await assert.rejects(structuredCall(...args, async () => ({ok:true,json:async()=>({choices:[]})})), {status:502});
});
