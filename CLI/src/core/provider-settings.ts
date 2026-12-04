import { credentialFor, isKeyless, saveCredential } from './auth.ts';
import { defaultModelFor, loadConfig, saveConfig } from './config.ts';
import { PROVIDER_PRESETS, PROVIDER_BASE_URLS } from '../llm/index.ts';
import { validateProviderURL } from './provider-url.ts';

/** Safe DTO for UI clients: never return a key, including a masked key. */
export function providerSettings() {
  const { config } = loadConfig();
  return PROVIDER_PRESETS.map(preset => {
    const credential = credentialFor(preset.id);
    let baseURL = config.providers[preset.id]?.baseURL ?? credential?.baseURL ?? PROVIDER_BASE_URLS[preset.id] ?? '';
    try { if (baseURL) baseURL = validateProviderURL(baseURL); } catch { baseURL = ''; }
    return { id: preset.id, label: preset.label, local: !!preset.local,
      baseURL,
      model: config.providers[preset.id]?.model ?? (config.provider === preset.id ? config.model : defaultModelFor(preset.id)),
      hasKey: !!credential, keySource: credential?.source ?? null };
  });
}

export function configureProvider(input: unknown): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected provider settings as an object.');
  const value = input as Record<string, unknown>;
  const { id, model, baseURL, apiKey } = value;
  if (typeof id !== 'string' || !PROVIDER_PRESETS.some(preset => preset.id === id)) throw new Error('Unknown provider.');
  if (typeof model !== 'string' || !model.trim() || model.length > 200 || /[\x00-\x1f\x7f]/.test(model)) throw new Error('Enter a valid model ID.');
  if (typeof baseURL !== 'string') throw new Error('Enter the provider base URL.');
  const url = validateProviderURL(baseURL);
  if (apiKey !== undefined && typeof apiKey !== 'string') throw new Error('Invalid API key.');
  const supplied = typeof apiKey === 'string' ? apiKey.trim() : '';
  const current = credentialFor(id);
  const localCustom = id === 'custom' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  if (!supplied && !current && !isKeyless(id) && !localCustom) throw new Error('An API key is required for this provider.');
  const { config } = loadConfig();
  if (supplied) saveCredential(id, supplied, url);
  else if (localCustom && !current) saveCredential(id, 'local', url);
  config.providers[id] = { ...config.providers[id], baseURL: url, model: model.trim() };
  config.provider = id;
  config.model = model.trim();
  saveConfig(config);
}
