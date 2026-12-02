/** `nexuscode demo`: a real tool-using session in a throwaway workspace. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MockTurn } from '../llm/mock.ts';

const SERVER = `import { createServer } from 'node:http';

const PORT = process.env.PORT || 3000;

export function handler(req, res) {
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'demo-api' }));
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  createServer(handler).listen(PORT, () => {
    console.log(\`demo-api listening on http://localhost:\${PORT}\`);
  });
}
`;

const HEALTH = `export function health() {
  return {
    status: 'ok',
    uptime: Number(process.uptime().toFixed(3)),
    version: process.env.npm_package_version ?? '1.0.0',
  };
}
`;

const PACKAGE = `{
  "name": "demo-api",
  "version": "1.0.0",
  "description": "Tiny HTTP service used by the NexusCode demo",
  "type": "module",
  "scripts": {
    "start": "node src/server.js",
    "test": "node --test"
  }
}
`;

const README = `# demo-api

A deliberately small HTTP service.

\`\`\`bash
npm start
\`\`\`

Routes:
- \`GET /\` — service banner
`;

export interface DemoWorkspace {
  dir: string;
  prompt: string;
  turns: MockTurn[];
}

export function createDemoWorkspace(): DemoWorkspace {
  const dir = mkdtempSync(join(tmpdir(), 'nexuscode-demo-'));
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), PACKAGE, 'utf8');
  writeFileSync(join(dir, 'README.md'), README, 'utf8');
  writeFileSync(join(dir, 'src', 'server.js'), SERVER, 'utf8');

  const prompt =
    'Add a GET /health endpoint that returns the uptime and version, then verify it actually works.';

  const turns: MockTurn[] = [
    {
      text: "I'll look at how the server is wired up before changing anything.\n",
      toolCalls: [
        { name: 'Read', input: { file_path: 'src/server.js' } },
        { name: 'Read', input: { file_path: 'package.json' } },
      ],
    },
    {
      text: 'The handler is a single function with no routing table. Let me map the request flow with a subagent before editing.\n',
      toolCalls: [
        {
          name: 'Task',
          input: {
            description: 'Map the request flow',
            prompt:
              'Read src/server.js and README.md. Report the request flow, which routes exist, and where a new ' +
              'route would fit. Keep it to five lines.',
            kind: 'explore',
          },
        },
      ],
    },
    {
      // Consumed by the explore subagent (it inherits the mock script).
      text:
        'Request flow: createServer(handler) → handler(req, res) → JSON responses. Routes: only GET / and the 404 fallback. ' +
        'A new route belongs before the 404 block. No routing library, no tests.\n',
    },
    {
      text:
        "Good — no health route yet. I'll add a small module that returns the shape you asked for, then register it " +
        'in the handler.\n',
      toolCalls: [
        {
          name: 'Write',
          input: { file_path: 'src/health.js', content: HEALTH },
        },
        {
          name: 'MultiEdit',
          input: {
            file_path: 'src/server.js',
            edits: [
              {
                old_string: "import { createServer } from 'node:http';",
                new_string: "import { createServer } from 'node:http';\nimport { health } from './health.js';",
              },
              {
                old_string: "export function handler(req, res) {\n  if (req.url === '/') {",
                new_string:
                  "export function handler(req, res) {\n  if (req.url === '/health') {\n    res.writeHead(200, { 'content-type': 'application/json' });\n    res.end(JSON.stringify(health()));\n    return;\n  }\n\n  if (req.url === '/') {",
              },
            ],
          },
        },
      ],
    },
    {
      text: 'Now let me prove the module loads and returns what we expect.\n',
      toolCalls: [
        {
          name: 'Bash',
          input: {
            command: `node -e "import('./src/health.js').then(m => console.log(JSON.stringify(m.health())))"`,
            description: 'Check the health module output',
          },
        },
      ],
    },
    {
      text: `Done — \`/health\` is live in the handler.

**What changed**
- \`src/health.js\` — new module returning \`status\`, \`uptime\` and \`version\`.
- \`src/server.js\` — imports it and answers \`GET /health\` with JSON.

\`\`\`js
if (req.url === '/health') {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(health()));
  return;
}
\`\`\`

The command above parsed the JSON, so the route returns a real object, not a guess. Start the server with
\`npm start\` and hit \`curl http://localhost:3000/health\` to see it in the wild.
`,
    },
  ];

  return { dir, prompt, turns };
}
