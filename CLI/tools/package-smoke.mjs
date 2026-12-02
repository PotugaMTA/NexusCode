// Test the actual npm tarball in a clean, offline workspace without user state.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(join(tmpdir(), 'nexus-package-'));
const npmCli = process.env.npm_execpath;
assert.ok(npmCli, 'Run this check using npm run test:package.');
const env = { ...process.env, NEXUSCODE_HOME: join(temporary, 'state'), NO_COLOR: '1' };
for (const key of Object.keys(env)) {
  if (/API_KEY|TOKEN|SECRET|PASSWORD/i.test(key)) delete env[key];
}
const npm = (args, cwd) => execFileSync(process.execPath, [npmCli, ...args], {
  cwd, env, encoding: 'utf8', timeout: 60_000, windowsHide: true,
});
const packed = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', temporary], root));
// npm versions differ: some return an array, others an object keyed by package.
const entry = Array.isArray(packed) ? packed[0] : packed.nexuscode;
assert.ok(entry?.filename);
const paths = entry.files.map(({ path }) => path);
assert.ok(paths.includes('dist/cli.js'), 'Bundle must be included.');
assert.ok(paths.includes('bin/nexuscode.js'), 'Launcher must be included.');
assert.ok(paths.includes('LICENSE'), 'License must be included.');
assert.ok(!paths.some((p) => /(^|\/)(\.env[^/]*|\.freebuff|\.nexuscode|auth\.json|node_modules)(\/|$)/.test(p)),
  'Package must not contain credentials or local state.');
const workspace = join(temporary, 'consumer');
mkdirSync(workspace);
writeFileSync(join(workspace, 'package.json'), '{"name":"nexus-smoke-consumer","private":true}');
npm(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(temporary, entry.filename)], workspace);
const launcher = join(workspace, 'node_modules', 'nexuscode', 'bin', 'nexuscode.js');
for (const args of [['--version'], ['--help']]) {
  const output = execFileSync(process.execPath, [launcher, ...args], {
    cwd: workspace, env, encoding: 'utf8', timeout: 15_000, windowsHide: true,
  });
  assert.ok(output.trim(), `Empty output for ${args.join(' ')}`);
  if (args[0] === '--version') assert.match(output, /\d+\.\d+\.\d+/);
}
console.log(`Package verified: ${entry.filename} (${paths.length} files).`);
console.log(`Temporary installation: ${temporary}`);
