# Agent SDK

Claude Agent SDK code for this repo. Subagents are defined once in `../agents/*.md` and loaded here via `loadAgentDefinitions`, so Claude Code and the SDK share the same definitions.

## Layout

| Path | Purpose |
|---|---|
| `src/agents/` | Main agents (one file each) |
| `src/subagents/` | Loads `agents/*.md` into SDK `AgentDefinition`s |
| `src/config/` | Default options (read-only tools, `default` permission mode) |
| `src/lib/` | `runAgent` wrapper: input validation, options, error handling |
| `src/hooks/`, `src/tools/` | SDK hook callbacks and custom MCP tools (empty for now) |
| `tests/` | `node:test` suites |

## Commands

```bash
cp .env.example .env            # set ANTHROPIC_API_KEY (or sign in with Claude Code)
npm run sdk:test                # unit tests
npm run sdk:typecheck           # tsc --noEmit
npm run sdk:run -- "your task"  # runs the example agent
```

## Adding an agent

1. Create `src/agents/my-agent.ts` that calls `runAgent({ prompt }, overrides)`.
2. Widen `allowedTools` / `permissionMode` only through explicit overrides.
3. Add a subagent by dropping a markdown file with `name`, `description`, `tools`, `model` frontmatter into `../agents/`.

## Local agent API

HTTP API over the agents, bound to `127.0.0.1` only (no new dependencies, plain `node:http`).

```bash
echo "AGENT_API_TOKEN=$(openssl rand -hex 24)" >> .env   # also set ANTHROPIC_API_KEY
npm run sdk:serve                                        # http://127.0.0.1:8787
```

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness (no token needed) |
| GET | `/agents` | List callable agents |
| POST | `/agents/:name/runs` | Body `{"task": "...", "wait": false}`. `202` + run, or `200` with the finished run when `wait: true` |
| GET | `/runs`, `/runs/:id` | List runs / run status and result |
| GET | `/runs/:id/events` | Live Server-Sent Events (`status`, `message`) until the run ends |
| DELETE | `/runs/:id` | Cancel a run |

```bash
TOKEN=...   # AGENT_API_TOKEN
curl -s -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"task":"add caching to the market API","wait":true}' \
  http://127.0.0.1:8787/agents/planner/runs
curl -N -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/runs/<id>/events
```

Security model:
- Loopback bind, mandatory bearer token (at least 32 characters, constant-time compare), non-local `Host` rejected (DNS rebinding), no CORS headers. Unauthenticated callers get 401 for every route except `/health`.
- 64 KB body limit (the connection is closed on overflow). Rate limits: 120 req/min authenticated, and a separate 20 req/min bucket for requests without a valid token.
- Max 2 concurrent runs, 5 min run timeout (the run fails at the deadline; its slot is freed once the agent actually stops), `wait: true` requests cancel their run if the client disconnects, per-run spend cap (`maxBudgetUsd`), at most 500 message events and 100k result characters per run, and the newest 200 runs are kept in memory.
- Agents and their tools come from `src/registry/agents.ts`; clients cannot set tools or permission modes. Errors from the agent are logged server-side and clients only see a generic message.
- Agent sandbox (`src/lib/run-agent.ts`): `tools` limits what the model can see (`allowedTools` alone only auto-approves), Bash/Write/Edit/WebFetch/WebSearch are disallowed, only the registry's subagents are loaded, and the run ignores user/project settings, plugins and MCP servers (`settingSources: []`). `AGENT_API_TOKEN` is removed from the environment before agents start.
- Path guard (`src/hooks/path-guard.ts`, a `PreToolUse` hook on every tool): `Read`/`Grep`/`Glob` outside the repo (symlinks, `..`, `~`, absolute or brace-smuggled globs, control characters) are denied, as are secret-looking files (`.env*`, keys, certificates, credentials, `.git`/`.ssh`/`.aws` directories) judged on the resolved target with Unicode folding, and any tool that is not Read/Grep/Glob/Agent.
- Known limits: a recursive `Grep` over the repo can still match inside secret files that are not git-ignored, so keep secrets out of the repo or git-ignored. Runs live in memory and are lost on restart. Not yet verified against a live run: that SDK hooks fire for subagent tool calls, and that a hook deny overrides `allowedTools` (documented by the SDK, but untested here).

New API agents: add an `AgentSpec` to `src/registry/agents.ts` (keep tools read-only unless you mean otherwise).

## Command-line client

Talks to the local API and shows run events as they happen. Start the server in one terminal (`npm run sdk:serve`), then in another:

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

- Reads `AGENT_API_TOKEN` (and optional `AGENT_API_URL`, default `http://127.0.0.1:8787`) from the environment; `.env` is loaded automatically.
- Ctrl+C cancels the run on the server and exits with 130. Exit codes: 0 success, 1 failed run or server error, 2 usage or configuration error.
- It refuses to send the token to a non-local URL, and strips terminal control characters from model output.
- The same code is available as a library: `createClient({ baseUrl, token })` in `src/client/client.ts`.

## Testing without spending anything

`npm run sdk:test` never calls a model. Agent runs are replayed from hand-written SDK message sequences (`tests/helpers/fixtures.ts`) through the real `streamAgent`, API server and client, so message mapping, sandbox options, the path-guard hook, cancellation, timeouts, SSE and the CLI are all exercised end to end. The fixtures follow the SDK's message types; if the SDK's output format changes, update them.

What this cannot prove is how a real model behaves (for example that it never attempts a blocked tool). That needs a live run, which spends money, so it is a manual check: start the server, run the client, and watch `tool call denied` entries in the server log.

## Generator for agents, skills and slash commands

Designs new Claude Code building blocks with validation and safe defaults. From Claude Code use `/everything-claude-code:new-agent`, `:new-skill` or `:new-command` (an interview, a preview, then a save after you confirm), or work directly from the terminal. Add `--kind agent|skill|command` (default `agent`) to any generator command.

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
```

- **Preview by default.** Nothing is written without `--write`; an existing item is never replaced without `--force`. Names are unique per kind.
- **Least privilege.** Agents get read-only tools by default. For skills and commands, `allowed-tools` pre-approves tools (they then run without a permission prompt), so it is empty by default. Write, Edit, Bash, NotebookEdit and the web tools need `--allow-risky-tools` and always produce a warning.
- **Validation.** Kebab-case names, single-line frontmatter values (no injection), known tools and models, secret scan, name collisions, and advice on weak descriptions or missing steps. Agents whose text relies on shell commands (for example `git diff`) without having Bash are flagged. Files are written atomically and never through a symlink.
- **`--ai` mode** asks a model (no tools, small spend cap, your Claude Code login) for the text only. For agents the prompt lists the tools the agent will have so the steps stay feasible. The model cannot choose tools, permissions or the model name; its output goes through the same validation before anything is saved.
- **`validate` on existing files.** Unknown tools, unknown models, secrets and name mismatches are errors. A skill or command without frontmatter or description is only a warning: it works, but Claude Code cannot list it without a description (most of this repo's commands are in that state). Pre-approved risky tools are warnings too.
- A generated item appears in other Claude Code sessions after the plugin is updated; the installed copy is a cached snapshot.
