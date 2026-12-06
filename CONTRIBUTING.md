# Contributing to NexusCode

Contributions can improve provider compatibility, Windows support, documentation,
accessibility, tests, and permission handling. Open an issue describing the problem
and a reproducible example before starting a large change.

## Set up

Use Node.js 22.13+ (or Node.js 24) and Git. From the repository root:

```sh
cd CLI
npm ci
npm run typecheck
npm test
npm run build
npm run test:package
```

The tests use temporary workspaces and simulated providers. No API key, paid
subscription, or running Ollama instance is required. Do not run tests with private
credentials in environment variables. `NEXUSCODE_HOME` changes the state directory.

## Changes and pull requests

- Keep each pull request focused on one problem; explain the before/after behavior.
- Add a regression test for behavior changes. Use fake providers for deterministic tests.
- Preserve permission checks in interactive, print, desktop and subagent paths.
- Document changes to configuration, commands and provider behavior.
- Run the commands above and include their results in the pull request.
- Never commit `.env`, auth files, session history, private prompts, or build outputs.

The CLI has no runtime dependencies. Discuss new runtime dependencies before adding
one. The Windows companion is built separately using `Desktop-WPF/build.ps1` and .NET 8.
See [CLI architecture](CLI/docs/architecture.md) and [security policy](SECURITY.md).

Contributions are distributed under the project's MIT license. Be respectful and
give actionable feedback; contributors of all experience levels are welcome.
