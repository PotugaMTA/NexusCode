// Bundles NexusCode into a single ESM file: dist/cli.js
import { build } from 'esbuild';
import { chmodSync, statSync } from 'node:fs';

const result = await build({
  entryPoints: ['src/cli/main.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  sourcemap: false,
  minify: false,
  banner: {
    js: "#!/usr/bin/env node\n// NexusCode — bundled build. Source: https://github.com/PotugaMTA/NexusCode",
  },
  logLevel: 'info',
  legalComments: 'none',
});

try {
  chmodSync('dist/cli.js', 0o755);
} catch {
  /* Windows: no-op */
}

const kb = (statSync('dist/cli.js').size / 1024).toFixed(1);
console.log(`built dist/cli.js (${kb} kB)${result.warnings.length ? '' : ''}`);
