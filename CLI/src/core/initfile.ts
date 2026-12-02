/** Generate a starter NEXUSCODE.md from what is actually in the directory. */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectSnapshotAsync } from './project.ts';

export function renderInitFile(snapshot: Awaited<ReturnType<typeof projectSnapshotAsync>>, cwd: string): string {
  const name = cwd.split(/[\\/]/).filter(Boolean).pop() ?? 'Project';
  const install =
    snapshot.packageManager === 'pnpm'
      ? 'pnpm install'
      : snapshot.packageManager === 'yarn'
        ? 'yarn'
        : snapshot.packageManager === 'bun'
          ? 'bun install'
          : 'npm install';
  const lines = [
    `# ${name}`,
    '',
    '<!-- Read by NexusCode at the start of every session. Keep it short and specific. -->',
    '',
    '## What this is',
    '',
    '<!-- One or two sentences about the product and the part of it this repo owns. -->',
    '',
    '## Commands',
    '',
    '```bash',
    `# install`,
    install,
    '# test',
    '',
    '# lint',
    '',
    '# build',
    '```',
    '',
    '## Conventions',
    '',
    `- Stack: ${snapshot.languageHints.join(', ') || 'TBD'}`,
    '- Match the style of the surrounding code; do not reformat unrelated lines.',
    '- Tests live next to the code they cover.',
    '- Prefer the existing utilities over new dependencies.',
    '',
    '## Do not',
    '',
    '- Commit or push unless asked.',
    '- Edit generated or vendored files.',
    '- Rename public APIs without a migration note.',
    '',
  ];
  if (snapshot.git) {
    lines.splice(
      3,
      0,
      `Branch: \`${snapshot.git.branch}\` · ${snapshot.git.dirty} uncommitted change${snapshot.git.dirty === 1 ? '' : 's'}`,
      '',
    );
  }
  return lines.join('\n');
}

export async function writeInitFile(cwd: string): Promise<{ path: string; created: boolean }> {
  const path = join(cwd, 'NEXUSCODE.md');
  if (existsSync(path)) return { path, created: false };
  const snapshot = await projectSnapshotAsync(cwd);
  writeFileSync(path, renderInitFile(snapshot, cwd), 'utf8');
  return { path, created: true };
}
