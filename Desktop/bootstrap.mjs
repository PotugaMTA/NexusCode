// Local adaptation of an extracted application; keep engine protocols intact.
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { attachWindowAppearance } from './window-appearance.mjs';

const root = path.resolve(process.env.NEXUSCODE_XDG_ROOT || path.join(app.getPath('appData'), 'NexusCode', 'xdg'));
for (const name of ['data', 'config', 'cache', 'state', 'desktop', 'session']) {
  mkdirSync(path.join(root, name), { recursive: true });
}
// The extracted main entry supports this override before it acquires its lock.
process.env.OPENCODE_DESKTOP_TEST_ROOT = root;
delete process.env.OPENCODE_TEST_ONBOARDING;
delete process.env.OPENCODE_DESKTOP_CLI_DEV;
delete process.env.OPENCODE_DESKTOP_ISOLATED_SERVER;
delete process.env.ELECTRON_RENDERER_URL;
for (const key of ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_CONFIG_CONTENT_FILE', 'OPENCODE_CLI_CONFIG_CONTENT', 'OPENCODE_TEST_HOME', 'OPENCODE_DB', 'LARPCODE_OPENCODE_DATA', 'LARPCODE_OPENCODE_DB']) {
  delete process.env[key];
}
process.env.XDG_RUNTIME_DIR = path.join(root, 'runtime');
mkdirSync(process.env.XDG_RUNTIME_DIR, { recursive: true });
process.env.OPENCODE_DISABLE_AUTOUPDATE = 'true';
process.env.OPENCODE_CONFIG_DIR = path.join(root, 'config', 'opencode');
process.env.OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT = 'disabled';
app.on('browser-window-created', (_event, win) => attachWindowAppearance(win));
await import('./out/main/index.js');
