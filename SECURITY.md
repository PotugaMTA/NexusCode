# Security and privacy

NexusCode is a coding agent, not an operating-system sandbox. Authorized tools run
with the permissions of your user account. Use a disposable workspace or container
for untrusted projects, and review requested commands before approving them.

## Report a vulnerability

Please use GitHub's private vulnerability reporting under the repository's
**Security → Report a vulnerability** tab. Do not include live credentials or
private project data. Include a minimal reproduction, affected version and impact.
If private reporting is unavailable, open an issue asking for a private reporting
channel without publishing exploit details. Fixes target the latest source version.

## Boundaries

- The default `ask` mode requests approval for edits, commands and network tools.
  `plan` limits agent tools to reads. `yolo` grants broad execution and is not a
  security boundary. Existing allow rules can authorize actions without a new prompt.
- Shell allow rules only skip prompts for a conservative subset of simple command
  syntax. Compound commands, quoting, expansion and redirection require approval
  on every invocation outside `yolo`. Broad interpreter or package-manager rules
  still authorize the programs those commands can run; grant them carefully.
- File-tool permissions check both the supplied path and its resolved destination,
  including existing parents of new files. Deny rules on either name win. This
  does not provide filesystem isolation against hard links or concurrent changes.
  Rules are per tool; search-tool rules apply to the requested root, not each result.
- Read tools can access files available to your operating-system account. Project
  files and fetched pages are untrusted; prompt instructions are not enforcement.
- MCP servers are separately installed programs and may have their own permissions
  and network behavior. Only configure servers you trust.
- Hooks (`hooks` in the config) are shell commands that run around tool calls and
  prompts with your account's permissions, including inside `-p` and subagents.
  They are configuration, not a sandbox: treat the config file and any hook script
  as code you are choosing to run. A hook can block a call by exiting with code 2.
- Custom slash commands are plain Markdown prompts. They cannot execute shell
  commands on their own, but a project can add one under `.nexuscode/commands/`,
  so read a cloned repository's commands before running them.
- Memory is instructions, not enforcement. Text in `NEXUSCODE.md`, `CLAUDE.md`,
  `AGENTS.md` or a user-level `~/.nexuscode/NEXUSCODE.md` reaches the model but does
  not grant tools or bypass the permission engine.
- Cloud providers receive prompts and tool results included in the conversation.
  Local inference does not make `WebFetch`, shell commands or MCP servers offline.
- Credentials saved by onboarding are stored as plaintext in `auth.json` under
  `NEXUSCODE_HOME` (default `~/.nexuscode`). POSIX permissions are restricted to `0600`;
  Windows protection depends on your account's filesystem ACLs. This is not a vault.
- Provider settings reach the CLI via stdin, not command-line arguments. Key entry
  is masked and provider listings exclude keys. Credential writes replace the file
  atomically; malformed credential files fail closed instead of being overwritten.
- Model-provider URLs require HTTPS except exact loopback hosts. Embedded URL
  credentials, query parameters and fragments are rejected. Authenticated requests
  do not follow redirects, and provider error messages redact the configured key.
  This does not sandbox a user-selected endpoint: it receives the conversation.
- `NEXUSCODE_API_KEY` is scoped to the `custom` provider; use provider-specific
  environment variables for cloud APIs. Environment credentials override saved keys.
- Sessions and backups can contain private code and outputs. Protect and delete
  them according to your needs; do not attach them wholesale to bug reports.
- `WebFetch` permits public HTTP(S) addresses, validates DNS records in the socket
  lookup and revalidates redirects. It rejects URL credentials, HTTPS downgrades,
  private/reserved IP ranges, compressed bodies, responses over 2 MB, and more than
  five redirects. An overall 30-second timeout bounds the request. These controls
  do not apply to shell commands, model-provider endpoints, or MCP servers.

No independent security audit has been performed. Automated regression tests
verify specific cases and do not establish that the agent is safe for every task.

## Optional local Electron preview

`Desktop/` integration scripts can launch a separately supplied third-party engine.
That engine does not inherit the NexusCode CLI permission or credential guarantees
above. Extracted bundles, executables, dependencies and original resources are not
distributed in this repository. The buildable NexusCode companion is `Desktop-WPF/`.
See the [review scope and limitations](docs/SECURITY-REVIEW-2026-12-06.md).
