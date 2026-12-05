import Anthropic from '@anthropic-ai/sdk';

// Only deployment-controlled URLs: never accept an endpoint from the browser.
export const PROVIDERS = Object.freeze({
  anthropic: { key: 'ANTHROPIC_API_KEY', model: 'claude-sonnet-4-6', fast: 'claude-haiku-4-5-20251001' },
  openai: { key: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
  gemini: { key: 'GEMINI_API_KEY', url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite' },
  openrouter: { key: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1-mini' },
  groq: { key: 'GROQ_API_KEY', url: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  ollama: { key: 'OLLAMA_API_KEY', url: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' },
});

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

export function resolveProvider({ provider, key, model, legacyKey } = {}, env = process.env) {
  if (provider === 'default') return null;
  if (key && !provider) throw failure(400, 'Select a provider for your API key.');
  const selected = provider || (legacyKey ? 'anthropic' : env.DJ_PROVIDER || 'anthropic');
  if (!Object.hasOwn(PROVIDERS, selected)) throw failure(400, 'Unknown AI provider.');
  const spec = PROVIDERS[selected];
  if (key && legacyKey) throw failure(400, 'Use only one API key header.');
  if (legacyKey && selected !== 'anthropic') throw failure(400, 'Legacy key requires Anthropic.');
  const supplied = (key || legacyKey || '').trim();
  if (supplied.length > 2048 || /[\s\x00-\x1f\x7f]/.test(supplied)) throw failure(400, 'Invalid API key format.');
  if (supplied && selected === 'anthropic' && !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(supplied)) {
    throw failure(400, 'That Anthropic API key looks invalid.');
  }
  const local = selected === 'ollama';
  if (local && env.OLLAMA_ENABLED !== 'true' && env.DJ_PROVIDER !== 'ollama') {
    throw failure(400, 'Ollama is not enabled on this server.');
  }
  if (local && supplied) throw failure(400, 'Ollama credentials must be configured on the server.');
  const secret = supplied || env[spec.key] || (selected === 'gemini' ? env.GOOGLE_API_KEY : '') || '';
  if (!secret && !local) {
    if (!provider && !model) return null;
    throw failure(401, 'Add an API key for the selected provider.');
  }
  const override = (model || '').trim();
  if (override && (!supplied || local || override.length > 160 || !/^[\w./:+-]+$/.test(override))) {
    throw failure(400, 'Model override requires your own cloud API key and a valid model ID.');
  }
  const prefix = selected.toUpperCase();
  const planner = override || env[prefix + '_PLANNER_MODEL'] || env[prefix + '_MODEL'] || spec.model;
  const fast = override || env[prefix + '_FAST_MODEL'] || env[prefix + '_MODEL'] || (local ? planner : spec.fast || planner);
  return { provider: selected, key: secret, planner, fast, url: local ? env.OLLAMA_BASE_URL || spec.url : spec.url };
}

export async function structuredCall(config, tier, system, user, name, schema, maxTokens = 900, fetcher = globalThis.fetch) {
  // Preserve the old direct-call signature for consumers of dj-agents.
  const c = typeof config === 'string' || config == null
    ? resolveProvider({ provider: 'anthropic', key: config }) : config;
  const model = tier === 'fast' ? c.fast : c.planner;
  if (c.provider === 'anthropic') {
    try {
      const response = await new Anthropic({ apiKey: c.key, timeout: 25000, maxRetries: 0 }).messages.create({
        model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }],
        tools: [{ name, description: 'Return structured DJ data.', input_schema: schema }],
        tool_choice: { type: 'tool', name },
      });
      const result = response.content.find(b => b.type === 'tool_use' && b.name === name)?.input;
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw failure(502, 'DJ agent returned no result.');
      return result;
    } catch (err) {
      throw failure(err.status || 502, 'Anthropic DJ request failed.');
    }
  }
  const body = {
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    tools: [{ type: 'function', function: { name, description: 'Return structured DJ data.', parameters: schema } }],
    // Ollama supports tools but not forced tool_choice across all models.
    ...(c.provider === 'ollama' ? {} : { tool_choice: { type: 'function', function: { name } } }),
    ...(c.provider === 'openai' ? { max_completion_tokens: maxTokens * 3 } : { max_tokens: maxTokens * 3 }),
  };
  let response;
  try {
    response = await fetcher(c.url.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: 'Bearer ' + c.key } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw failure(502, 'DJ provider connection failed.');
  }
  if (!response.ok) throw failure(response.status, 'DJ provider request failed.');
  try {
    const payload = await response.json();
    const call = payload.choices?.[0]?.message?.tool_calls?.find(t => t.function?.name === name);
    const raw = call?.function?.arguments;
    const result = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch {
    throw failure(502, 'DJ provider returned invalid structured data.');
  }
}
