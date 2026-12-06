# NexusCode

> Folder guide: [project structure](docs/PROJECT-STRUCTURE.md). The buildable NexusCode desktop is in `Desktop-WPF/`; `Desktop/` contains optional local preview integration scripts, without third-party bundles.

[![CI](https://github.com/PotugaMTA/NexusCode/actions/workflows/ci.yml/badge.svg)](https://github.com/PotugaMTA/NexusCode/actions/workflows/ci.yml)

A local-first coding agent for your terminal, with explicit tool permissions and
an optional Windows desktop companion. Use Ollama or a compatible local runtime,
or configure a cloud provider with your own API key.

**Status:** early-stage software. Review generated changes and commands before
using them. The repository is the source of truth; no npm registry release is
claimed. Local models require suitable hardware, and cloud services may charge fees.

## Quick start

### Windows download (Desktop + CLI)

Download `NexusCode-1.2.0-Windows-x64.zip` from the [GitHub release](https://github.com/PotugaMTA/NexusCode/releases/tag/v1.2.0), extract the whole archive and run `Instalar.cmd`.
It installs the WPF Desktop and CLI for your user, creates Desktop/Start menu shortcuts and adds `nexuscode` to your user PATH. Close and reopen CMD/Windows Terminal, then type `nexuscode`.
Node.js and .NET are included; administrator access is not required. The package is unsigned and includes a published SHA256 checksum. The local Electron preview is not included.

### Build from source

Install Git and Node.js 22.13+ (or 24), then:

```sh
git clone https://github.com/PotugaMTA/NexusCode.git
cd NexusCode/CLI
npm ci
npm run build
node bin/nexuscode.js --help
node bin/nexuscode.js
```

The first run guides you through choosing a provider. For local inference, install
and start Ollama separately and download a model that supports tool calling.
Model quality determines how reliably the agent completes tasks.

Optional: run `npm link` inside `CLI` to make `nexuscode` available globally.
`node bin/nexuscode.js demo` runs an offline demonstration in a temporary workspace;
it requires no API key. The regular agent works in your current project directory.

## What is implemented

- Read/search files, propose and apply edits, and run approved shell commands.
- `plan`, `ask`, `accept-edits` and `yolo` permission modes; `ask` is the default.
- Persistent conversations, context compaction and backups for undoing file edits.
- File edits require a complete read of the original; partial reads cannot silently truncate your files.
- Local runtimes and configurable cloud providers; MCP servers over stdio.
- Custom slash commands from `.nexuscode/commands/*.md`, file-defined subagents
  (`.nexuscode/agents/*.md` with `subagent_type`), lifecycle hooks (`PreToolUse`,
  `PostToolUse`, `UserPromptSubmit`) and project memory (`/memory`, `#note`,
  user-level `~/.nexuscode/NEXUSCODE.md`).
- `/rewind` checkpoints per turn: list the saved turns and return the conversation
  to the state before one of them, safely refusing when there is nothing to undo.
- A Windows WPF companion that uses the same CLI engine and session history, with a
  live plan/TODO panel and a per-answer token, cost and duration line.

These are application-level permissions, not an operating-system sandbox.
Read the [security and privacy boundaries](SECURITY.md) before granting broad access.

## Documentation

- [Manual completo em português](CLI/README.md)
- [Providers](CLI/docs/providers.md)
- [Permissions](CLI/docs/permissions.md)
- [Custom commands, hooks and memory](CLI/docs/extending.md)
- [Architecture](CLI/docs/architecture.md)
- [Contributing and local verification](CONTRIBUTING.md)
- [Changelog](CLI/CHANGELOG.md)

## Windows desktop

Build from source with Node.js 22.13+ and the .NET 8 SDK:

```powershell
cd CLI
npm ci
cd ..
./Desktop-WPF/build.ps1
```

The output is `Desktop-WPF/NexusCode.exe`. Running it requires the .NET Desktop Runtime
8 and Node.js 20.11+. The desktop starts in read-only mode; enable edits per
conversation. Interactive command approvals require the CLI. Executables are
build outputs and are not checked into Git.

The plan the model keeps with `TodoWrite` appears above the composer, and the
status bar reports tokens, estimated cost and duration for the last answer.

Open **Ajustes** in the composer for the model, connection and edit permissions.
Use the **⋯** menu beside a conversation to open or delete it. Deletion asks for
confirmation and removes the saved transcript only, preserving project files.
The neutral dark theme uses a single rounded composer with a subtle focus border.

Use **Ajustes → Modelos ↻** to discover models from the selected provider using the same
configuration as the CLI. Streaming text is rendered in batches to reduce layout
work. Scroll up to read previous messages without following each new token;
**Ir para a última mensagem** returns to the live answer. The composer remains
available for drafting the next message, and **Interromper** cancels generation.
The restored window has rounded corners and remembers its previous size. Windows
11 uses native DWM rounding; maximized windows keep square corners. Press **Ctrl+L**
to focus the message box, **Ctrl+F** to search conversations, or **Ctrl+N** to start
a new conversation.

The CLI opens with a two-column welcome dashboard on wide terminals. Its composer
sits directly below short conversations and stays on screen as the transcript grows.
Use Page Up / Page Down to browse it, or set `NEXUSCODE_INLINE=1` for traditional
terminal output and accessibility tools. Print mode and pipes are unchanged.

## Verification

```sh
cd CLI
npm ci
npm run typecheck
npm test
npm run build
npm run test:package
```

The desktop has its own startup smoke test: it launches the built executable in
demo mode, waits for the window, checks the process still responds, and closes
only the process it started.

```powershell
powershell -ExecutionPolicy Bypass -File Desktop-WPF/smoke.ps1
```

The plan/TODO panel is tested end to end without any model. `Desktop-WPF/test-plan.ps1`
writes a saved session containing todos, opens it through the same path the sidebar
uses (`MainWindow` → `Engine` → `nexuscode sessions --show`), and checks the
rendered items, the completed counter, a live `TodoWrite` event, the usage line and
the panel being cleared by **Nova conversa**. Removing either link makes the test
fail, which is how the wiring is verified.

```powershell
powershell -ExecutionPolicy Bypass -File Desktop-WPF/test-plan.ps1
```

GitHub Actions runs CLI checks on Windows, Linux and macOS with Node.js 22 and 24,
and separately builds the Windows companion. The package check creates a tarball,
installs it offline in a temporary directory, and verifies the installed launcher.
CI definitions are not proof that every model, terminal or desktop workflow works.

## License

[MIT](LICENSE). Contributions are welcome; start with a reproducible issue or a
small pull request. Never include API keys, session history or private project data.
