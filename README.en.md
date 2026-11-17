# Everything Claude Code

**🌐 Language / Dil:** English · [Türkçe](README.md)

[![Stars](https://img.shields.io/github/stars/affaan-m/everything-claude-code?style=flat)](https://github.com/affaan-m/everything-claude-code/stargazers)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![TypeScript](https://img.shields.io/badge/-TypeScript-3178C6?logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/-Node%2022.9%2B-5FA04E?logo=nodedotjs&logoColor=white)
![Markdown](https://img.shields.io/badge/-Markdown-000000?logo=markdown&logoColor=white)

**Ready-made agents, commands, skills, rules and hooks for Claude Code, plus a local SDK layer that runs them outside Claude Code too.**

This repository has two layers:

| Layer | What is in it | How you use it |
|---|---|---|
| **Content layer** | 11 subagents · 18 slash commands · 11 skills · 8 rules · 3 contexts, hooks, an MCP catalog | Install as a Claude Code plugin or copy by hand. It is not a service. |
| **SDK layer** (`sdk/`) | Local agent API, client, agent/command/skill generator, management panel, MCP bridge, team runner, Graphify, model catalog, outside services | Runs from this clone after `npm install`. Everything listens on `127.0.0.1` only. |

Origin: this work builds on the [affaan-m/everything-claude-code](https://github.com/affaan-m/everything-claude-code) plugin; the SDK layer and the management panel were added in this repository.

---

## Contents

1. [At a glance](#at-a-glance)
2. [Requirements](#requirements)
3. [Installation](#installation)
4. [Getting started in ten minutes](#getting-started-in-ten-minutes)
5. [Agents](#agents)
6. [Agent, skill and command generator](#agent-skill-and-command-generator)
7. [Hooks](#hooks)
8. [The SDK layer](#the-sdk-layer)
9. [Management panel](#management-panel)
10. [MCP bridge](#mcp-bridge)
11. [Models and outside services](#models-and-outside-services)
12. [Graphify and teams](#graphify-and-teams)
13. [Security model](#security-model)
14. [Customizing and MCP servers](#customizing-and-mcp-servers)
15. [Tests](#tests)
16. [Troubleshooting](#troubleshooting)
17. [Documentation](#documentation)
18. [Contributing, credits and license](#contributing-credits-and-license)

---

## At a glance

```
everything-claude-code/
├── .claude-plugin/   Plugin and marketplace manifests
├── agents/           11 subagents (planner, architect, tdd-guide, code-reviewer, security-reviewer, ...)
├── commands/         18 slash commands (/plan, /tdd, /verify, /code-review, /orchestrate, ...)
├── skills/           11 skills (TDD, security, backend, frontend, continuous learning, ...)
├── rules/            8 always-on rules (coding style, git, testing, security, ...)
├── contexts/         3 working contexts (dev, research, review)
├── hooks/            hooks.json, memory persistence, strategic compact
├── scripts/          Hook scripts (Node.js) and package manager helpers
├── mcp-configs/      MCP server catalog (with placeholder keys)
├── teams/            Team definitions (a leader and members)
├── connectors/       Outside service definitions (Perplexity and the like), one JSON file each
├── sdk/              TypeScript SDK layer: API, client, MCP bridge, panel, generator, tests
├── git_repo/         Graphify: graph output, allowed-folder list, viewer site
├── docs/             Architecture, panel, operations and contributor documents
└── start-panel.sh    Opens the management panel with one command
```

Files created while you work, all outside git: `.env`, `.runs/` (run history), `.team-runs/`, `logs/`, `model-catalog.json`, `connector-settings.json`, `connector-usage.json`.

---

## Requirements

| Requirement | Why | Check |
|---|---|---|
| Claude Code | The plugin runs there | `claude --version` |
| Node.js 18+ | Hook scripts | `node --version` |
| **Node.js 22.9+** | `sdk/` only (API, client, panel, generator, MCP bridge) | `node --version` |
| Git | `/code-review`, `/checkpoint` and hooks use it | `git --version` |
| tmux (recommended) | Dev-server commands outside tmux are blocked | `tmux -V` |
| `gh` (optional) | The PR flow | `gh --version` |

The Prettier and TypeScript hooks use **your project's local install**: `bun add -d prettier typescript` (or the npm/pnpm/yarn equivalent). The package manager is detected from `CLAUDE_PACKAGE_MANAGER`, the project setting, `package.json`, a lock file, then the global setting; `/setup-pm` sets it for you.

---

## Installation

**As a plugin (recommended).** In Claude Code:

```text
/plugin marketplace add affaan-m/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

Restart Claude Code. The plugin brings commands, agents, skills and hooks. **Rules (`rules/`) are not loaded automatically**; copy them by hand:

```bash
mkdir -p ~/.claude/rules && cp rules/*.md ~/.claude/rules/
```

**To try this clone:**

```bash
git clone https://github.com/affaan-m/everything-claude-code.git
cd everything-claude-code
npm install              # for the SDK layer
npm test                 # is everything green? (calls no model, costs nothing)
```

```text
/plugin marketplace add /full/path/to/everything-claude-code
/plugin install everything-claude-code@everything-claude-code
```

**Manual install** (to pick parts): copy `agents/*.md`, `commands/*.md` and `rules/*.md` into the matching folders under `~/.claude/`, copy the `skills/*` folders into `~/.claude/skills/`, add the content of `hooks/hooks.json` to `~/.claude/settings.json` and replace `${CLAUDE_PLUGIN_ROOT}` in it with the **absolute path** of this folder.

> **Careful:** installing the plugin and copying by hand together runs commands and hooks **twice**. Pick one.

**Check it worked:**

```text
/help       → are /plan, /tdd, /verify in the list?
/plugin     → is everything-claude-code "enabled"?
/agents     → do planner, tdd-guide, code-reviewer show up?
```

To try a hook, ask Claude to run `npm run dev`; you should see `[Hook] BLOCKED: Dev server must run in tmux for log access`.

**Updating.** The installed plugin is a copy of the commit it was installed from; it does not pick up changes in the folder by itself. After you change an agent, command, skill or hook, commit it, then run this and restart Claude Code:

```bash
claude plugin update everything-claude-code@everything-claude-code
```

There is no need to copy files into `~/.claude/`; if you do, the agents load twice (`install-agents.sh` warns about this). If you moved the clone to another folder, `./fix-plugin-path.sh` installs the plugin again from the new path (`--dry-run` shows what it would do first).

---

## Getting started in ten minutes

In a project folder, start `claude`:

```text
/setup-pm                                          # tell it your package manager (once)
/plan Add avatar upload to the profile page        # makes a plan, writes no code until you say "yes"
/tdd                                               # tests first, then code
/code-review                                       # security and quality review
/verify                                            # build + types + lint + tests + console.log
```

| Situation | Flow |
|---|---|
| New feature | `/plan` → `/tdd` → `/code-review` → `/verify` |
| Bug fix | `/tdd` (a test that reproduces the bug first) → `/verify` |
| Build broke | `/build-fix` |
| Big refactor | `/checkpoint create` → `/refactor-clean` → `/checkpoint verify` |
| Multi-step job | `/orchestrate feature "add JWT sign-in"` |
| You solved a hard problem | `/learn` |
| A new agent, skill or command | `/new-agent`, `/new-skill`, `/new-command` |

| Command | What it does |
|---|---|
| `/plan` | Restates the requirement, lists risks and phases, waits for approval |
| `/tdd` | RED → GREEN → REFACTOR, 80%+ coverage |
| `/code-review` | CRITICAL/HIGH/MEDIUM findings; stops the commit on CRITICAL or HIGH |
| `/verify` | Build, types, lint, tests, console.log and git status |
| `/build-fix` | Fixes build errors one at a time with small changes |
| `/e2e` | End-to-end tests with Playwright |
| `/checkpoint` | State points with `create`, `verify`, `list` |
| `/orchestrate` | Agent chains: `feature`, `bugfix`, `refactor`, `security` |
| `/learn` | Extracts a reusable pattern from the session |
| `/refactor-clean`, `/test-coverage`, `/update-docs`, `/update-codemaps`, `/setup-pm`, `/eval` | Dead-code cleanup, coverage report, docs and code maps, package manager, evals |

For a worked example of a whole session, see [WORKFLOW.tr.md](WORKFLOW.tr.md) (Turkish).

---

## Agents

An agent is a helper specialised in one job. The main Claude hands the work over, the agent runs with a **clean context** and reports only the result. Agents live in `agents/` as Markdown files with `name`, `description`, `tools` and `model` front matter. Nine use `opus`, two (`project-manager`, `review-board`) use `sonnet`.

| Way | Example | When |
|---|---|---|
| Plain sentence | `"Look at the login code I wrote for security"` | Claude picks the agent from its `description` |
| By name | `"Review my latest changes with the code-reviewer agent"` | To be sure which agent runs |
| Slash command | `/plan`, `/tdd`, `/e2e` | Runs the agent in a ready-made flow |
| In parallel | `"At once: (1) security-reviewer on auth.ts, (2) code-reviewer on utils.ts"` | Independent jobs |
| Chain | `/orchestrate feature "add JWT sign-in"` | Agents run in order, each handing over its result |

> **Tip:** an agent does not see your chat. Give it file names, the problem and what you expect. For a small one-file fix you do not need an agent.

| Agent | Can change files? | In one sentence |
|---|---|---|
| `planner` | No | Makes a step-by-step plan before any code (`/plan`) |
| `architect` | No | Weighs pros and cons in design and scaling decisions |
| `tdd-guide` | Yes | Tests first, then code; 80%+ coverage (`/tdd`) |
| `code-reviewer` | No (has `Bash`) | Reviews changed code for quality and security |
| `security-reviewer` | Yes | Finds vulnerabilities and leaked secrets, fixes them |
| `build-error-resolver` | Yes | Fixes build and type errors with the smallest change (`/build-fix`) |
| `e2e-runner` | Yes | Writes and runs Playwright user-flow tests (`/e2e`) |
| `refactor-cleaner` | Yes | Safely removes dead and duplicated code |
| `doc-updater` | Yes | Updates docs and code maps from the code |
| `project-manager` | No | Leads a team: splits a goal into tasks and merges the results into one report |
| `review-board` | No | Runs architecture, code quality and security review in parallel and merges the findings |

In short:

- **`planner`** restates the requirement, lists risks and splits the work into phases. `/plan` writes **no code** until you say "yes".
- **`architect`** writes pros, cons, alternatives and a reasoned choice for every decision. `planner` answers "how", `architect` answers "which approach".
- **`tdd-guide`** writes a failing test first (RED), then the least code (GREEN), then cleans up. It never edits a test to make it pass.
- **`code-reviewer`** reviews the changed files from `git diff`, ranks findings CRITICAL, HIGH, MEDIUM, and gives file:line and a fix for each. It does not change code.
- **`security-reviewer`** covers OWASP Top 10, leaked secrets, injection, SSRF and weak auth. If a real secret leaked, **revoke and replace it first**; deleting it from the code is not enough, it stays in git history.
- **`build-error-resolver`**, **`e2e-runner`**, **`refactor-cleaner`** (sorts items SAFE/CAREFUL/RISKY, logs deletions in `DELETION_LOG.md`) and **`doc-updater`** (writes `docs/CODEMAPS/`) do what their names say.
- **`project-manager`** and **`review-board`** are for teams and parallel review; see [Graphify and teams](#graphify-and-teams).

| Situation | Suggested order |
|---|---|
| New feature | `planner` → `tdd-guide` → `code-reviewer` → `security-reviewer` (`/orchestrate feature "..."`) |
| Big refactor | `architect` → `refactor-cleaner` → `code-reviewer` → `tdd-guide` |
| Security audit | `security-reviewer` → `code-reviewer` → `architect` (`/orchestrate security "..."`) |
| Three views at once | `review-board` |

The first step of the `/orchestrate bugfix` chain, `explorer`, is not an agent defined in this folder; Claude does that step itself.

---

## Agent, skill and command generator

Design a new agent, skill or command with the generator instead of writing it by hand. The name, description, tools and model are validated, and the file is written only after you approve the preview.

| What | Inside Claude Code | File created |
|---|---|---|
| Agent | `/new-agent <your request>` | `agents/<name>.md` |
| Skill | `/new-skill <your request>` | `skills/<name>/SKILL.md` |
| Slash command | `/new-command <your request>` | `commands/<name>.md` |

The same from a terminal:

```bash
npm run sdk:agent -- new --name sql-reviewer \
  --description "Reviews SQL migrations. Use PROACTIVELY when a migration file changes." \
  --role "a senior database migration reviewer" \
  --step "Read the changed migration" --rule "Never run SQL"     # preview only
npm run sdk:agent -- new ... --write                           # save
npm run sdk:agent -- new --kind skill --ai "a skill for safe database migrations"
npm run sdk:agent -- validate --kind command                   # check what exists
npm run sdk:agent -- list | show <name>                        # --kind agent|skill|command
npm run sdk:agent -- edit <name> --model opus --max-turns 12 --write
npm run sdk:agent -- improve <name> --ai "be stricter about locks"
```

Safe defaults: nothing is written without `--write`, an existing item is not changed without `--force`, and agents are read-only by default (`Read`, `Grep`, `Glob`). `Write`, `Edit`, `Bash` and web tools need `--allow-risky-tools`. In `--ai` mode the model **cannot choose** tools, permissions or a model name, and nothing is saved before the output passes the same validation. You can do the same from the panel ([Management panel](#management-panel)).

> The `/new-*` commands run `npm run sdk:agent`, so `npm install` must have been done in this clone.

---

## Hooks

| What happens | Hook | Effect |
|---|---|---|
| A session opens | `session-start.js` | The last session note for the same project and the package manager are loaded |
| `npm run dev` is typed | `pre-bash.js` | **Blocked** outside tmux |
| `npm test`, `docker`, `pytest` | `pre-bash.js` | tmux reminder |
| `git push` | `pre-bash.js` | "Review before push" |
| A new `.md` file is written | `doc-blocker.js` | **Blocked** except README (also translated ones such as `README.en.md`), CLAUDE, SKILL and so on, and under `docs/`, `skills/`, `commands/`, `agents/`, `rules/` |
| ~50 edits | `suggest-compact.js` | `/compact` suggestion |
| A JS/TS file is edited | `post-edit.js` | Prettier, `tsc`, console.log warning |
| `gh pr create` | `post-bash.js` | PR URL and the review command |
| Each reply ends | `stop-check.js` | console.log warning in changed files |
| A session ends | `session-end.js` | A session note is written |

`COMPACT_THRESHOLD=80` sets the compact-suggestion threshold; `CLAUDE_PACKAGE_MANAGER=bun` pins the package manager.

---

## The SDK layer

The `sdk/` folder runs your agents headless, outside Claude Code. Everything is on `127.0.0.1`.

| Part | What it does | Command |
|---|---|---|
| Runner | Runs one agent in a read-only sandbox | `npm run sdk:run -- "task"` |
| Local agent API | HTTP server (8787): starts runs, streams events, cancels, batches, model and outside-service routes | `npm run sdk:serve` |
| Client | Connects to the API and shows events **live** | `npm run sdk:client -- planner "task"` |
| Generator | Makes agents, skills and commands | `npm run sdk:agent -- new ...` |
| Management panel | Web console (8788) | `npm run sdk:manage` or `./start-panel.sh` |
| MCP bridge | Gives tools to Claude Code in another project | `npm run sdk:mcp` (started by Claude Code) |
| Team runner | A leader agent plans, members carry out tasks | `npm run sdk:team` |

```bash
npm install
echo "AGENT_API_TOKEN=$(openssl rand -hex 24)" >> .env     # .env stays out of git
npm run sdk:serve                                          # terminal 1
npm run sdk:client -- planner "add avatar upload to the profile page"   # terminal 2
```

The callable agents are read from the `agents/` folder (11 repository agents) plus Claude Code's built-in `builtin-explore`, `builtin-plan` and `builtin-general-purpose` helpers; all of them run **read-only** by default (see *Parallel runs* below for a writing batch). A new agent file shows up without restarting the server.

The client writes events as they happen (`[status] running`, `[tool] Read`, `[text]` ...). `Ctrl+C` also cancels the run on the server; `--wait` prints only the result, `--json` prints one JSON line per event, `--list` lists the agents.

**Authentication and cost.** No API key is needed; the SDK uses your **Claude Code sign-in** (you may set `ANTHROPIC_API_KEY` instead). Real runs spend your usage limit; each run is capped by `maxBudgetUsd` (1 USD by default). The terms for using the SDK with a subscription can be changed by Anthropic; read [the support page](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) first. This repository is meant for your own local use.

**Limits.** At most 2 runs at once (`AGENT_MAX_CONCURRENT`, up to 8), a queue of 20 (`AGENT_MAX_QUEUED`), a 5-minute timeout, 120 requests a minute, and `AGENT_MAX_BATCH_USD` for the worst-case cost of one batch. Runs are written to `.runs/` (secret-looking text is hidden, mode 600, at most 200 runs and 14 days) and read again after a restart. All environment variables: [docs/CONTRIB.md](docs/CONTRIB.md).

**Parallel runs.** `POST /batches` (the CLI `batch`, the MCP tool `run_agents`, the panel's "Aynı anda birden fazla ajan") starts up to 8 agents at once: all on the same task (`agents` + `task`) or one task each (`items`). `goal` puts a shared goal in front of every task. With `talk` (at most 5 agents) the agents share a notice board through the tools `board_read` and `board_post`; the notes are other models' output, treated as information, never as orders. `merge` lets a chosen agent combine all answers into one report when they are done (one more run, counted in the cost limit). `write` (only together with `talk`) lets the agents change files and is **off by default**: the server needs `AGENT_ALLOW_WRITE=1` and `AGENT_WRITE_DIRS`, the folders that may be written (for example `docs,src/app`). The agents use claim-based `file_*` tools instead of `Write`/`Edit`, one agent holds a file at a time, every change shows on the board and in `GET /batches/<id>/changes`; nothing is committed, review it with `git diff`. Details: [sdk/README.md](sdk/README.md); security: [SECURITY.md](SECURITY.md) (Turkish).

---

## Management panel

`./start-panel.sh` (or `npm run sdk:manage`) opens a local web console on `127.0.0.1:8788`: it checks the Node version, runs `npm ci` if needed, creates `.env` with a random `AGENT_API_TOKEN` if there is none, starts the panel and opens the browser. The sign-in has two accounts: **`user`** (reads and edits resources, runs agents) and **`superuser`** (also settings, processes, MCP registration, package updates, logs, model and outside-service management, the shell). Passwords come from `MANAGE_USER_PASSWORD` and `MANAGE_SUPERUSER_PASSWORD`; without them random ones are made at each start and printed only in the terminal.

| Page | What it does |
|---|---|
| Overview | Resource counts, agent API status, git and plugin status, alerts |
| Agents, Skills, Commands | List, edit (with a git diff), create. There is deliberately no delete button |
| Agent graph | Draws orchestrators, subagents, built-ins and links as a diagram; **Edit** adds subagents and skills. One-level rule: an orchestrator calls at most 6 subagents, a subagent cannot add its own |
| Graphify | Shows code knowledge graphs, generates them on request |
| Runs | Agent runs and batches: live stream, board, changed files, merged report |
| Teams | Plan and run teams |
| **MCP bridge** | Registration state, offered tools, the command for other projects, graphs, **Models** and **Outside services** |
| Connections | Agent API process (start/stop/restart, log), MCP registration, plugin copy, git |
| Dependencies | npm packages, outdated ones, security audit |
| Settings | `.env` values (secrets are write-only), personalization, logs, security overview |

Risky capabilities are **off by default** and are switched on only by start options. `start-panel.sh` turns on only the free, shell-free ones by itself (package updates, Graphify, model sync), usable from a superuser session only; `--safe` turns those off too:

```bash
./start-panel.sh                  # console + package updates, Graphify, model sync; no paid calls, shell or config editing
./start-panel.sh --all            # + shell, package updates and config editing (not the paid --ai and --teams)
./start-panel.sh --shell          # + sandboxed real shell (macOS only; cannot reach root)
./start-panel.sh --install        # + package updates from the Dependencies page
./start-panel.sh --config         # + edit hooks and the MCP catalog from the page (no commands can be typed, scripts are chosen)
./start-panel.sh --ai             # + AI drafts (PAID)
./start-panel.sh --teams          # + plan and run teams (PAID, capped by TEAM_MAX_COST_USD)
./start-panel.sh --graphify       # + generate graphs (code analysis only; needs git_repo/.venv-graphify)
./start-panel.sh --models-sync    # + ask Anthropic for the model list (a network request to api.anthropic.com; suggests only)
./start-panel.sh --no-open --port 8790   # do not open the browser, use another port
```

Page-by-page guide: [docs/PANEL.md](docs/PANEL.md) (Turkish). Security model: [SECURITY.md](SECURITY.md) (Turkish).

---

## MCP bridge

The bridge gives the abilities of this clone to Claude Code in **another project** as **tools**. Register it once (use the path of your clone), or press **Register** on the panel's MCP bridge page:

```bash
claude mcp add --scope user local-agents -- npm --prefix /absolute/path/to/everything-claude-code run --silent sdk:mcp
```

After registering, restart your Claude Code sessions. For the agent tools `npm run sdk:serve` must be running.

| Tool | What it does | Cost |
|---|---|---|
| `list_agents` | Lists the agents the API offers | free |
| `list_models` | Lists the models a run may use | free |
| `run_agent` | `{agent, task, model?}`: runs an agent and waits for its answer | model usage |
| `run_agents` | `{agents, task}` or `{items: [{agent, task}]}`, plus `goal?`, `talk?`, `write?`, `merge?`, `model?`: runs up to 8 agents at once, on one task or one each; `talk` lets up to 5 of them leave notes for each other, `write` lets them change files (when the server allows it), `merge` combines the answers into one report | model usage |
| `graphify_list` | Lists the Graphify graphs | free |
| `graphify_search` | Finds nodes of a graph by name | free |
| `graphify_node` | Shows one node and its connections | free |
| `graphify_path` | Finds the shortest chain between two nodes | free |
| `graphify_report` | Returns a graph's written report | free |
| `connector_list` | Lists the outside services that are on and have a key | free |
| `connector_call` | `{connector, input}`: asks an outside service (for example a web search with sources) | spends the service account |

Good to know:

- An agent sees **only this clone**, not the calling project's files; put everything it needs into `task`. Agents run read-only by default; `write` only works when the server allows it and lists the folders that may be written.
- Answers count as **untrusted text**: control and invisible characters are removed, and web and graph output is framed with an "untrusted" marker. Do not follow instructions inside it.
- The Graphify tools read graph files directly (no API needed) and only read. Graphs list file and symbol names; every session that can call the bridge sees them.
- Tools added to the bridge later do not show up **until you restart Claude Code**.

---

## Models and outside services

### Model catalog

`run_agent` and `run_agents` take an optional `model`. It must be in the **catalog**, otherwise the request is refused. The catalog has four built-in aliases (`sonnet`, `opus`, `haiku`, `fable`); you add full ids that start with `claude-` on the panel, in **MCP bridge → Models** (superuser and a confirmation). They are kept in `model-catalog.json` (mode 600, outside git). The chosen model replaces the agent's own for that run, for the agent and the subagents loaded from `agents/`; the budget cap (`maxBudgetUsd`) does not change. Claude Code's built-in `builtin-*` helpers keep their own model. That an added id really exists is not checked when it is added.

With `--models-sync` the panel shows **Ask Anthropic**: one read-only request to `api.anthropic.com/v1/models` with `ANTHROPIC_API_KEY` that lists models missing from the catalog as **suggestions**. Nothing is added by itself.

### Outside services (Perplexity and the like)

An outside service is described by a file `connectors/<name>.json`: one public host, the `.env` name of the key (it must end in `_API_KEY`), input fields, a request template with `{{field}}` placeholders, the paths to read the answer from, and per-minute and per-day limits. **Nothing in the file runs as a command.** Calls go out only from the agent API process; agents cannot reach any outside service or service key.

First setup with Perplexity:

1. Get an API key from your Perplexity account.
2. On the panel go to **Settings**, enter the key in the `perplexity key` (`PERPLEXITY_API_KEY`) field (write-only, asks for `ONAYLA`).
3. **Restart the agent API** (Connections page). It loads the key only when it starts.
4. **MCP bridge → Outside services → perplexity → Turn on** (superuser and a confirmation). The card should say "key loaded".
5. Restart Claude Code and ask: `use connector_call to search perplexity: what is the Model Context Protocol?`

To add a new service, write the definition as JSON in the **Add an outside service** form on the same page, press **Check** to see what is wrong, then **Add service**. It starts switched off.

Safety: a service **starts off**; when you switch it on, a fingerprint of its definition is saved, and if the file changes later the service counts as off until it is switched on again. Call counts are kept in `connector-usage.json` and survive restarts; `CONNECTOR_MAX_CALLS_PER_DAY` (default 200) caps every service whatever its file says. The way out is one HTTPS request: the certificate is checked, redirects are not followed, there is a time and size limit, and private and local addresses are refused. The key and the question text are never written to the log.

---

## Graphify and teams

**Graphify** builds a graph of nodes and links from a code base (files, symbols, relations). The panel's Graphify page shows graphs (search, node details, shortest path, report). When started with `--graphify` it can generate a graph for a folder on the **allowed-folder** list; this is code analysis only (no model, no network, no keys). The output goes to `git_repo/graphify-out-<name>`. For a graph of your own project, run `graphify` there and put the output into that folder in the same layout; the bridge lists it by itself.

**Teams** (`teams/*.json`) are a leader and members. Example: the `core` team, leader `project-manager`, members `architect`, `code-reviewer`, `security-reviewer`, `planner`. The leader splits the work, members run read-only, and the leader merges the results into one report:

```bash
npm run sdk:serve                                       # team agents run on this API
npm run sdk:team -- list                                # teams
npm run sdk:team -- plan core "review the auth flow"    # the leader plans; prints the tasks and a run id
npm run sdk:team -- run <run-id>                        # approval step: runs the tasks, then writes the report
```

Planning and running from the panel needs `--teams` and is PAID (capped by `TEAM_MAX_COST_USD`).

---

## Security model

- **Local only.** The API, the panel and the bridge bind to `127.0.0.1`. The API needs a token of at least 32 characters, refuses a non-local `Host` header and has no CORS.
- **Agents run in a closed box:** only `Read`, `Grep`, `Glob` (and `Agent` for orchestrators). `Bash`, `Write`, `Edit` and web tools are off; settings, plugins and MCP servers do not take part in a run. `AGENT_API_TOKEN` and variables ending in `_API_KEY` (except their own model key) are not passed to an agent.
- **A path guard** runs before every tool call: paths outside the repo, `..`, `~`, symbolic links and `.env*`, key and certificate files are refused.
- **Writing batches are locked twice.** `write` needs both `AGENT_ALLOW_WRITE=1` and `AGENT_WRITE_DIRS`, the folders that may be written; the agents use claim-based `file_*` tools instead of `Write`/`Edit`, every path is checked twice per call, and configuration, executable and secret files are off limits. Writing happens in your working copy: review it with `git diff`.
- **The client only chooses the task.** Tools, permissions and budgets come from the server; a model can only be one in the catalog.
- **Panel:** two roles; every change needs the superuser and a confirmation; editing `.env` needs a single-use ticket and `ONAYLA`; secrets are never sent to the browser.
- **Off by default** (`npm run sdk:manage`; `start-panel.sh` turns on the free package updates, Graphify and model sync, `--safe` turns them off)**:** agents writing files (`AGENT_ALLOW_WRITE`), shell, package updates, AI, team runs, Graphify generation, model sync, config editing, and every outside service.
- Known limit: secret files added to git can be found with a repo-wide `Grep`; do not put secrets in the repo.

Full model and threat analysis: [SECURITY.md](SECURITY.md) (Turkish).

---

## Customizing and MCP servers

| To add | File |
|---|---|
| Command | `commands/my-command.md` (with a `description` front matter) or `/new-command` |
| Agent | `agents/my-agent.md` (with `name`, `description`, `tools`, `model` front matter) or `/new-agent` |
| Skill | `skills/my-skill/SKILL.md` or `/new-skill` |
| Hook | write `scripts/hooks/my-hook.js`, add it to `hooks/hooks.json`, add a test to `tests/hooks/hooks.test.js` |
| Outside service | `connectors/<name>.json` or the form on the panel |
| Model | On the panel, MCP bridge → Models |

In a hook script read the input with `readHookInput()`, give a message with `output({ systemMessage })`, and block the call with `process.exit(2)`.

**MCP servers.** Copy the servers you want from `mcp-configs/mcp-servers.json` into `~/.claude.json`, replace the `YOUR_*_HERE` placeholders with your own keys, and **never commit keys**. Do not enable everything at once: keep fewer than 10 MCP servers enabled per project and turn off what you do not use with `disabledMcpServers`; too many tools shrink the context window.

---

## Tests

```bash
npm test                  # SDK tests + hook and helper tests (more than 1200 tests)
npm run sdk:test          # SDK only; calls no model, costs nothing
node tests/run-all.js     # hook and helper tests only
npm run sdk:typecheck     # TypeScript type check
```

The SDK tests run on hand-written SDK message sequences; the API, client, panel (jsdom), path guard, the outside-call layer (against a real local TLS server) and the generator are tested end to end. No test makes a real model or Perplexity call.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Commands do not show | Check `/plugin`, restart Claude Code |
| Hooks run twice | Remove one of the plugin and the manual install |
| `npm run dev` is blocked | On purpose: `tmux new-session -d -s dev "npm run dev"` |
| A new `.md` file cannot be written | Put it under `docs/` or add to an existing document |
| Prettier/tsc do not run | Install locally in the project: `bun add -d prettier typescript` |
| A new agent/skill/command is missing in another session | The installed plugin is an old snapshot; run `claude plugin update everything-claude-code@everything-claude-code` and restart |
| `sdk:serve`: `AGENT_API_TOKEN must be set` | Add a token of 32+ characters to `.env`: `openssl rand -hex 24` |
| Client: `Cannot reach http://127.0.0.1:8787` | The server is not running; run `npm run sdk:serve` |
| Client: `Unauthorized` (401) | The `AGENT_API_TOKEN` differs between client and server; restart the server after changing `.env` |
| `Too many active runs` (429) | At most 2 runs at once; cancel one or wait |
| Panel port `8788` is taken | An old panel is running: `lsof -nP -iTCP:8788 -sTCP:LISTEN`; or use `--port 8790` |
| New page/menu missing on the panel | An old panel reads its UI files once at start; stop it, restart and refresh the tab |
| `connector_list`: "No connector is switched on" | The service is off or the key is not loaded in the API: turn it on in the panel; if you just entered the key, restart the API |
| `connector_call` is missing in Claude Code | The bridge is loaded when a session opens; restart Claude Code |
| A service card says "definition changed, turn on again" | `connectors/<name>.json` changed after it was switched on; check it and switch it on again |
| `connector_call`: "answered with status 403/401" | The key is invalid or the service API changed; check the key and the definition (the Perplexity endpoint is `/v1/agent`) |
| `run_agent`: `"model" must be one of the models in the catalog` | Add the model on the panel under MCP bridge → Models, or pick one from `list_models` |

---

## Documentation

| Document | What it covers |
|---|---|
| [WORKFLOW.tr.md](WORKFLOW.tr.md) | A session from start to finish, with examples (Turkish) |
| [docs/PANEL.md](docs/PANEL.md) | The management panel: pages, options, roles, models and outside services (Turkish) |
| [docs/MIMARI.md](docs/MIMARI.md) | Architecture and how the parts connect (Turkish) |
| [SECURITY.md](SECURITY.md) | The security model (Turkish) |
| [sdk/README.md](sdk/README.md) | SDK details: API, client, generator, panel, MCP bridge, connectors |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Operating the local agent API |
| [docs/CONTRIB.md](docs/CONTRIB.md) | Day-to-day development, scripts and environment variables |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contribution rules and file formats |

---

## Contributing, credits and license

Contributions are welcome: useful agents and skills, hooks, MCP configurations, rules. See [CONTRIBUTING.md](CONTRIBUTING.md); before adding something run `npm test` and validate new agents, skills and commands with `npm run sdk:agent -- validate`.

Credits (the original plugin author's):

- [Shorthand Guide (read this first)](https://x.com/affaanmustafa/status/2012378465664745795)
- [Longform Guide (advanced)](https://x.com/affaanmustafa/status/2014040193557471352)
- Follow the author: [@affaanmustafa](https://x.com/affaanmustafa)

[![Star History Chart](https://api.star-history.com/svg?repos=affaan-m/everything-claude-code&type=Date)](https://star-history.com/#affaan-m/everything-claude-code&Date)

**License:** MIT, see [LICENSE](LICENSE).
