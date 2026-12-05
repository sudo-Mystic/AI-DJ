// Session-only credentials; never send a key to a different provider.
const STORE = 'aidj_provider_config';
export const loadConfig = () => {
  try {
    const saved = sessionStorage.getItem(STORE);
    if (saved) return JSON.parse(saved);
    const legacy = atob(sessionStorage.getItem('aidj_key') || '');
    return { provider: legacy ? 'anthropic' : '', key: legacy, model: '' };
  } catch { return { provider: '', key: '', model: '' }; }
};
export const saveConfig = (config) => {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(config));
    sessionStorage.removeItem('aidj_key');
  } catch { /* ignore */ }
};
export const loadKey = () => loadConfig().key || '';
export const keyHeader = () => {
  const { provider, key, model } = loadConfig();
  return {
    ...(provider ? { 'x-dj-provider': provider } : {}),
    ...(provider && provider !== 'default' && provider !== 'ollama' && key?.trim() ? { 'x-dj-key': key.trim() } : {}),
    ...(provider && provider !== 'default' && provider !== 'ollama' && key?.trim() && model?.trim() ? { 'x-dj-model': model.trim() } : {}),
  };
};
