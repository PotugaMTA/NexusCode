import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import https from 'node:https';
import dns from 'node:dns';
import { isPublicAddress, publicLookup } from '../src/core/public-http.ts';
import { htmlToText, webFetchTool } from '../src/tools/web.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import type { ToolContext } from '../src/tools/types.ts';

const context: ToolContext = {
  cwd: process.cwd(), home: process.cwd(), signal: new AbortController().signal,
  sessionId: 'web-test', config: DEFAULT_CONFIG, approve: async () => 'deny',
  recordEdit() {}, setTodos() {}, getTodos: () => [],
};

test('malformed numeric HTML entities do not crash document extraction', () => {
  assert.equal(htmlToText('<p>&#999999999; &#x110000; &#0; &#65;</p>'), '� � � A');
});

// Transport doubles ensure the suite never contacts a website or a private host.
function transport(t: TestContext, responses: Array<{
  status?: number; headers?: Record<string, string>; chunks?: Buffer[];
}>) {
  const calls: string[] = [];
  const streams: PassThrough[] = [];
  t.mock.method(globalThis, 'fetch', async () => new Response('unprotected old transport', {
    headers: { 'content-type': 'text/plain' },
  }));
  t.mock.method(https, 'get', ((url: URL, _options: unknown, callback: (res: unknown) => void) => {
    calls.push(url.href);
    const item = responses.shift() ?? {};
    const response = Object.assign(new PassThrough(), {
      statusCode: item.status ?? 200, statusMessage: 'OK',
      headers: item.headers ?? { 'content-type': 'text/plain' },
    });
    streams.push(response);
    const request = new EventEmitter();
    queueMicrotask(() => {
      callback(response);
      for (const chunk of item.chunks ?? [Buffer.from('hello')]) response.write(chunk);
      response.end();
    });
    return request;
  }) as typeof https.get);
  return { calls, streams };
}

test('WebFetch refuses IPv6 loopback, mapped IPv4 and credential-bearing URLs', async (t) => {
  const { calls } = transport(t, []);
  for (const url of ['https://[::1]/', 'https://[::ffff:127.0.0.1]/',
    'https://[fc00::1]/', 'https://0.0.0.0/', 'https://100.64.0.1/',
    'https://user:password@example.com/']) {
    const result = await webFetchTool.run(context, { url });
    assert.equal(result.isError, true, url);
  }
  assert.equal(calls.length, 0);
});

test('WebFetch validates redirect destinations before making the next request', async (t) => {
  const { calls, streams } = transport(t, [{ status: 302, headers: { location: 'https://127.0.0.1/private' } }]);
  const result = await webFetchTool.run(context, { url: 'https://example.com/start' });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 1);
  assert.equal(streams[0]?.destroyed, true);
});

test('WebFetch follows relative public redirects and reports the final URL', async (t) => {
  const { calls } = transport(t, [{ status: 302, headers: { location: '/docs' } }, {}]);
  const result = await webFetchTool.run(context, { url: 'https://example.com/start' });
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls, ['https://example.com/start', 'https://example.com/docs']);
  assert.match(result.output, /URL: https:\/\/example.com\/docs/);
});

test('WebFetch stops responses exceeding its byte budget', async (t) => {
  const { streams } = transport(t, [{ chunks: [Buffer.alloc(1_100_000), Buffer.alloc(1_100_000)] }]);
  const result = await webFetchTool.run(context, { url: 'https://example.com/huge' });
  assert.equal(result.isError, true);
  assert.match(result.output, /too large/i);
  assert.equal(streams[0]?.destroyed, true);
});

test('WebFetch rejects domains resolving to private addresses at connection time', async (t) => {
  t.mock.method(dns, 'lookup', ((_host: string, _opts: unknown, callback: Function) => {
    callback(null, [{ address: '127.0.0.1', family: 4 }]);
  }) as typeof dns.lookup);
  t.mock.method(globalThis, 'fetch', async () => new Response('unprotected old transport', {
    headers: { 'content-type': 'text/plain' },
  }));
  const result = await webFetchTool.run(context, { url: 'https://private.example.test/' });
  assert.equal(result.isError, true);
  assert.match(result.output, /private|public/i);
});

test('public IP classification accepts global addresses and rejects special-use ranges', () => {
  for (const address of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111']) {
    assert.equal(isPublicAddress(address), true, address);
  }
  for (const address of ['::', '::1', '::ffff:8.8.8.8', 'fe80::1', 'fc00::1',
    '2001:db8::1', '2002:7f00:1::', '3fff::1', '192.0.2.1', '198.18.0.1',
    '169.254.169.254', '224.0.0.1', 'not-an-address']) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test('DNS lookup passes only validated records to the socket, including all-address mode', async (t) => {
  let lookups = 0;
  t.mock.method(dns, 'lookup', ((_host: string, _opts: unknown, callback: Function) => {
    lookups += 1;
    callback(null, [{ address: '1.1.1.1', family: 4 }, { address: '2606:4700::1111', family: 6 }]);
  }) as typeof dns.lookup);
  const results = await new Promise((resolve, reject) => {
    publicLookup('example.test', { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses));
  });
  assert.deepEqual(results, [{ address: '1.1.1.1', family: 4 }, { address: '2606:4700::1111', family: 6 }]);
  assert.equal(lookups, 1);
});

test('DNS responses mixing public and private records are rejected', async (t) => {
  t.mock.method(dns, 'lookup', ((_host: string, _opts: unknown, callback: Function) => {
    callback(null, [{ address: '1.1.1.1', family: 4 }, { address: '10.0.0.1', family: 4 }]);
  }) as typeof dns.lookup);
  await assert.rejects(new Promise((resolve, reject) => {
    publicLookup('example.test', {}, (error, address) => error ? reject(error) : resolve(address));
  }), /public addresses/);
});

test('WebFetch rejects HTTPS downgrade redirects and redirect loops', async (t) => {
  const { calls } = transport(t, [{ status: 302, headers: { location: 'http://example.com/' } }]);
  const result = await webFetchTool.run(context, { url: 'https://example.com/' });
  assert.match(result.output, /downgrade/);
  assert.equal(calls.length, 1);
});

test('WebFetch bounds a public redirect loop', async (t) => {
  const { calls } = transport(t, Array.from({ length: 7 }, () => ({ status: 302, headers: { location: '/' } })));
  const result = await webFetchTool.run(context, { url: 'https://example.com/' });
  assert.match(result.output, /Too many redirects/);
  assert.equal(calls.length, 6);
});

test('WebFetch does not start a request after cancellation', async (t) => {
  const { calls } = transport(t, []);
  const signal = AbortSignal.abort();
  const result = await webFetchTool.run({ ...context, signal }, { url: 'https://example.com/' });
  assert.equal(result.isError, true);
  assert.equal(calls.length, 0);
});
