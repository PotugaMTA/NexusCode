#!/usr/bin/env node
/**
 * NexusCode launcher.
 *
 * Prefers the bundled build in dist/. Falls back to running TypeScript
 * sources directly (Node >= 22.6 type stripping) so a fresh clone works
 * without a build step.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const built = join(root, 'dist', 'cli.js');
const source = join(root, 'src', 'cli', 'main.ts');

if (existsSync(built)) {
  await import(pathToFileURL(built).href);
} else if (existsSync(source)) {
  if (!process.features.typescript) {
    console.error(
      'NexusCode: no build found and this Node cannot run TypeScript directly.\n' +
        'Run one of:\n' +
        '  npm run build && node bin/nexuscode.js\n' +
        '  node --experimental-strip-types src/cli/main.ts\n' +
        `Node ${process.version} is in use.`,
    );
    process.exit(1);
  }
  await import(pathToFileURL(source).href);
} else {
  console.error('NexusCode: installation is incomplete (missing dist/cli.js). Reinstall the package.');
  process.exit(1);
}
