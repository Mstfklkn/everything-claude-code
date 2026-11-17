# Contributing: development guide

How to work on this repository day to day. For what kinds of contributions are welcome and the file formats, see [CONTRIBUTING.md](../CONTRIBUTING.md). For the SDK, API, client and generator in detail, see [sdk/README.md](../sdk/README.md).

Generated from `package.json` (scripts) and `.env.example` (environment); update those first, then this file.

## Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.9 or newer (`engines` in `package.json`) | SDK, local API, client, generator. The hook scripts alone only need 18+ |
| npm | any recent | installing dependencies and running scripts |
| Git | any recent | hooks, `/code-review`, `/checkpoint` |
| Claude Code | latest | running the plugin; also the login the SDK uses |
| tmux | optional | the hooks block dev servers outside tmux |

## Setup

```bash
git clone <your fork>
cd everything-claude-code
npm install
cp .env.example .env     # then paste the output of `openssl rand -hex 24` after AGENT_API_TOKEN=
npm test                 # everything should be green
git config core.hooksPath .githooks   # run the type check and the tests before every push
```

`.env` is git-ignored. Never commit it.

The pre-push hook (`.githooks/pre-push`) runs `npm run sdk:typecheck` and `npm test`, the same steps CI runs, so a red branch does not reach GitHub. `git push --no-verify` skips it for one push.

## Development workflow

1. **Branch.** Work on a feature branch, not on `main`: `git checkout -b feat/<topic>`.
2. **Test first.** Write the failing test, make it pass, then clean up (RED, GREEN, REFACTOR). Keep coverage at 80% or more; the SDK is currently above 95%.
3. **Run the checks** before every commit:
   ```bash
   npm run sdk:typecheck        # types
   npm test                     # SDK tests, then hook and utils tests
   npm run sdk:agent -- validate           # agents (add --kind skill / --kind command)
   ```
4. **Commit** with the `type: description` format used in `git log` (`feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`). One logical change per commit.
5. **Open a pull request** against `main`, with a summary of every commit and how you tested it.

Conventions followed in `sdk/` (match them when you add code):

- New objects instead of mutation; only bookkeeping maps and sets inside services are mutable.
- Small files (a few hundred lines at most) and functions under 50 lines.
- No `console.log`: the server logs JSON lines through `src/lib/logger.ts`.
- Validate every input that crosses a boundary (HTTP bodies, CLI flags, JSON files, model output).
- Public functions get a short JSDoc comment.

## Scripts

| Script | Command it runs | Use it to |
|---|---|---|
| `npm test` | `node scripts/run-tests.js` | Run every test suite: the SDK tests, then the hook and script tests even when the first fail; exits 1 if either failed |
| `npm run sdk:test` | `node --import tsx --test --test-timeout=30000 sdk/tests/*.test.ts` | SDK tests; offline, never calls a model |
| `npm run sdk:typecheck` | `tsc -p tsconfig.json` | Type-check `sdk/` |
| `npm run sdk:serve` | `tsx --env-file-if-exists=.env sdk/src/server/main.ts` | Start the local agent API |
| `npm run sdk:client` | `tsx --env-file-if-exists=.env sdk/src/client/main.ts` | Run a task through the API and watch it live |
| `npm run sdk:agent` | `tsx --env-file-if-exists=.env sdk/src/generator/main.ts` | Generate or validate agents, skills and commands |
| `npm run sdk:manage` | `tsx --env-file-if-exists=.env sdk/src/manage/main.ts` | Local management console. Opt-in flags after `--`, all off by default: `--allow-shell` (real shell, macOS), `--allow-install` (package updates from the Dependencies page), `--allow-ai` (AI drafts; spends model usage), `--allow-teams` (plan and run teams from the Takımlar page; spends model usage), `--allow-graphify` (generate Graphify graphs; code analysis only), `--allow-models-sync` (query Anthropic's model list) and `--allow-config-edit` (edit hooks and the MCP catalog). `./start-panel.sh` adds `--allow-install`, `--allow-graphify` and `--allow-models-sync` unless `--safe` is given |
| `npm run sdk:mcp` | `tsx --env-file-if-exists=.env sdk/src/mcp/main.ts` | MCP bridge over stdio, started by Claude Code (see sdk/README.md) |
| `npm run sdk:run` | `tsx --env-file-if-exists=.env sdk/src/index.ts` | Run the example planner agent directly |

Arguments go after `--`, for example `npm run sdk:client -- planner "add caching"`.

`./start-panel.sh` in the repo root is not an npm script: it prepares and starts `npm run sdk:manage` and opens the browser (`--shell`, `--install`, `--ai`, `--teams`, `--config`, `--all` for shell + install + config without the paid `--ai` and `--teams`, `--no-open`, `--port N`, `--help`). It must stay compatible with bash 3.2 (the macOS default); its tests are `sdk/tests/start-script.test.ts`.

## Environment

Defined in `.env.example`; `.env` is loaded automatically by the `sdk:*` scripts (`--env-file-if-exists`).

| Variable | Required | Format and default | Purpose |
|---|---|---|---|
| `AGENT_API_TOKEN` | For `sdk:serve`, `sdk:client` and `sdk:mcp` | At least 32 characters; generate with `openssl rand -hex 24` | Bearer token for the local API. The server removes it from the environment before agents start |
| `AGENT_API_PORT` | No | Integer 1 to 65535; default `8787` | Port the API listens on (always `127.0.0.1`) |
| `AGENT_API_URL` | No | Local `http(s)` URL; default `http://127.0.0.1:8787` | Where the client and the MCP bridge connect. Non-local addresses are refused so the token cannot leave the machine |
| `MANAGE_PORT` | No | Integer 1 to 65535; default `8788` | Port of the management panel (always `127.0.0.1`) |
| `MANAGE_USER_PASSWORD` | No | Any text up to 200 characters; default: a random password made for each start and printed in the terminal | Password of the panel's `user` account (reads and edits resources, runs agents) |
| `MANAGE_SUPERUSER_PASSWORD` | No | Any text up to 200 characters; default: a random password made for each start and printed in the terminal | Password of the panel's `superuser` account: settings, processes, MCP, packages, logs, teams, Graphify and the shell |
| `RUNS_DIR` | No | Folder, relative to the repository or absolute; default `.runs` | Where the API keeps its run history (`<id>.json`, `<id>.events.jsonl`; git-ignored, mode 600) |
| `RUNS_KEEP_DAYS` | No | Integer 1 to 365; default `14` | Finished runs older than this are dropped when the API starts |
| `RUNS_TO_FILE` | No | `0` keeps the history in memory only; default on | Switches the run history files off |
| `LOG_DIR` | No | Folder, relative to the repository or absolute; default `logs` | Where the log files go (`<source>-<day>.jsonl`, git-ignored, mode 600) |
| `LOG_LEVEL` | No | `debug`, `info`, `warn` or `error`; default `info` | Entries below this level are dropped |
| `LOG_TO_FILE` | No | `0` switches the files off; default on | Without files the log stays on stderr only |
| `AGENT_MAX_CONCURRENT` | No | Integer 1 to 8; default `2` | How many runs go at once. Each run uses model usage |
| `AGENT_MAX_QUEUED` | No | Integer 0 to 100; default `20` | How many runs may wait in line |
| `AGENT_MAX_BATCH_USD` | No | Number of US dollars; default `8` | Worst-case cost of one batch (the sum of its runs' budget caps; a run is capped at 1 USD, an orchestrator at 3) |
| `ANTHROPIC_API_KEY` | No | API key | Alternative to your Claude Code login; leave empty to use the login |

Variables read by the hook scripts (not in `.env.example`; set them in your shell):

| Variable | Read by | Purpose |
|---|---|---|
| `CLAUDE_PACKAGE_MANAGER` | `scripts/lib/package-manager.js`, `scripts/setup-package-manager.js` | Force the package manager (npm, pnpm, yarn, bun) |
| `COMPACT_THRESHOLD` | `scripts/hooks/suggest-compact.js` | Tool-call count before suggesting `/compact` (default 50) |
| `TMUX` | `scripts/hooks/pre-bash.js` | Set by tmux; decides whether the dev-server block applies |
| `CLAUDE_SESSION_ID` | `scripts/hooks/suggest-compact.js` | Fallback session id for the per-session tool-call counter |

## Testing

| Suite | Location | What it covers |
|---|---|---|
| SDK | `sdk/tests/*.test.ts` (`node:test`) | Runner and sandbox options, path-guard hook, API server, services, client and CLI, generator, MCP bridge, management console (server, settings, services, jobs, the agent graph, and jsdom tests that load the whole page and click through it, including the terminal commands), agent registry, the `start-panel.sh` launcher, and the real shell (needs macOS; those tests are skipped elsewhere) |
| Hooks and utils | `tests/hooks`, `tests/lib` (plain Node scripts) | The hook scripts and shared helpers |

- The SDK suite replays recorded-style agent runs from `sdk/tests/helpers/fixtures.ts`, so it costs nothing and needs no login. If the SDK's message format changes, update the fixtures.
- Coverage: `npm run sdk:coverage` (each test file runs alone and the line hits are added up; `-- --min 80` fails below 80%). Node's own report over all files at once, and any report run through tsx, read far too low. The UI scripts in `sdk/src/manage/ui/js` are covered by jsdom tests but not measured.
- Run one file: `node --import tsx --test sdk/tests/<name>.test.ts`.
- Behaviour that needs a real model (for example that a model never tries a blocked tool) cannot be tested offline. Check it by hand: run `npm run sdk:serve`, run a task with `npm run sdk:client`, and read the server log for `tool call denied` entries. This spends usage, so do it deliberately.
- Tests that start servers use port 0 and close their servers; if a run hangs, a test left a handle open.
- The page is also worth looking at in a real browser after a UI change. Playwright is not a project dependency: install it somewhere else (`npm i playwright && npx playwright install chromium` in a scratch folder), start `npm run sdk:manage`, and drive the printed address from a script there.

## Adding agents, skills and commands

Use the generator instead of writing the files by hand; it validates names, tools and frontmatter and shows a preview before writing.

```bash
npm run sdk:agent -- new --kind skill --ai "a skill for safe database migrations"   # preview
npm run sdk:agent -- new --kind skill ... --write                                    # save
```

You can also create and edit items in the browser with `npm run sdk:manage` (see sdk/README.md).

In Claude Code the same flow is available as `/new-agent`, `/new-skill` and `/new-command`. A new item reaches other Claude Code sessions only after the plugin is updated.

## Before you open a pull request

- [ ] `npm run sdk:typecheck` and `npm test` pass
- [ ] `npm run sdk:agent -- validate` (and `--kind skill`, `--kind command`) reports no errors
- [ ] No secrets, tokens or personal data in the diff; `.env` is not staged
- [ ] New code has tests, and public functions have JSDoc
- [ ] Docs updated: the scripts and environment tables above, and `sdk/README.md` when behaviour changes
