import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PROVIDER_PRESETS, PROVIDER_LABELS, providerPreset, isLocalProvider } from '../src/llm/index.ts';
import { DEFAULT_CONFIG, defaultModelFor } from '../src/core/config.ts';
import { MODELS, modelsFor, resolveModel } from '../src/core/models.ts';
import { probeLocalRuntime, LOCAL_RUNTIMES } from '../src/core/local.ts';
import { completionScript, completionWords, detectShell, installCompletion } from '../src/cli/completion.ts';

test('providers are ordered local -> free -> paid', () => {
  const groups = PROVIDER_PRESETS.map((preset) => preset.group);
  const firstFree = groups.indexOf('free');
  const firstPaid = groups.indexOf('paid');
  assert.ok(groups.lastIndexOf('local') < firstFree);
  assert.ok(firstFree < firstPaid);
  assert.equal(isLocalProvider('ollama'), true);
  assert.equal(isLocalProvider('lmstudio'), true);
  assert.equal(isLocalProvider('groq'), false);
  assert.equal(providerPreset('gemini')?.free, true);
});

test('every preset has a label and the known local runtimes are present', () => {
  assert.equal(defaultModelFor('nexuslocal'), 'nexus-python-v1');
  assert.equal(resolveModel('nexuslocal', 'nexus-python-v1').contextWindow, 1024);
  assert.equal(isLocalProvider('nexuslocal'), true);
  for (const preset of PROVIDER_PRESETS) {
    assert.ok(PROVIDER_LABELS[preset.id], `missing label for ${preset.id}`);
    assert.ok(preset.blurb.length > 0);
  }
  for (const runtime of LOCAL_RUNTIMES) {
    assert.ok(PROVIDER_PRESETS.some((preset) => preset.id === runtime.id));
  }
});

test('free providers have free-tier models and sane defaults', () => {
  for (const provider of ['groq', 'gemini', 'mistral', 'cerebras']) {
    const models = modelsFor(provider);
    assert.ok(models.length > 0, `no models for ${provider}`);
    assert.ok(models.some((model) => model.freeTier), `${provider} has no free-tier model`);
    const fallback = defaultModelFor(provider);
    assert.ok(models.some((model) => model.id === fallback), `default model missing for ${provider}`);
  }
  const local = modelsFor('lmstudio')[0];
  assert.equal(local?.local, true);
  assert.equal(resolveModel('lmstudio', 'whatever-model').contextWindow, 128_000);
});

test('every provider default model exists in the catalog', () => {
  for (const preset of PROVIDER_PRESETS) {
    const models = modelsFor(preset.id);
    // Local runtimes and custom endpoints list their models at runtime.
    if (!models.length) continue;
    const fallback = defaultModelFor(preset.id);
    assert.ok(
      models.some((model) => model.id === fallback),
      `default model ${fallback} missing from the catalog for ${preset.id}`,
    );
  }
});

test('the registry has no accidental duplicate id within a provider', () => {
  const seen = new Set<string>();
  for (const model of MODELS) {
    const key = `${model.provider}:${model.id}`;
    assert.equal(seen.has(key), false, `duplicate ${key}`);
    seen.add(key);
  }
});

test('local probe reads an OpenAI-style /v1/models endpoint', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder-7b' }, { id: 'llama-3.2-3b' }] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const spec = LOCAL_RUNTIMES.find((runtime) => runtime.id === 'lmstudio')!;
    const result = await probeLocalRuntime(spec, 1500, `http://127.0.0.1:${port}`);
    assert.equal(result.available, true);
    assert.deepEqual(result.models, ['qwen2.5-coder-7b', 'llama-3.2-3b']);
    assert.equal(result.baseURL, `http://127.0.0.1:${port}/v1`);
  } finally {
    server.close();
  }
});

test('local probe fails cleanly when nothing is listening', async () => {
  const spec = LOCAL_RUNTIMES.find((runtime) => runtime.id === 'vllm')!;
  const result = await probeLocalRuntime(spec, 500, 'http://127.0.0.1:9');
  assert.equal(result.available, false);
  assert.ok(result.error);
  assert.deepEqual(result.models, []);
});

test('completion scripts mention commands, providers and themes', () => {
  const bash = completionScript('bash');
  assert.match(bash, /complete -F _nexuscode_completions nexuscode/);
  assert.match(bash, /--provider/);
  assert.match(bash, /groq/);
  assert.match(bash, /nexuscode __complete sessions/);

  const zsh = completionScript('zsh');
  assert.match(zsh, /#compdef nexuscode/);
  assert.match(zsh, /_arguments/);

  const fish = completionScript('fish');
  assert.match(fish, /complete -c nexuscode/);
});

test('completion words include the new providers and themes', () => {
  assert.ok(completionWords('providers').includes('ollama'));
  assert.ok(completionWords('providers').includes('groq'));
  assert.ok(completionWords('themes').includes('nexus'));
  assert.ok(completionWords('models').includes('gemini-2.5-flash'));
});

test('shell detection understands SHELL paths', () => {
  assert.equal(detectShell({ SHELL: '/bin/zsh' }), 'zsh');
  assert.equal(detectShell({ SHELL: '/usr/bin/bash' }), 'bash');
  assert.equal(detectShell({ SHELL: '/usr/bin/fish' }), 'fish');
});

test('completion install writes the script and hooks rc once', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-completion-'));
  const first = installCompletion('bash', { home, write: true });
  assert.equal(existsSync(first.path), true);
  assert.match(readFileSync(first.path, 'utf8'), /_nexuscode_completions/);
  const rc = readFileSync(join(home, '.bashrc'), 'utf8');
  assert.match(rc, /# >>> nexuscode completion >>>/);
  assert.equal(first.wroteRc, true);

  const second = installCompletion('bash', { home, write: true });
  const rcAgain = readFileSync(join(home, '.bashrc'), 'utf8');
  assert.equal(rcAgain.split('# >>> nexuscode completion >>>').length - 1, 1);
  assert.equal(second.wroteRc, true);
});

test('zsh install targets a file named _nexuscode', () => {
  const home = mkdtempSync(join(tmpdir(), 'nexus-zsh-'));
  const result = installCompletion('zsh', { home });
  assert.match(result.path, /_nexuscode$/);
  assert.equal(result.wroteRc, false);
});

test('config defaults enable parallelism and subagents', () => {
  assert.equal(DEFAULT_CONFIG.agent.parallel, true);
  assert.ok(DEFAULT_CONFIG.agent.maxConcurrency >= 2);
  assert.ok(DEFAULT_CONFIG.agent.subagentMaxTurns >= 4);
});
