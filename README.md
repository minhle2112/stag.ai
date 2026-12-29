# stag.ai

A Windows desktop app for running a team of AI coding agents side by side. Each project is a **workspace**, and each workspace has its own markdown **vault** that the agents use as long-term memory.

Agents are the CLI tools you already have installed and signed in to: Claude Code, Codex or Google Antigravity. stag.ai does not call any model API itself and does not need an API key to run agents.

> The interface is available in English and Vietnamese. Switch it any time in Settings → Appearance → Language. A new install starts in Vietnamese on a Vietnamese Windows and in English otherwise.

## Features

- **Grid of chat cells**
  - Each agent has its own chat cell. Opening it continues its last session; `/new` starts a fresh one.
  - Drag a cell onto another to swap them, drag the gaps to resize, or maximize one cell.
  - Send one message to several agents at once.
- **Vault memory per workspace**
  - Creating a workspace sets up a structured vault, plus `CLAUDE.md` rules telling agents to read it first.
  - Built-in `memory_*` MCP tools let agents read, search and edit the vault.
  - The app writes finished agent work into a daily log.
- **Vault viewer**: read and edit notes, follow backlinks, search, and see a graph view, all inside the app.
- **Scope lock**: when an agent edits files inside another agent's open task, the app warns that agent. In Settings you can have it ask you or block the edit instead.
- **Context meter and auto-compact**: each session shows how full its context is, and you choose at how many tokens it compacts (per app, workspace or agent).
- **Agent API**: from chat, an agent can create, message, stop or hand work over to other agents, each step behind a confirm card.
- **Side panel**
  - Tabs for changes (git diff), browser, files (search by name or content) and terminals, styled after Claude desktop.
- **Built-in browser**
  - Lives in the side panel; agents can drive it through `browser_*` tools.
  - A new tab detects the project's dev server, runs it in a terminal tab and opens the page.
  - The choice is saved to `.stag/launch.json`.
  - Agents can do the same with `preview_list`, `preview_start`, `preview_logs` and `preview_stop`.
- **File previews**: click a file link in a chat to open it in the side panel. PDF, Word, Excel/CSV, PowerPoint, HTML, images, video, zip and fonts are shown in the app.
- **Settings**
  - Adapters (Claude Code, Codex, Antigravity, terminal, external adapters).
  - Keyboard shortcuts: change, turn off or reset any of them.
  - MCP connectors with a catalog, OAuth sign-in and a secret store.
  - Skills and plugins (pages, jobs, webhooks, widgets).
  - Settings apply per app, per workspace and per agent.
- **Vietnamese voice input**
  - Hold-to-talk dictation into any cell, using the local Qwen3-ASR model or the Soniox cloud engine.
  - Optional AI correction, and typing into other apps.

## Install

Download `stag.ai-Setup-<version>.exe` from [Releases](../../releases) and run it.

- The installer is per-user and does not need admin rights.
- It is not code-signed yet, so Windows SmartScreen may warn you: choose **More info → Run anyway**.

To use agent cells, install and sign in to at least one agent CLI:

- [Claude Code](https://docs.claude.com/en/docs/claude-code): `npm install -g @anthropic-ai/claude-code`, then `claude`
- [Codex CLI](https://github.com/openai/codex): `npm install -g @openai/codex`, then `codex`
- Google Antigravity CLI (`agy`)

You can also sign in and out from the usage popover in the status bar.

## Development

Requirements: Windows 10/11 x64 and a current Node.js LTS.

```bash
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Run the app with hot reload |
| `npm run typecheck` | Type-check main, preload and renderer |
| `npm test` | Run the vitest suite (`npm run test:watch` to keep it running) |
| `npm run build` | Build into `out/` |
| `npm run dist` | Build the Windows installer into `release/` (`npm run dist:dir` builds only the unpacked folder) |

### Project layout

| Path | Contents |
|---|---|
| `src/main/` | Electron main process: workspaces, vaults, agents and PTYs, the in-app browser, the MCP server, settings, plugins, voice |
| `src/preload/` | The `window.stag` bridge |
| `src/renderer/` | React UI (zustand stores, Tailwind) |
| `src/shared/` | IPC channels, shared types and pure logic |
| `resources/` | Vault and `CLAUDE.md` templates, skill and plugin catalogs, plugin SDK, icons |
| `docs/` | Guides for adapters, connectors, skills and plugins |
| `examples/` | Example external adapter |
| `scripts/` | Dev helpers (CDP probes, screenshots, catalog importers, voice benchmarks) |

Tests live next to the code as `*.test.ts`.

## Stack

Electron 44 · electron-vite 5 · Vite 7 · React 19 · TypeScript 7 · Tailwind 4 · xterm.js 6 · node-pty · zustand · Model Context Protocol SDK · sherpa-onnx

## License

[MIT](LICENSE)
