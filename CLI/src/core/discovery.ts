/** Live model discovery for a configured provider. */
import type { Config } from './config.ts';
import { credentialFor, isKeyless } from './auth.ts';
import { createProvider, providerLabel } from '../llm/index.ts';
import type { RemoteModel } from '../llm/types.ts';

export interface DiscoveryResult {
  models: RemoteModel[];
  error?: string;
  provider: string;
}

/** Ask the provider what it serves. Never throws; failures come back as `error`. */
export async function discoverModels(providerId: string, config: Config): Promise<DiscoveryResult> {
  const credential = credentialFor(providerId);
  if (!credential && !isKeyless(providerId)) {
    return { models: [], provider: providerId, error: `no key for ${providerLabel(providerId)}` };
  }
  let provider;
  try {
    provider = createProvider(
      { id: providerId, apiKey: credential?.apiKey, baseURL: config.providers?.[providerId]?.baseURL ?? credential?.baseURL },
      config,
    );
  } catch (error) {
    return { models: [], provider: providerId, error: (error as Error).message };
  }
  if (!provider.listModels) {
    return { models: [], provider: providerId, error: 'this provider does not expose a model list' };
  }
  try {
    const models = await provider.listModels();
    return { models, provider: providerId };
  } catch (error) {
    return { models: [], provider: providerId, error: (error as Error).message };
  }
}
