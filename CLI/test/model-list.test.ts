import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('model discovery emits clean JSON for Desktop, including empty lists and failures', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-models-'));
  let status = 200;
  let data: { id: string }[] = [{ id: 'local-coder' }];
  const server = createServer((request, response) => {
    assert.equal(request.url, '/v1/models');
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ data }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ providers: { ollama: { baseURL: `http://127.0.0.1:${address.port}/v1` } } }));
  const cli = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));
  async function run() {
    const child = spawn(process.execPath, ['--experimental-strip-types', cli,
      'models', '--remote', '--provider', 'ollama', '--output-format', 'json'],
    { cwd: dir, env: { ...process.env, NEXUSCODE_HOME: dir }, timeout: 10000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject); child.once('close', resolve);
    });
    return { code, stdout, stderr };
  }
  const result = await run();
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), data);
  data = [];
  assert.deepEqual(JSON.parse((await run()).stdout), []);
  status = 503;
  const failure = await run();
  assert.equal(failure.code, 1);
  assert.equal(failure.stdout, '');
  assert.match(failure.stderr, /503/);
});
