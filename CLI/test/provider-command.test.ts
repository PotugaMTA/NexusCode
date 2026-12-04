import test from 'node:test';
import assert from 'node:assert/strict';
import { findCommand } from '../src/commands/index.ts';
import type { CommandHost } from '../src/cli/host.ts';

test('/provider uses the destination model and rejects missing models or unknown providers', async () => {
  const calls: string[][] = [];
  const errors: string[] = [];
  const host = { providerId: 'ollama', model: 'local-only',
    config: { providers: { together: { model: 'configured-cloud' } } },
    ui: { error: (message: string) => errors.push(message) },
    setModel: async (model: string, provider: string) => { calls.push([model, provider]); },
  } as unknown as CommandHost;
  const command = findCommand('provider')!;
  await command.run(host, ['together']);
  await command.run(host, ['xai']);
  await command.run(host, ['unknown']);
  assert.deepEqual(calls, [['configured-cloud', 'together']]);
  assert.equal(errors.length, 2);
});
