import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { validateProviderURL } from '../src/core/provider-url.ts';
import { AnthropicProvider, toProviderError } from '../src/llm/anthropic.ts';
import { OpenAiProvider } from '../src/llm/openai.ts';
import { createProvider, PROVIDER_BASE_URLS } from '../src/llm/index.ts';
import { credentialFor } from '../src/core/auth.ts';

test('provider URLs require HTTPS except exact loopback and reject embedded credentials', () => {
  assert.equal(validateProviderURL(' https://example.com/v1/ '), 'https://example.com/v1');
  assert.equal(validateProviderURL('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
  for (const url of ['http://example.com/v1', 'http://localhost.evil.test', 'https://user:secret@example.com',
    'https://example.com?key=secret', 'https://example.com/#secret', 'file:///tmp/api', 'invalid']) {
    assert.throws(() => validateProviderURL(url));
  }
});

test('provider errors redact echoed keys before truncating the message', () => {
  const secret = 'fake-api-secret-123456';
  const error = toProviderError(401, JSON.stringify({ error: { message: 'x'.repeat(590) + secret } }), [secret]);
  assert.ok(!error.message.includes('fake-api'));
  const raw = toProviderError(400, `Rejected ${secret}\x1b[2J`, [secret]);
  assert.ok(!raw.message.includes(secret));
  assert.ok(!raw.message.includes('\x1b'));
});

test('new provider presets support model discovery and streamed chat with bearer auth', async t => {
  let chats = 0;
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, 'Bearer fixture-key');
    if (request.url === '/v1/models') {
      response.setHeader('content-type', 'application/json');
      response.end('{"data":[{"id":"fixture-model"}]}');
    } else {
      assert.equal(request.url, '/v1/chat/completions');
      chats++;
      response.setHeader('content-type', 'text/event-stream');
      response.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  for (const id of ['xai', 'together', 'fireworks']) {
    assert.ok(PROVIDER_BASE_URLS[id]?.startsWith('https://'));
    const provider = createProvider({ id, apiKey: 'fixture-key', baseURL: `http://127.0.0.1:${address.port}/v1` });
    assert.deepEqual(await provider.listModels!(), [{ id: 'fixture-model' }]);
    let text = '';
    for await (const event of provider.chat({ model: 'fixture-model', system: '', messages: [], tools: [] }))
      if (event.type === 'text') text += event.text;
    assert.equal(text, 'OK');
  }
  assert.equal(chats, 3);
});

test('generic custom key never overrides or leaks to another provider', () => {
  const generic = process.env.NEXUSCODE_API_KEY;
  const specific = process.env.OPENAI_API_KEY;
  try {
    process.env.NEXUSCODE_API_KEY = 'custom-only-test-key';
    process.env.OPENAI_API_KEY = 'openai-only-test-key';
    assert.equal(credentialFor('openai')?.apiKey, 'openai-only-test-key');
    assert.equal(credentialFor('custom')?.apiKey, 'custom-only-test-key');
    assert.notEqual(credentialFor('ollama')?.apiKey, 'custom-only-test-key');
  } finally {
    if (generic === undefined) delete process.env.NEXUSCODE_API_KEY; else process.env.NEXUSCODE_API_KEY = generic;
    if (specific === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = specific;
  }
});

test('authenticated model requests never follow redirects, including x-api-key', async t => {
  let destinationHits = 0;
  const server = createServer((request, response) => {
    if (request.url === '/destination') { destinationHits++; response.end('{"data":[]}'); }
    else { response.writeHead(307, { location: '/destination' }); response.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseURL = `http://127.0.0.1:${address.port}`;
  for (const provider of [new AnthropicProvider({ apiKey: 'test-secret', baseURL }),
    new OpenAiProvider({ apiKey: 'test-secret', baseURL })]) {
    await assert.rejects(() => provider.listModels());
  }
  assert.equal(destinationHits, 0);
});
