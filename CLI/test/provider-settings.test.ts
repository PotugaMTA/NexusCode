import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url));
test('configure providers over stdin without exposing keys, and preserve keys on edits', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-providers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env: NodeJS.ProcessEnv = { ...process.env, NEXUSCODE_HOME: dir };
  for (const key of Object.keys(env)) if (/API_KEY|NEXUSCODE_PROVIDER|NEXUSCODE_BASE_URL|NEXUSCODE_MODEL/.test(key)) delete env[key as keyof typeof env];
  const run = (args: string[], input = '') => spawnSync(process.execPath,
    ['--experimental-strip-types', cli, ...args], { cwd: dir, env, input, encoding: 'utf8', timeout: 10000 });
  const save = (value: unknown) => run(['providers', 'configure', '--stdin', '--output-format', 'json'], JSON.stringify(value));
  const secret = 'fake-settings-secret-12345';
  const settings = { id: 'together', model: 'test-model', baseURL: 'https://api.together.ai/v1/', apiKey: secret };
  const result = save(settings);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { saved: true });
  assert.ok(!result.stdout.includes(secret));
  const list = run(['providers', '--output-format', 'json']);
  assert.equal(list.status, 0, list.stderr);
  assert.ok(!list.stdout.includes(secret));
  assert.equal(JSON.parse(list.stdout).find((p: any) => p.id === 'together').hasKey, true);
  assert.equal(save({ ...settings, model: 'edited', apiKey: '' }).status, 0);
  const auth = JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8'));
  assert.equal(auth.providers.together.apiKey, secret);
  const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  assert.equal(config.providers.together.model, 'edited');
  assert.ok(!JSON.stringify(config).includes(secret));
  for (const invalid of [{ ...settings, baseURL: 'http://remote.test' }, { ...settings, id: '__proto__' },
    { ...settings, apiKey: 'key\r\nAuthorization: bad' }]) assert.equal(save(invalid).status, 1);
  const malformed = run(['providers', 'configure', '--stdin'], `{"apiKey":"${secret}`);
  assert.equal(malformed.status, 1);
  assert.ok(!malformed.stderr.includes(secret));
  writeFileSync(join(dir, 'auth.json'), 'broken');
  assert.equal(save(settings).status, 1);
  assert.equal(readFileSync(join(dir, 'auth.json'), 'utf8'), 'broken');
});
