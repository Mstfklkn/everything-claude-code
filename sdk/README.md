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
