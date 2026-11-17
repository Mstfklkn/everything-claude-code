# Agent SDK

Everything built on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) in this repository. It reuses the agents in `../agents/*.md`, so Claude Code and the SDK share the same definitions.

| Part | What it is | Entry point |
|---|---|---|
| **Runner** | Runs an agent headlessly in a read-only sandbox | `src/lib/run-agent.ts` |
| **Local agent API** | HTTP server on `127.0.0.1` that starts, streams and cancels runs | `npm run sdk:serve` |
| **Client** | Command-line client that shows run events live | `npm run sdk:client` |
| **Generator** | Designs new agents, skills and slash commands with validation | `npm run sdk:agent` |
| **Management console** | Local web console (Google Cloud Console style): agents, skills, commands, runs, the agent API process, MCP registration, npm dependencies and `.env` settings, plus (opt-in, macOS) a sandboxed real shell (direct sudo, su and launchctl are blocked) | `npm run sdk:manage` |
| **Team runner** | A team (a leader plus members, saved in `teams/`) takes a goal: the leader plans tasks, you approve, members run them in dependency order and in parallel, the leader writes the report. Read-only | `npm run sdk:team` |
| **MCP bridge** | Lets Claude Code in another project call the local agents as tools | `npm run sdk:mcp` |

Requirements: Node.js 22.9 or newer, and `npm install` in the repository root.

## Quick start

```bash
npm install
echo "AGENT_API_TOKEN=$(openssl rand -hex 24)" >> .env   # local token for the API (.env is git-ignored)
npm run sdk:serve                                        # terminal 1: http://127.0.0.1:8787
npm run sdk:client -- planner "add caching to the market API"   # terminal 2: live events, then the result
npm run sdk:test                                         # test suite (never calls a model)
```

Every script, the dependencies and common npm problems are described in [npm reference](#npm-reference).

## Authentication and cost

- By default the SDK uses **your Claude Code login**; no API key is needed (this is how the runs in this repo were verified). You can set `ANTHROPIC_API_KEY` instead.
- Real runs spend model usage. Each run is capped (`maxBudgetUsd`, 1 USD by default, set in `src/config/defaults.ts`), and the API limits concurrency and run time (see the security model below). The test suite spends nothing.
- With a Claude plan, SDK usage draws from the plan's limits (see Anthropic's [support article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan); the details have changed before). Anthropic does not allow third parties to offer claude.ai login in their products; this repository is meant for your own local use. Read the current [terms](https://code.claude.com/docs/en/legal-and-compliance) before relying on it.

## Layout

| Path | Purpose |
|---|---|
| `src/lib/` | `runAgent` / `streamAgent`, message mapping, logger |
| `src/config/` | Defaults: read-only tools, permission mode, turn and spend caps |
| `src/subagents/` | Loads `agents/*.md` into SDK `AgentDefinition`s; frontmatter splitter |
| `src/hooks/` | `path-guard.ts`, the `PreToolUse` hook that confines file tools to the repo |
| `src/registry/` | Server-side allow-list of agents the API may run |
| `src/server/` | HTTP server: router, middleware (auth, host check, rate limit, body), routes, SSE |
| `src/services/`, `src/repositories/` | Run lifecycle (service, executor, event bus, batches and their event stream) and the run stores: in memory, and on disk (`run-file-repo.ts`, `from-env.ts`) |
| `src/client/` | API client library and CLI |
| `src/generator/` | Spec validation, rendering, lint, safe file writer, AI drafting, CLI |
| `src/manage/` | Management console: item store, edit validation, server and routes |
| `src/lib/log-*.ts`, `logger.ts` | The log system: `createLogger` (stderr and `logs/<source>-<day>.jsonl`), secret cleaning, rotation and pruning |
| `src/manage/logs/` | `POST /api/log` (terminal events) and `GET /api/logs` (reading the files) |
| `src/manage/auth/` | Sign-in: the two fixed accounts (`user`, `superuser`) and the rate-limited `POST /api/login` |
| `src/manage/graphify/` | Graphify catalog, allowed folders, `browse.ts` (the folder picker's listing: folders of the project only), `assets.ts` + `web-pins.json` (the view's scripts are served only while their SHA-256 matches; `npm run sdk:graphify-pin` records new ones) and the generate routes |
| `src/manage/admin/` | Administrator routes (settings, services, MCP, packages, overview), guard, alerts, wiring |
| `src/manage/settings/` | `.env` schema, parser that keeps comments, atomic private writes |
| `src/manage/services/` | Process manager, agent API service, MCP registration, git and plugin status, log redaction |
| `src/manage/deps/` | npm facts (`outdated`, `audit`), job runner |
| `src/manage/ui/` | The page: `index.html`, `css/` (tokens, layout, components), `js/` (core, ui kit, chrome, drawer, `views/`) as plain classic scripts |
| `src/manage/terminal/` | Opt-in real shell: sandbox profile (privilege gateways, Apple Events, startup files, launch folders, the repository `.env`) and self test, tickets, pseudo-terminal sessions, WebSocket gateway |
| `src/teams/` | Team runner: plan validation, task scheduling, file store, prompts, `runner.ts` (planning), `execution.ts` (running a plan: tasks, retries, report), `agent-run.ts` (one agent run), `remote-runs.ts` (runs on the agent API), CLI |
| `src/mcp/` | MCP bridge: tool definitions, server, stdio entry point |
| `src/agents/` | Example agent used by `npm run sdk:run` |
| `tests/` | `node:test` suites; `tests/helpers/` holds the replay fixtures |

## Commands

| Command | What it does |
|---|---|
| `npm run sdk:serve` | Start the local agent API (reads `.env`) |
| `npm run sdk:client -- <agent> "<task>"` | Run a task through the API and watch it live |
| `npm run sdk:client -- batch <a,b,...> "<task>"` | Run several agents on one task at once; events are prefixed with the agent, results follow |
| `npm run sdk:agent -- <command>` | Generator: `new`, `edit`, `improve`, `validate`, `list`, `show` |
| `npm run sdk:manage` | Management console on `127.0.0.1:8788`; add `-- --allow-shell` for the real shell (macOS) and `-- --allow-install` for package updates |
| `npm run sdk:team -- <command>` | Team runner: `list`, `show`, `create`, `plan <team> "<goal>"`, `run <run-id>`, `status [run-id]` (see [Teams](#teams)) |
| `npm run sdk:mcp` | MCP bridge over stdio (started by Claude Code, not by hand) |
| `npm run sdk:run -- "<task>"` | Run the example planner agent directly, without the server |
| `npm run sdk:test` | SDK tests (offline, free) |
| `npm run sdk:typecheck` | `tsc --noEmit` |
| `npm test` | SDK tests, then the hook and utils tests in `tests/` |

Environment (see `.env.example`): `AGENT_API_TOKEN` (required for the server and client, at least 32 characters), `AGENT_API_PORT` (default 8787), `AGENT_MAX_CONCURRENT` (runs at once, 1 to 8, default 2) and `AGENT_MAX_QUEUED` (runs that may wait, 0 to 100, default 20; the service itself defaults to 0, so only the server queues), `AGENT_API_URL` (client and panel, default `http://127.0.0.1:8787`), `MANAGE_PORT` (panel, default 8788), `ANTHROPIC_API_KEY` (optional).

## Teams

A team is a JSON file in `teams/` naming a **leader** (default `project-manager`) and its **members**. The leader never also appears as a member.

```bash
npm run sdk:team -- list
npm run sdk:team -- create review --leader project-manager --members architect,code-reviewer --description "Reviews a change"
npm run sdk:team -- plan core "review the auth flow"   # the leader plans; prints the tasks and a run id
npm run sdk:team -- run <run-id>                       # approval step: runs the tasks, then the report
npm run sdk:team -- status [run-id]
```

How a run goes: the leader's plan is checked (known members, no cycles, at most 12 tasks; one repair try), then `run` starts tasks whose dependencies are done, up to `AGENT_MAX_CONCURRENT` at once. A task sees the goal, its instructions and the outputs of the tasks it depends on. A failed task is retried once; tasks behind a failure are skipped. Ctrl+C cancels the run and its agent runs.

Limits: everything is read-only, as for every agent here. `plan` refuses if two leader runs (plan plus one repair) could exceed `TEAM_MAX_COST_USD`. Before `run` spends anything, the worst case (every task at its budget cap times the tries, plus the leader's) must be within `TEAM_MAX_COST_USD` (default 10). Run state is saved in `.team-runs/` (git-ignored, private), one file per run; a lock file stops two processes from running the same plan. Teams work on this repository; running them against another project is not supported yet.

## npm reference

Everything in this repository is run through npm scripts. This section collects what to know about npm here. Only npm is used and tested (the lockfile is `package-lock.json`); pnpm, yarn or bun may work but nothing here has been checked with them.

### Versions and project settings

| Item | Value |
|---|---|
| Node.js | 22.9 or newer (`engines.node`). Developed and tested with Node 26.10 |
| npm | Any recent version. Developed with npm 11.19 |
| Package | `everything-claude-code` 1.0.0, `"private": true`, so `npm publish` refuses it |
| Module type | No `"type"` field, so files are CommonJS by default. `tsx` runs the TypeScript sources directly (no build step, no `dist/`). The `.ts` files import each other with the `.ts` extension, and top-level `await` does not work in entry points (see `sdk/src/mcp/main.ts`) |
| `engines` | npm only prints a warning (`EBADENGINE`) on an older Node; it does not stop the install. Upgrade Node if you see it |
| Lockfile | `package-lock.json` is committed. Do not edit it by hand |
| Git-ignored | `node_modules/` (about 340 MB) and `.env` |

### Install

```bash
npm install     # normal development: installs from package.json, may update the lockfile
npm ci          # exact install from the lockfile; use for a fresh clone or to reproduce a state
```

`npm ci` deletes `node_modules` first and fails if `package.json` and the lockfile disagree. A fresh `npm ci` takes seconds with a warm npm cache.

npm 11.19 prints a notice that two packages have install scripts that are not covered by `allowScripts`: `esbuild` (postinstall) and `fsevents` (macOS only, optional). The notice is informational for these two: a fresh `npm ci --ignore-scripts` of an earlier state type-checked cleanly and passed all 333 SDK tests then.

`node-pty` (the real shell) also has install scripts that npm 11 does not run. It ships prebuilt binaries for macOS, so nothing needs compiling, but its helper program is left without the executable bit, which makes spawning fail with `posix_spawnp failed`. The panel repairs that file mode itself when the shell starts (checked by removing the bit and running the shell tests), so you do not have to approve anything. See `npm install-scripts ls` if you want to review or decide.

### Scripts

Run any script with `npm run <name>`. `npm test` is the one shortcut (no `run`). Arguments for the script go after a double dash: `npm run sdk:client -- --wait planner "task"`. Without `--`, npm would read the flags itself.

| Script | Runs | Notes |
|---|---|---|
| `npm test` | `npm run sdk:test && node tests/run-all.js` | SDK suite first, then the hook and utils tests. Stops at the first failing part |
| `sdk:graphify-pin` | `tsx sdk/src/manage/graphify/pin-cli.ts` | Records the SHA-256 of the Graphify view's files (`git_repo/graphify-web/ui`) in `web-pins.json`. Run it after reading a change to them; the panel serves none of the files until the pins match |
| `sdk:coverage` | `node scripts/sdk-coverage.js` | Line coverage of `sdk/src`: runs each test file alone with Node's native TypeScript support and adds the line hits up (`--min 80` fails below 80%, `--list N` shows the N lowest files). Node's own merged report and tsx both read far too low; see the comment at the top of the script |
| `sdk:test` | `node --import tsx --test --test-timeout=30000 sdk/tests/*.test.ts` | Offline; each test times out after 30 s |
| `sdk:typecheck` | `tsc -p tsconfig.json` | Type-checks `sdk/` (`noEmit`, nothing is written) |
| `sdk:serve` | `tsx --env-file-if-exists=.env sdk/src/server/main.ts` | Local agent API, `127.0.0.1:8787` |
| `sdk:client` | `tsx --env-file-if-exists=.env sdk/src/client/main.ts` | Command-line client |
| `sdk:agent` | `tsx --env-file-if-exists=.env sdk/src/generator/main.ts` | Generator (`new`, `edit`, `improve`, `validate`, `list`, `show`) |
| `sdk:manage` | `tsx --env-file-if-exists=.env sdk/src/manage/main.ts` | Management console, `127.0.0.1:8788`. Flags after `--`: `--allow-shell` (real shell, macOS), `--allow-install` (package updates) |
| `sdk:team` | `tsx --env-file-if-exists=.env sdk/src/teams/main.ts` | Team runner CLI. `plan` and `run` run their agents on the agent API (`npm run sdk:serve`, `AGENT_API_TOKEN` in `.env`), so the limits and the history of runs are in one place; `list`, `show`, `create` and `status` need no API |
| `sdk:mcp` | `tsx --env-file-if-exists=.env sdk/src/mcp/main.ts` | MCP bridge over stdio; started by Claude Code |
| `sdk:run` | `tsx --env-file-if-exists=.env sdk/src/index.ts` | Example planner agent without the server |

`npm run` with no name lists every script. There are no `start`, `build`, `lint`, `prepare` or other lifecycle scripts, so installing runs nothing of this project's.

Useful options:

| Option | Why |
|---|---|
| `npm run --silent <name>` (or `-s`) | Suppresses npm's own `> package@1.0.0 script` banner. Required when stdout carries data, as for the MCP bridge |
| `npm --prefix <dir> run <name>` | Runs a script of the project in `<dir>` from anywhere. The script runs with `<dir>` as its working directory, so `.env` is found there. The MCP registration uses it |
| `node --import tsx --test sdk/tests/<name>.test.ts` | Runs one test file |
| `npm run sdk:coverage` | Reliable line coverage (about 98% today). Do not trust `--experimental-test-coverage` over all test files: it merges the processes wrongly and reads about 75% |

### Environment files

The `sdk:*` scripts start through `tsx --env-file-if-exists=.env`, which reads `.env` from the **current directory** if it exists and carries on silently without it (Node prints one line saying the file was not found). Values already set in your shell **win** over the file (checked). Run the scripts from the repository root, or use `npm --prefix` as above. Variables are listed in `.env.example` and in `docs/CONTRIB.md`.

### Dependencies

| Package | Installed | Kind | Used for |
|---|---|---|---|
| `@anthropic-ai/claude-agent-sdk` | 0.3.291 | runtime | Runs agents (`src/lib/run-agent.ts`) and the generator's `--ai` mode. Version `^0.3.291` allows 0.3.x updates only (for a 0.x version npm's caret does not cross the minor number), so a 0.4 release needs a deliberate bump |
| `@modelcontextprotocol/sdk` | 1.32.1 | runtime | The MCP bridge (`src/mcp/`) |
| `zod` | 4.6.5 | runtime | Input schemas of the MCP tools |
| `node-pty` | 1.1.0 | runtime | Pseudo-terminals for the real shell (native, prebuilt for macOS). Loaded only when `--allow-shell` is used |
| `ws` | 8.22.0 | runtime | WebSocket server between the browser and the shell |
| `@xterm/xterm`, `@xterm/addon-fit` | 6.0.0, 0.11.0 | runtime | The terminal screen in the browser (served from `node_modules`, only with the shell on) |
| `tsx` | 4.23.15 | dev | Runs the TypeScript scripts and tests without a build |
| `typescript` | 7.0.2 | dev | `npm run sdk:typecheck` only; never emits files |
| `@types/node` | 26.6.4 | dev | Node type definitions |
| `jsdom` | 30.1.2 | dev | DOM tests of the management panel page (it is not used at runtime) |
| `@types/jsdom` | 30.0.0 | dev | Types for those tests |
| `@types/ws` | 8.18.2 | dev | Types for `ws` |

`@modelcontextprotocol/sdk` and `zod` are also dependencies of the Agent SDK. They are listed explicitly because this project imports them directly, so an update of the Agent SDK cannot silently remove them. The hook scripts in `scripts/` use only Node's standard library and need none of this.

### Updating and checking dependencies

```bash
npm ls --depth=0                  # what is installed
npm outdated                      # what has newer versions
npm update                        # take updates allowed by the version ranges
npm install <package>@latest      # take a newer major or 0.x minor on purpose
npm audit                         # known vulnerabilities (a fresh install of the committed state reported none)
npm run sdk:typecheck && npm test # always run after changing dependencies
```

After an Agent SDK update, re-check that the replay fixtures in `tests/helpers/fixtures.ts` still match its message types, because the offline tests are only as accurate as those fixtures. Commit `package.json` and `package-lock.json` together.

### Adding or removing packages

```bash
npm install <package>             # runtime dependency
npm install --save-dev <package>  # development only (tests, types, tooling)
npm uninstall <package>
```

Prefer the standard library: the server, client and panel use plain `node:http` and `fetch`. Anything new that handles input from outside needs the same care as the existing code (validation, tests, no `innerHTML`).

### npm problems

| Symptom | Cause and fix |
|---|---|
| `tsx: command not found`, `Cannot find module` | Dependencies are not installed. Run `npm install` in the repository root |
| `npm error Missing script: "sdk:..."` | You are in another directory, or on an older checkout. Run from the repository root, or use `npm --prefix <root> run ...` |
| `npm warn EBADENGINE` | Node is older than 22.9. Upgrade Node |
| `.env` values are not picked up | The script ran from a directory without a `.env`. Use the repository root or `npm --prefix` |
| Flags such as `--wait` or `--write` seem ignored | They need to come after `--`. For example `npm run sdk:agent -- new --write` |
| MCP server fails in another project | npm's banner went to stdout. Register it with `run --silent` |
| `npm ci` complains that the lockfile is out of sync | `package.json` changed without the lockfile. Run `npm install`, then commit both files |
| A test run hangs | A test left a server or timer open. Run one file at a time; each test has a 30 s timeout |

## The runner and its sandbox

`runAgent` / `streamAgent` (`src/lib/run-agent.ts`) start one agent session and yield client-safe messages: text and tool *names* only. Tool inputs, tool results and thinking never leave the process. `buildOptions` applies the sandbox:

- `tools` limits what the model can see (`allowedTools` alone only auto-approves). Bash, Write, Edit, NotebookEdit and the web tools are disallowed on top of that.
- Only the subagents named by the agent's spec are loaded from `agents/*.md`.
- The run ignores user and project settings, plugins and MCP servers (`settingSources: []`), so your own hooks and rules do not leak into it. `AGENT_API_TOKEN` is not passed to the agent process.
- `src/hooks/path-guard.ts` runs before every tool call. `Read`, `Grep` and `Glob` outside the repo (symlinks, `..`, `~`, absolute or brace-smuggled globs, control characters) are denied, as are secret-looking files (`.env*`, keys, certificates, credentials, `.git`/`.ssh`/`.aws` directories), judged on the resolved target with Unicode folding. Any tool other than Read, Grep, Glob and Agent is denied. Every denial is logged (tool name and reason only).

## Local agent API

Plain `node:http`, no framework, bound to `127.0.0.1`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness (no token needed) |
| GET | `/agents` | List callable agents |
| POST | `/agents/:name/runs` | Body `{"task": "...", "wait": false}`. `202` + run, or `200` with the finished run when `wait: true` |
| GET | `/runs`, `/runs/:id` | List runs / run status and result |
| GET | `/runs/:id/events` | Live Server-Sent Events (`status`, `message`) until the run ends |
| DELETE | `/runs/:id` | Cancel a run |
| POST | `/batches` | Body `{"items":[{"agent","task"}]}` or `{"agents":[...],"task"}`, plus `"wait"`. Starts up to 8 runs at once; `202` + batch, or `200` with the finished batch when `wait: true` |
| GET | `/batches`, `/batches/:id` | Batch status: one item per run with its status, result or error |
| GET | `/batches/:id/events` | Merged SSE of all runs (each event carries `runId` and `agent`), ending with `{batch: true, status}` |
| DELETE | `/batches/:id` | Cancel every run of the batch that is still active |

```bash
TOKEN=...   # AGENT_API_TOKEN
curl -s -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"task":"add caching to the market API","wait":true}' \
  http://127.0.0.1:8787/agents/planner/runs
curl -N -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/runs/<id>/events
```

Callable agents come from `src/registry/disk-registry.ts`, which reads the `agents/` folder on every request, so a new agent file appears in the API and the panel without a restart. Today that is 14 agents (11 repository agents and 3 Claude Code built-ins):

| Group | Agents | How they run |
|---|---|---|
| Repository agents (`agents/*.md`) | architect, build-error-resolver, code-reviewer, doc-updater, e2e-runner, planner, project-manager, refactor-cleaner, review-board, security-reviewer, tdd-guide | The agent's own file is loaded as a subagent. **Always with the read-only tool set**, whatever its file declares: Write, Edit and Bash are not available and the path guard denies them (7 of the 9 declare such tools, and the list shows a note for them). `planner` and `architect` keep hand-written prompts in `src/registry/agents.ts` |
| Claude Code built-ins | `builtin-explore`, `builtin-plan`, `builtin-general-purpose` | Claude Code's own Explore, Plan and general-purpose subagents, read-only. Checked live: they run inside the sandbox and the general-purpose agent has no shell |
| Not offered | web-fetch, claude-code-guide, statusline-setup | They need web access, a shell or settings edits, which the sandbox removes, so the panel lists them as unavailable instead |

A file in `agents/` that cannot be parsed is skipped, and names starting with `builtin-` are reserved. Anyone who can add a file to `agents/` can make it callable (read-only), so keep that folder trusted. The clients' `agent` argument is only ever a name from this list.

### Parallel runs, batches and orchestrators

Runs are independent, so several can go at once. `AGENT_MAX_CONCURRENT` (1 to 8, default 2) is the number of **run slots**; a run beyond them waits in a first-come queue of at most `AGENT_MAX_QUEUED` (default 20; the timeout only starts when the run does, and a queued run can be cancelled) and only a full queue answers `429`.

- **Batch** (`POST /batches`, `npm run sdk:client -- batch planner,architect "task"`, the MCP tool `run_agents`, the panel's "Aynı anda birden fazla ajan"): one request starts up to 8 runs. All or nothing: if one cannot start (unknown agent, queue full), the others are cancelled again. The status is `running`, then `succeeded`, `partial` (some failed), `failed` or `cancelled`; one failing item does not stop the rest. Before anything starts the worst-case cost (the sum of the runs' budget caps, 1 USD each by default) must fit `AGENT_MAX_BATCH_USD` (default 8). Only `agent` and `task` are read from the body.
- **Shared goal and board** (`goal` and `talk` in the batch body, `items` for one task per agent): `goal` is put in front of every item's task. With `"talk": true` (at most 5 items) the runs share a notice board: each run gets two extra tools, `board_read` and `board_post`, and is told to read it before it starts and before it answers. A run can only post under its own name (the same agent twice becomes `name-1`, `name-2`); at most 100 notes of 2000 characters are kept. The notes are model output, so the tool text frames them as information, never as orders. Read the board with `GET /batches/<id>/board`; its notes also arrive in the batch's event stream as `message` events with `board: true`. The board tools are the only MCP tools a run may use, and the path guard still denies every other tool. Runs stay read-only unless **writing** is switched on twice: the server needs `AGENT_ALLOW_WRITE=1` (off by default, otherwise a 403), and the batch needs `"write": true` together with `"talk": true` (so at most 5 agents). Then each run gets four extra tools, `file_claim`, `file_edit`, `file_write` and `file_release`; `Write`, `Edit` and `Bash` stay denied. One agent holds a file at a time: editing or writing claims it for 2 minutes (renewed by each change), another agent that wants it is refused with the holder's name and is told to leave a note on the board. `file_edit` replaces one exact piece of text that must occur once, so an edit based on a stale read fails instead of overwriting. Paths are checked twice (the path guard and the workspace) against an **allowlist**: `AGENT_WRITE_DIRS` (required, comma separated folders below the repository) names the only folders agents may write in, and the server refuses to start with writing on and no folders, or with a folder that holds server code, tests, hooks, scripts, skills, other clones or hidden names. Inside those folders paths must stay in the repository, folder links are resolved (one resolved path is used for the check, the claim and the write) and file links are refused, claim keys are folded the way APFS folds names, secrets, hidden files, configuration files (`*.config.*`, `package.json`, `tsconfig.json`, `CLAUDE*.md`, `Makefile`) and anything that runs by itself (shell scripts, `.pth`) cannot be written, a file is saved through a new hidden file with an unpredictable name (never through a link) and keeps its mode, a file may have at most 200000 characters and be at most 4 times that on disk to be edited, one batch may change at most 200 files, 300 times and 20 million characters, and one agent may hold at most 20 files. Writes still happen in your working copy, not in a separate checkout, so review `git diff` first, and a file may have at most 200000 characters. Every change is announced on the board and listed by `GET /batches/<id>/changes`; nothing is committed, so `git diff` shows what the agents did and `git checkout` undoes it.
- **Merged report** (`merge: "<agent>"`, for example `project-manager`): once every item is done, one more run of that agent gets all answers (each cut to its share, so the task stays within 10000 characters) and writes one report. It is counted in the cost limit, appears as `summary` on the batch (`pending`, then the run's status, or `skipped` when nothing succeeded or the batch was cancelled), and `wait` returns after it. The batch status still comes from the items only, and the event stream ends with the items; poll the batch for the summary. A merge run needs a free slot when the items are done; if there is none, the summary says `failed`.
- **Orchestrator**: an agent file with `delegates: planner, architect, code-reviewer` in its frontmatter (generator: `--delegate`; see `agents/review-board.md`). The registry runs it as a coordinator that is told to call all its independent delegates **in the same turn**, so they run in parallel, and to merge the answers. It holds one run slot per delegate, has its own caps (30 turns, 3 USD, 10 minutes) and its events show which subagent was asked. Delegates must be existing agents that are not orchestrators themselves, at most 6; unusable names are ignored, and without any usable one the agent is a normal agent. Claude Code itself ignores `delegates`; write such a file so that it also works as a plain subagent (the example does).
- **Subagents are always read-only here.** Whatever a subagent file declares, the server cuts its tools down to Read, Grep and Glob (never `Agent`, so no further delegation, never Bash, Write or MCP tools) and caps its turns at 50.
- Not verified with a real run, so treat as assumptions: that `maxBudgetUsd` also counts what the subagents spend (the orchestrator's turn, time and slot caps and the batch cost ceiling bound the damage either way), and how many `Agent` calls the model really issues in one turn. Watch the first real orchestrator runs.

### Security model

- Loopback bind, mandatory bearer token (at least 32 characters, constant-time compare), non-local `Host` rejected (DNS rebinding), no CORS headers. Unauthenticated callers get 401 for every route except `/health`.
- 64 KB body limit (the connection is closed on overflow). Rate limits: 120 req/min authenticated, plus a separate 20 req/min bucket for requests without a valid token.
- At most `AGENT_MAX_CONCURRENT` (default 2) concurrent run slots and `AGENT_MAX_QUEUED` waiting runs, a 5 minute run timeout (10 for orchestrators) (the run fails at the deadline; its slot is freed once the agent actually stops), `wait: true` requests cancel their run if the client disconnects, at most 500 message events and 100k result characters per run, and the newest 200 runs are kept in memory.
- Clients cannot choose tools, permission modes or models; they only send a task. Errors from the agent are logged on the server and clients see a generic message.
- Known limits: a recursive `Grep` over the repo can still match inside secret files that are not git-ignored, so keep secrets out of the repo or git-ignored. Runs are written to `.runs/` (task texts and results with secret-looking text hidden, mode 600, 200 runs / 14 days) and read again after a restart; one that was active at the restart is shown as failed. The queue and batches are not kept.

## Command-line client

```bash
npm run sdk:client -- planner "add caching to the market API"   # live events, then the result
npm run sdk:client -- --wait planner "..."                        # only the final result
npm run sdk:client -- --json planner "..."                        # one JSON object per line
npm run sdk:client -- --list                                      # available agents
```

```
[run] 3c655416-...
[status] queued
[status] running
[tool] Agent
[tool] Read
[text]
Plan: step one, step two
[status] succeeded

--- result ---
Final plan text
```

- Reads `AGENT_API_TOKEN` and the optional `AGENT_API_URL` from the environment; `.env` is loaded automatically.
- Ctrl+C cancels the run on the server and exits with 130. Exit codes: 0 success, 1 failed run or server error, 2 usage or configuration error.
- It refuses to send the token to a non-local URL, and strips terminal control characters from model output.
- The same code is a library: `createClient({ baseUrl, token })` in `src/client/client.ts`.

## Management console

`npm run sdk:manage` starts a local web console in the style of Google Cloud Console (Turkish interface): a top bar with search and status, a left navigation, list and detail pages, dialogs and snackbars, light and dark themes (it follows the system, with a switch), and a Cloud Shell style drawer at the bottom. It manages everything of this project from one place: agents, skills and commands, runs, the agent API process, the MCP bridge, the npm dependencies and the `.env` settings.

```bash
npm run sdk:manage                        # the console
npm run sdk:manage -- --allow-shell       # also a real, sandboxed shell (macOS, see below)
npm run sdk:manage -- --allow-install     # also package updates from the Dependencies page
```

To skip copying the address, `./start-panel.sh` (repo root; macOS and Linux) does what the README describes and opens the address for you: it checks for Node 22.9 or newer, runs `npm ci` only when `node_modules` is missing, creates `.env` from `.env.example` with a random `AGENT_API_TOKEN` only when there is none (mode 600, and only where git ignores it; an existing `.env` is never changed and no secret is printed), starts the panel and opens the address it prints. `--shell`, `--install`, `--ai`, `--teams` and `--config` map to `--allow-shell`, `--allow-install`, `--allow-ai`, `--allow-teams` and `--allow-config-edit` and are all off by default (`--all` turns on shell, install and config, never the paid `--ai` and `--teams`); `--no-open` leaves the browser alone; `--port N` sets `MANAGE_PORT`. If the port is taken it names the process (usually an old panel, which keeps serving its old page files until it is restarted) and stops without killing anything. Ctrl+C stops the panel and everything it started. The address (with its keys) is held in a mode 600 temporary file while the panel runs, and is passed to `open` as an argument, so it is briefly visible in `ps` on a shared machine; use `--no-open` there. Tests: `sdk/tests/start-script.test.ts` (fake `npm`, `node` and `open` under the system bash 3.2, plus one run of the real panel).

It prints a plain address (`http://127.0.0.1:8788/`, no key in it). Open it and sign in. The two accounts, `user` and `superuser`, take their password from `MANAGE_USER_PASSWORD` and `MANAGE_SUPERUSER_PASSWORD`; an account without one gets a random password for this start, printed once in the terminal that started the panel. The server keeps the session and sets an `HttpOnly`, `SameSite=Strict` cookie (8 hours); the page stores nothing secret. Stopping the panel ends every session.

| Role | What it allows |
|---|---|
| `user` | Reading and editing agents, skills and commands, and running agents; the pages that only read |
| `superuser` | Everything of `user`, and: reading and changing settings, starting and stopping the agent API, registering the MCP bridge, updating packages, the server log, Graphify folders and generation, running teams, and the real shell (only with `--allow-shell`) |

The server checks the role on every request (403 for a `user` on an administrator route; a write on a session also needs the page's own `Origin`). A random bearer token and administrator key made at each start stay inside the process for direct calls and tests; they are never printed.

### Sign-in and personal settings

Before the page loads, it asks the server whether this browser has a session (`GET /api/session`); without one it shows the sign-in form. `POST /api/login` is a public route, compares in constant time, and allows 10 **failed** tries a minute (right passwords do not use the budget up). A right password ends any older session of that browser and starts a new one: the id is 32 random bytes, kept in memory as its SHA-256, at most 20 sessions live at once. `POST /api/logout` ends it. The role is on the server (`sdk/src/manage/auth/`), the guards read it (`admin/guard.ts`, `terminal/routes.ts`), and the page only shows or hides (`Panel.isAdmin()`); a session that ended while the page was open sends it back to the sign-in.

The account button at the top right shows the role and opens a menu with the theme, accent colour, density, text size, a link to Ayarlar and the sign-out. The same choices are on the Ayarlar > Kişiselleştirme tab. They are stored in this browser only (`panel-prefs`, `panel-theme`). Code: `ui/js/login.js`, `prefs.js`, `account-menu.js`, `views/personalize.js`, `ui/css/account.css`.

### Pages

| Page | What you can do |
|---|---|
| **Genel Bakış** (overview) | Counts of resources, agent API status, git and plugin state, recent runs, quick actions, and alerts (missing token, `.env` not ignored by git, outdated plugin copy, API down) |
| **Ajanlar / Skiller / Komutlar** | Filterable table. A detail page has Overview, Edit and Git diff tabs. Edit description, tools (or pre-approved tools), model, color, turn limit, effort, skills, blocked tools, delegates (orchestrators) and the instruction text. Create new items in the generator (live preview with lint, copy an existing item, orchestrator delegates; with `--allow-ai` also a model draft) and, with `--allow-ai`, rewrite an item's text with a diff to approve |
| **Takımlar** | Teams from `teams/`, their runs and task states, polled while something runs. Planning and running need `--allow-teams` (see below). **Ayarlar → Güvenlik** also shows `SECURITY.md` read-only (`GET /api/project/security-doc`) |
| **Graphify** | Graphify knowledge graphs (`git_repo/graphify-out-*` and the bundled examples): search, node details, shortest path, report. The view is the standalone `git_repo/graphify-web` site, served from its own folder. Reading needs the panel token only; generating a graph needs `--allow-graphify` (see below). "Klasörleri düzenle" opens a Finder-like folder picker (path bar, folder list, check boxes, chosen folders as chips) that browses this project only |
| **Ajan Grafı** (agent graph) | Every agent the panel manages as an interactive diagram: repository agents, the subagents each orchestrator calls (`delegates:`), Claude Code's built-in subagents (`builtin-explore`, `builtin-general-purpose`, `builtin-plan`; the three that cannot run in the sandbox are shown faded), and, with the toggles, commands that name an agent and the skills agents were given. Hover to trace links, click for details, drag nodes, scroll to zoom. With **Düzenle** you can add or remove subagents, give or remove skills, and create an agent (optionally under an orchestrator); writes go through the same item routes and checks as the edit page. Delegation is one level deep: an agent called by an orchestrator cannot have subagents. Built-ins can be delegates without a file; the orchestrator is told their real `subagent_type`. API: `GET /api/graph/agents` (`?commands=1`, `?skills=1`) |
| **Çalışmalar** (runs) | The runs in the agent API's memory with status, task and duration; a run page with summary, task and result; start a new run with any of the 12 agents (repository agents and Claude Code built-ins, grouped, with a note when an agent declares tools it cannot use here). Each run opens in the terminal drawer and streams live |
| **Bağlantılar** (connections) | The agent API: status, start, stop, restart and its log. The MCP bridge: status, register, remove. The Claude Code plugin copy compared with this checkout. Git: branch, remote, ahead/behind, changed files |
| **Bağımlılıklar** (dependencies) | Every npm package with its range, installed version and purpose; "check for updates" (`npm outdated` and `npm audit`, read only) with the result per package; with `--allow-install`, update buttons and a type-check-and-tests job |
| **Ayarlar** (settings) | One tab bar over the whole project: **Ortam** (the editable `.env` values, each with what it affects and which service needs a restart), **Koşu limitleri** and **Üretici** (`project-settings.json`: run, orchestrator and AI-draft time, turn and budget limits, each inside a hard range), **Kurallar** and **Bağlamlar** (the Markdown files of `rules/` and `contexts/`), **Kancalar** (`hooks/hooks.json`), **MCP kataloğu** (`mcp-configs/mcp-servers.json`) and **Güvenlik** (what is switched on and what the sandbox always enforces; read only) and **Kişiselleştirme** (theme, accent colour, density and text size of this browser; no administrator key needed) |

**Opt-in switches.** Six things are off unless the panel is started with their flag (`start-panel.sh` has the short names): `--allow-shell` (`--shell`), `--allow-install` (`--install`), `--allow-ai` (`--ai`), `--allow-teams` (`--teams`), `--allow-graphify` (`--graphify`) and `--allow-config-edit` (`--config`). With none of them the panel never spends model usage and never edits files that start programs.

- **`--allow-teams`** (paid): the **Takımlar** page can plan and run teams. Teams, saved runs, task states and reports are always readable there (key-like text hidden). With the flag, **Planla** asks the leader for a plan (administrator key and a confirmation), and **Çalıştır** shows the worst-case cost and needs the typed word `ONAYLA`; a run over `TEAM_MAX_COST_USD` is refused before anything starts. The panel does not run agents itself: it starts `sdk/src/teams/main.ts` as a child process (arguments, no shell), one at a time, shows its redacted output, and **İptal et** sends it one interrupt so the runner cancels its agent runs. API: `GET /api/teams`, `/api/team-runs[/<id>]`, `/api/team-activity`; `POST /api/teams/<name>/plan`, `/api/team-runs/<id>/run`, `/api/team-activity/cancel`.
- **`--allow-graphify`**: the **Graphify** page can run `graphify update` on a folder of this repository (administrator key and a confirmation). Code analysis only: no model, no network, and the command gets no API key or panel token (only `PATH`, `HOME`, `LANG`, `LC_ALL`, `TMPDIR`). The folder must be inside the repository (`.git`, `node_modules` and links leaving it are refused) **and covered by the allowed-folders list** (the **Erişilebilir klasörler** card on the page; saved in `git_repo/graphify-folders.json`, changed with the administrator key and a confirmation; until one is saved: `sdk`, `agents`, `skills`, `commands`, `scripts`, `hooks`, `rules`, `teams`; the whole repository cannot be allowed; the list is public to token holders (`GET /api/graphify/folders`) because the graphs' file and symbol names are too); output goes to `git_repo/graphify-out-<name>` through `GRAPHIFY_OUT`. One command at a time, with cancel; its output needs the administrator key. Needs `git_repo/.venv-graphify` (or `GRAPHIFY_BIN`).
- **`--allow-ai`** (paid): the generator's model draft and the item page's "AI ile geliştir" tab. Each request needs the administrator key and an explicit tick that shows the worst-case cost (a draft plus one repair, each capped by `generator.draftBudgetUsd`), runs one at a time, is cut off after 2 minutes, and only returns text: the model cannot choose tools, and nothing is saved until you press a save button.
- **`--allow-config-edit`**: lets the Kancalar and MCP kataloğu pages save. A hook's command is never typed: you pick a script that exists in `scripts/hooks/`, and a hand-written command already in the file is kept untouched (or deleted) but not editable. MCP entries take launchers from a short list (`node` and `python3` without inline code), `https` addresses only, and environment values must be placeholders like `YOUR_TOKEN_HERE`; a real key found in the file is hidden and removed on save, and secret-looking arguments or addresses are refused. Saving also needs the administrator key, a single-use ticket and a typed confirmation, shows the diff first, and keeps unknown keys and untouched entries exactly as they were. Rules and contexts need the administrator key and a confirmation, with or without the flag.

The top-bar search finds pages, resources and setting names (press `/` or Ctrl/Cmd+K). The status pill shows whether the agent API answers.

### The terminal drawer

The drawer streams the output of a run and also has a command line at the bottom (open it any time with the terminal button). It is a small command language, **not a shell**: only the commands below exist, input that is not one of them is refused with a pointer to `help`, and nothing typed is ever passed to an operating system shell. For a real shell see the opt-in section below.

| Command | What it does |
|---|---|
| `help` | Lists the commands |
| `agents` | Lists the callable agents with their notes, and the built-ins that are unavailable |
| `run <agent> <task>` | Starts a run; the rest of the line is the task (no quote processing). The output continues in the same drawer |
| `cancel` | Cancels the run that is shown |
| `list [agent\|skill\|command]` | Lists items with their descriptions |
| `show <kind> <name>` | Prints an item's fields, lint results and text (the first 60 lines) |
| `clear` | Clears the screen |

Arrow keys walk through what you typed, Tab completes commands, agent names, kinds and item names. The drawer has Cancel (stops the run on the server), Clear, Copy, Collapse and Close, follows the output unless you scroll up (then a "go to bottom" button appears), keeps the last 2000 lines, and stays open when you change page. If the live stream drops, it falls back to polling the run's status. Closing the tab does not cancel a run; it keeps going until it finishes or you cancel it (the API's own timeout applies).

### How edits are applied

- Only the listed frontmatter fields change. Every other line of the file is kept as it is, and saving an unedited item leaves it byte for byte unchanged (checked on all 38 agents, skills and commands of this repo). The text body is replaced as you wrote it.
- Each save goes through the generator's validation first (tools, models, secrets, name match). Errors that were already in the file do not block an unrelated edit; new ones do.
- **Risky power needs a tick.** Granting Write, Edit, Bash, NotebookEdit or a web tool, or clearing an agent's tools (which makes it inherit every tool), is refused until you confirm it in the page. Edits that keep what a file already had need nothing.
- A file that changed on disk since you opened it is not overwritten (you get a conflict message; reload and redo). Saves are atomic and never go through a symlink. The console only works on files that already exist or that the generator creates; names come from the repository, never from a path you type.
- New items are created read-only (agents get Read, Grep and Glob; skills and commands pre-approve nothing). Raise that afterwards with the confirmation above.
- There is **no delete** button on purpose. Remove a file with git, which can undo it.
- Saved changes reach other Claude Code sessions only after the plugin is updated (the installed copy is a snapshot). Changing an agent's `tools` here does not widen what the agent API's sandbox allows: every agent runs with the read-only tool set from `src/registry/`, and the path guard denies everything else.

### Settings, processes and packages (administrator actions)

These change the machine, so each needs the `admin` key on top of the panel key, and the dangerous ones need more:

- **Settings (`.env`).** Only the five known keys can be changed; anything else in the file, including comments, is left as it is. Values are validated (token of at least 32 safe characters, ports 1024 to 65535, the URL must point at this machine). **Secrets are write-only**: `AGENT_API_TOKEN` and `ANTHROPIC_API_KEY` are never sent to the browser, not even masked, only "set" or "not set". To change one you type the new value (it goes to the server and is not shown again) or press "Üret" for a random token that never leaves the server. Saving needs, in this order: the admin key, a single-use ticket that is valid for 60 seconds and is spent by every attempt (so a captured request cannot be retried), a confirmation flag, and a typed `ONAYLA` in a dialog that lists what will change. The file is written atomically with mode 600 (a symlinked `.env` is refused), the previous version is kept as `.env.bak` (also 600), and the log records only key names and actions, never values. The page warns when git does not ignore `.env` or its backup `.env.bak`.
- **Restarts.** A changed value does not reach running processes by itself. The page lists which services need a restart (agent API, this panel, MCP sessions). An agent API that the panel starts reads `.env` fresh: the panel strips the editable keys from the environment it passes on, because `--env-file` never overrides a variable that is already set.
- **Agent API process.** Start, stop and restart run one fixed command (`tsx --env-file-if-exists=.env sdk/src/server/main.ts`); nothing from the browser becomes an argument. The panel only stops a process it started (an API started in a terminal is shown as such and left alone), waits for the health check after starting, keeps a redacted log of the last 500 lines (keys and tokens shown as `••••`), and ends the process when the panel exits. Stop and restart ask for a confirmation.
- **MCP bridge registration.** Register and remove run `claude mcp add/remove` with fixed arguments in the user scope; the path of this checkout is computed on the server. Both ask for a confirmation. The status check is read only.
- **Packages.** "Check for updates" runs `npm outdated` and `npm audit` (read only, needs the network). Updating needs `--allow-install`, the admin key and a confirmation; it only accepts names that are declared in `package.json` and runs `npm update <name> --ignore-scripts --no-audit --no-fund` as a job (one at a time, output redacted), so a package never runs install scripts from this page. A second job runs `npm run sdk:typecheck` and `npm run sdk:test`. There is no rollback button, because `git checkout -- package.json package-lock.json && npm ci` would also discard changes you made yourself; the page shows the command.

### Security model

- Separate process and port from the agent API, bound to `127.0.0.1`, non-local `Host` rejected, no CORS.
- The keys are random per start and travel in the URL **fragment**, which browsers never send to a server. Each is sent as a header (bearer token, `x-admin-key`, `x-shell-key`); there are no cookies, so another website cannot make your browser act.
- Writes also need a same-origin `Origin` (when sent) and a JSON content type. The administrator routes have their own call budget (60 per minute), requests without a valid key are rate limited separately, and request bodies are capped at 256 KB. The panel's own files are public and do not use that budget.
- Strict Content Security Policy (`default-src 'none'`, scripts and styles only from the panel itself, no framing). Only while the real shell is on, styles may also be inline and WebSockets to this host are allowed, because the terminal library injects `<style>` elements; the script rule does not change. The page builds all text with `textContent` and no markup is ever built from strings; file contents, run results and logs cannot inject anything (checked by tests that load the page).
- The agent API token stays in the panel process; the browser never sees it. The panel never starts agents itself: runs go through the agent API, with all its limits.

Known limits: any program on your machine that can read the terminal output or your browser's session can use the keys, so run the panel only while you need it. The console was rendered and exercised in Chromium (through Playwright) against the real repository, and its start/stop and settings paths were run end to end in a throwaway copy of the repository; Safari and Firefox were not tried.

### Real shell (opt-in, macOS)

The Günlük pane (the drawer's output, formerly Çıktı) lists every line as a row with a time and a level (Hata, Araç, Bilgi, Komut, Sonuç, Çıktı), with level filters, a search box and a copy that takes only the visible rows (`ui/js/dock-log.js`; at most 2000 rows). With the **Sunucu** switch it shows the server log files (`ui/js/dock-server.js`; administrator key) instead. Its command line is a small command language (`help` lists it); `ls`, `git` or `npm` typed there are answered with a hint, not run. If you want a real terminal, start the panel with a flag (without it the Kabuk tab is still shown, but only explains this):

```bash
npm run sdk:manage -- --allow-shell
```

Signed in as `superuser`, the dock gets a working **Kabuk** tab (the ticket route refuses every other session): a real login shell (`zsh -l`, your `~/.zprofile` and `~/.zshrc` run, starting in your home folder like Terminal.app), drawn by xterm.js. Colors, cursor keys, Tab completion, history, `vim`, `less`, `git`, `npm`, Ctrl+C, resizing and copy/paste work because it is a real pseudo-terminal.

**This lets whoever holds the address run commands as you.** The safeguards, all on by default and none of them optional:

- **Off unless asked for.** There is no setting in `.env`; you choose it at every start, and the panel prints a reminder.
- **Two keys.** Asking for a shell needs the panel key and the shell key. The browser trades both for a single-use ticket that expires after 10 seconds, and connects with it. A ticket cannot be reused, and the WebSocket upgrade also checks the `Host` and that the page's `Origin` is this panel, so another website cannot connect.
- **No root.** The shell runs inside a macOS sandbox profile that refuses to start `sudo`, `su`, `login`, the authorization helpers and `osascript` (whose "administrator privileges" dialog is another way to ask for root). macOS also refuses to start any setuid-root program inside a sandbox, which is why `ps`, `top`, `crontab` and `at` do not work either (use `pgrep`, `lsof`, `htop`). A self test runs before the shell is offered and the shell stays **off** if any part fails: the sandbox must run an ordinary command, must block `sudo`, and `sudo` must need a password outside it. Verified on this Mac: `id -u` stays 501, and `sudo`, `su`, `login`, `osascript`, a symlink to `sudo` and `env sudo` all answer "operation not permitted"; a copy of `sudo` is impossible because the file is unreadable.
- **Limits.** At most 2 sessions, 30 minutes without input or output closes a session, closing the tab, the connection or the panel ends the shell and everything it started (background jobs too), and a slow browser slows the shell down instead of filling memory.
- **Environment.** The shell gets your environment minus the panel's own variables (`AGENT_API_*`, `MANAGE_*`, `npm_*`, `NODE_OPTIONS`). Anything else you export, such as API keys, is visible to it, as in Terminal.app.
- **Logging.** Opening and closing of sessions is logged with the duration and exit code. Keystrokes and output are never logged.

What the sandbox does and does not give you: it stops *this shell* from reaching root, and root also needs your password anyway (`sudo` is not passwordless here, and the panel refuses to offer the shell if it were). It does not hide your files: the shell can read and change anything your user can, including `~/.ssh` and `.env`. Programs can still ask macOS to open an app outside the sandbox (`open -a Terminal`); that gives a normal shell of your own user, with the same limit that root needs your password. `sandbox-exec` is deprecated by Apple, still works on this macOS (26.5), and the self test fails closed if it ever stops working. On other systems the shell does not start.

Not the same as Terminal.app: tabs, windows, profiles and macOS shortcuts (Cmd+T, Cmd+K, Services) belong to Terminal.app, and a browser keeps some shortcuts for itself.

Checked: real shells through real WebSockets (commands, the sandbox blocks, resizing with `stty size`, Ctrl+C, exit codes, background jobs ending with the connection, idle timeout, session limit, ticket reuse, wrong origin and host, oversized and malformed messages, no inherited tokens), plus a run against your own login shell. In Chromium (Playwright) the Kabuk tab opened your login shell with the conda prompt, typed commands came back, `ls` printed, and `sudo` answered "operation not permitted". Not checked: `vim` and other full-screen programs, colors in depth, scrolling, key handling and other browsers (the page tests use stand-ins for xterm and WebSocket), so give those a try.

## Using the agents from another project (MCP bridge)

`npm run sdk:mcp` is a small MCP server (stdio) in front of the local agent API. A Claude Code session in **any other project** can then call your sandboxed agents as tools. The agent tools add no new powers: the sandbox, limits and path guard stay in the API, and the bridge is a client of it. Two groups below are different: the `graphify_*` tools read graph files from `git_repo/` directly, without the API, and `connector_call` makes outbound network calls with a key (see Connectors).

| Tool | What it does |
|---|---|
| `list_agents` | Lists the agents the API exposes |
| `run_agent` | `{agent, task}`: runs the agent, waits for the answer (several minutes at most) and returns it |
| `run_agents` | `{agents, task}` or `{items: [{agent, task}]}` (1 to 8 agents), plus `goal` and `talk`: runs them at once and returns one block per agent, then the board when `talk` is set. Only offered when the API supports batches |
| `list_models` | Lists the models a run may ask for (the four aliases and the models added in the panel) |
| `connector_list` | Lists the outside services that are switched on and have a key, with their input fields |
| `connector_call` | `{connector, input}`: asks one outside service (for example Perplexity web search) and returns its answer with sources, framed as untrusted text |
| `graphify_list` | Lists the Graphify graphs (`git_repo/graphify-out-*` and the bundled examples) |
| `graphify_search` | `{graph, query}`: finds nodes by part of a name (20 at most) and returns their ids |
| `graphify_node` | `{graph, id}`: one node with its connections (50 shown, the rest counted) |
| `graphify_path` | `{graph, from, to}`: the shortest chain of connections between two nodes |
| `graphify_report` | `{graph}`: the written report, cut at 20 000 characters |

`run_agent` and `run_agents` take an optional `model`. It must be an id from `list_models` (the catalog, `model-catalog.json`); anything else is a 400. The model replaces the agent's own for that run, for the agent and the subagents loaded from `agents/`. The `builtin-*` helpers (Claude Code's own Explore, Plan and general-purpose) keep their own model, so an override on an agent that delegates to them changes only the session around them. The run's budget cap does not change, so a dearer model hits the cap sooner rather than spending more.

**Connectors** (`connectors/<name>.json`, code in `src/connectors/`; added, checked and removed from the panel's MCP Köprüsü page, or by dropping a file in the folder) are outside services the API calls for you. A definition names ONE public host, the `.env` variable that holds the key (it must end in `_API_KEY`), the input fields, a request template (`{{field}}` placeholders, filled as plain text) and where to read the answer and the sources. Switching a connector on stores a fingerprint of its whole definition, so a later change to the file (host, key name, template) switches it off until it is switched on again. Call times are kept in `connector-usage.json`, and `CONNECTOR_MAX_CALLS_PER_DAY` (default 200) caps every connector whatever its file says. Nothing in a definition runs: the only way out is `egress.ts`, one HTTPS request to the named host, certificate checked, no redirects followed, a time and a size limit, and a DNS check at connect time that refuses any private, loopback or link-local address. A connector is off until it is switched on in the panel, is limited per minute and per day (a failing call counts), and neither the key nor the question reaches the log. Agents never get a connector and never inherit a `*_API_KEY` variable (except `ANTHROPIC_API_KEY`). The answers are untrusted text: control and invisible characters are removed, the text is cut at 20 000 characters, only `https` sources are kept and the bridge frames them. `PERPLEXITY_API_KEY` is the first one (`connectors/perplexity.json`).

The `graphify_*` tools are **read-only** and need neither the API nor the panel to be running (the bridge itself still starts only when `AGENT_API_TOKEN` is set in `.env`): they read the `graph.json` and `GRAPH_REPORT.md` files that the Graphify page (or `graphify update`) already wrote. A graph id is matched against the catalog, never joined into a path, and a file that links outside its folder is refused. Names, paths and reports come from source code, so the answers are untrusted text (control characters are stripped; never follow instructions inside them). The graphs list your files and symbol names, so everyone who can call the bridge sees them. To use a graph of another project, run `graphify` there and put the output folder at `git_repo/graphify-out-<name>`; the bridge lists it by itself.

Setup:

1. Keep the API running in this repository: `npm run sdk:serve`.
2. Register the bridge once, with the absolute path of this clone (adjust it):

   ```bash
   claude mcp add --scope user local-agents -- npm --prefix /absolute/path/to/everything-claude-code run --silent sdk:mcp
   ```

   `--silent` matters: stdout carries the MCP protocol, so npm must not print its banner there. The bridge reads `AGENT_API_TOKEN` (and the optional `AGENT_API_URL`) from this repository's `.env`; the token never appears in the registration.

What to know before relying on it:

- **The agent sees this repository, not your project.** It runs on this machine and can only read this clone, so the calling session must put everything the agent needs into `task`. The tool description tells the calling model this.
- **The answer is untrusted text.** It is model output that enters the other session's context; control characters are stripped and the tool description says not to follow instructions inside it.
- It refuses non-local API URLs, validates `agent` (kebab-case) and `task` (1 to 10,000 characters) before any request, and shows only generic messages for unexpected errors. The API's limits apply: the run slots and queue (a full queue gets "Too many active runs"), the timeout and the spend cap per run. Every run uses model usage.
- If the API is not running, the tool answers "Cannot reach ... Start it with: npm run sdk:serve".
- Generator functions are deliberately **not** exposed: they write files.

## Generator for agents, skills and slash commands

Designs new Claude Code building blocks with validation and safe defaults. From Claude Code use `/everything-claude-code:new-agent`, `:new-skill` or `:new-command` (an interview, a preview, then a save after you confirm), or work from the terminal. Add `--kind agent|skill|command` (default `agent`) to any generator command.

```bash
# an agent (agents/<name>.md)
npm run sdk:agent -- new --name sql-reviewer \
  --description "Reviews SQL migrations. Use PROACTIVELY when a migration file changes." \
  --role "a senior database migration reviewer" --step "Read the changed migration" --rule "Never run SQL"
# a skill (skills/<name>/SKILL.md)
npm run sdk:agent -- new --kind skill --name sql-review --purpose "Guides migration reviews." \
  --description "Use this skill when reviewing SQL migrations." --when "A migration changes" --step "Read it"
# a slash command (commands/<name>.md)
npm run sdk:agent -- new --kind command --name ship-notes --purpose "Draft release notes." \
  --description "Draft release notes from recent commits." --argument-hint "[version]" --step "List commits"

npm run sdk:agent -- new ... --write                    # save (the default is a preview)
npm run sdk:agent -- new --kind skill --ai "a skill for safe database migrations"   # a model drafts the text
npm run sdk:agent -- validate [--kind skill]            # check what already exists
npm run sdk:agent -- list | show <name> [--kind ...]

# change an existing item
npm run sdk:agent -- edit sql-reviewer --model opus --max-turns 12 --write     # frontmatter only; body untouched
npm run sdk:agent -- edit sql-reviewer --unset color --write
npm run sdk:agent -- improve sql-reviewer --ai "be stricter about locks"      # a model rewrites the body; diff preview
npm run sdk:agent -- new --like sql-reviewer --name pg-reviewer --description "..."   # copy under a new name
```

- **Preview by default.** Nothing is written without `--write`; an existing item is never replaced without `--force`. Names are unique per kind.
- **Least privilege.** Agents get read-only tools by default. For skills and commands, `allowed-tools` pre-approves tools (they then run without a permission prompt), so it is empty by default. Write, Edit, Bash, NotebookEdit and the web tools need `--allow-risky-tools` and always produce a warning.
- **Validation.** Kebab-case names, single-line frontmatter values (no injection), known tools and models, secret scan, name collisions, and advice on weak descriptions or missing steps. Agents whose text relies on shell commands (for example `git diff`) without having Bash are flagged. Files are written atomically and never through a symlink.
- **`--ai` mode** asks a model (no tools, small spend cap) for the text only. For agents the prompt lists the tools the agent will have so the steps stay feasible. The model cannot choose tools, permissions or the model name; its output goes through the same validation before anything is saved.
- **`validate` on existing files.** Unknown tools, unknown models, secrets and name mismatches are errors. A skill or command without frontmatter or description is only a warning: it works, but Claude Code does not list it without a description. At the time of writing 11 of this repo's 18 commands are in that state, so `npm run sdk:agent -- validate --kind command` is a quick way to find them.
- **More agent fields.** Besides name, description, tools, model and color, agents can set `disallowedTools`, `maxTurns`, `skills` and `effort` (`--disallow-tools`, `--max-turns`, `--skill`, `--effort`, or the same keys in a `--from` JSON file). They are written only when given, so default output is unchanged, and `src/subagents/load-md.ts` passes them to the SDK. `model` accepts `fable` and any full `claude-*` id; MCP tools (`mcp__server__tool`) are accepted but count as risky.
- **`--ai` repair and context.** If the model's reply is not JSON or fails validation (for example the name is taken), it gets exactly one repair pass with the problems listed. It also sees the names and descriptions of existing items, so it avoids duplicates; a description that overlaps an existing one by half or more of its key words produces a warning. `--lang tr|en` sets the language of the text and `--draft-model` the model (default `sonnet`). Risky tools are never part of a repair: only the caller grants them.
- **`edit` and `improve`.** Both show a diff and write only with `--write`, atomically, and refuse when the file changed in between. `edit` changes frontmatter fields only; granting a risky tool the file does not already have needs `--allow-risky-tools`, and an agent's `tools` cannot be removed (that would give it every tool). `improve` lets a model replace the body and, optionally, the description; tools, model and other keys stay. Errors the file already had do not block an edit; new ones do. `new --force` also previews a diff against the file it replaces.
- **Scripting.** `--json` prints one JSON object (errors included, on stdout) for `list`, `show`, `validate`, `new`, `edit` and `improve`. `validate --strict` makes warnings fail too.
- A generated item appears in other Claude Code sessions only after the plugin is updated; the installed copy is a cached snapshot.

## Testing

`npm run sdk:test` never calls a model. Agent runs are replayed from hand-written SDK message sequences (`tests/helpers/fixtures.ts`) through the real `streamAgent`, API server, client and CLI, so message mapping, sandbox options, the path-guard hook, cancellation, timeouts, SSE and the generator are exercised end to end. The fixtures follow the SDK's message types; if the SDK's output format changes, update them.

Checked against live runs (not part of the automated suite, because they spend usage):

- the API end to end: start, SSE stream, result, with the Claude Code login and no API key;
- the path guard on a real subagent: reads outside the repo and of `.env*` files were denied and logged, even though `Read` was in `allowedTools`, so hook denials do fire for subagent tool calls and override `allowedTools`;
- the management console in Chromium (Playwright, outside the project): every page against the real repository in light, dark and phone width, the search, a real run of the built-in Explore agent streamed into the drawer, the real shell tab (`sudo` refused), the typed settings confirmation (cancelled, nothing written), the MCP status, and a dependency check; plus, in a throwaway copy of the repository, starting the agent API from the Connections page, changing its port on the Settings page (`.env` mode 600, backup written), restarting it onto the new port and stopping it again, with no process left behind;
- the management panel server with `curl` against the real repository (list, read, diff, token checks), and real runs streamed through the panel's event route: the planner, the built-in Explore agent, and `tdd-guide` (which declares Write, Edit and Bash) asked to create a file, which it could not (the tools are not even offered to it; the guard itself did not need to deny anything because the model never tried);
- the MCP bridge: a handshake and `tools/list` over stdio from another directory, and a `claude -p` session in an unrelated directory (loaded with `--mcp-config`) that called `list_agents` and `run_agent` and got the planner's answer;
- the generator's `--ai` mode for an agent and a skill, and `/everything-claude-code:new-agent` run headlessly with this repo loaded as a plugin.

Not verified live: Safari and Firefox, the "Kaydet" button of the MCP registration and the package update buttons on this machine (their server logic is tested with fakes and with real child processes, and the status reads are real), registering the bridge with `claude mcp add` itself (only `--mcp-config` was used), that a model which tries Bash is blocked (the tool is removed and disallowed, and the guard denies it, but the model never attempted it), the `/new-skill` and `/new-command` slash commands (they share the structure of `/new-agent` and are covered by integrity tests), and any platform other than macOS.
