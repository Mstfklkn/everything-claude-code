# Runbook: operating the local agent API

This repository is a Claude Code plugin plus a **local** tool (`sdk/`): there is no hosted service, no deployment pipeline and no alerting system. This runbook covers what can actually be operated: the local agent API on your machine, the plugin installed in Claude Code, and how to undo changes. Where a classic runbook section does not apply, it says so.

See [CONTRIB.md](CONTRIB.md) for setup and the scripts and environment reference, and [sdk/README.md](../sdk/README.md) for how the API works.

## At a glance

| Item | Value |
|---|---|
| Server | `npm run sdk:serve`, foreground process, `127.0.0.1:8787` (`AGENT_API_PORT`) |
| Health check | `curl -s http://127.0.0.1:8787/health` returns `{"success":true,"data":{"status":"ok"}}` (no token needed) |
| Logs | JSON lines on stderr, one object per line |
| State | Runs and their events are written to `.runs/` (`RUNS_DIR`; mode 700/600, secrets hidden, at most 200 runs and `RUNS_KEEP_DAYS` days, default 14) and read again after a restart; a run that was active at the restart is shown as failed ("The API restarted while this run was active"). `RUNS_TO_FILE=0` keeps it in memory only. Batches and the queue are not kept |
| Auth | Bearer `AGENT_API_TOKEN` from `.env` |
| Management console | `npm run sdk:manage` or `./start-panel.sh` (opens the address for you), `127.0.0.1:8788` (`MANAGE_PORT`). Prints a plain address (no key in it) and, for an account without a password in `.env`, a password made up for this start. `--allow-install` turns on package updates, `--allow-ai` AI drafts (spends model usage) `--allow-graphify` generating Graphify graphs from the Graphify page (code analysis only, no model usage; needs `git_repo/.venv-graphify` or `GRAPHIFY_BIN`), `--allow-teams` planning and running teams from the Takımlar page (spends model usage, capped by `TEAM_MAX_COST_USD`) and `--allow-config-edit` editing of hooks and the MCP catalog |
| Panel sign-in | Accounts `user` and `superuser`. A password comes from `MANAGE_USER_PASSWORD` / `MANAGE_SUPERUSER_PASSWORD`; without one a random password is made for each start and printed in the terminal only. The server keeps the session (cookie `panel_session`, HttpOnly, SameSite=Strict, 8 hours); `superuser` is the administrator and the only one that may use the shell. 10 failed tries a minute, then 429 |
| Limits | 2 concurrent runs (`AGENT_MAX_CONCURRENT`, 1 to 8), 5 minute run timeout, 64 KB request body, 120 requests/min (20/min without a valid token) |

## Starting, stopping and updating

**Deployment.** There is nothing to deploy; "deploying" is starting the process from a checkout.

```bash
git switch <branch>              # the code you want to run
npm install                      # when package-lock.json changed
npm run sdk:typecheck && npm test   # optional: confirm the checkout is healthy
npm run sdk:serve                # terminal stays attached; logs go to stderr
```

Keep a log file outside the repository (nothing in `.gitignore` covers `*.log`):

```bash
npm run sdk:serve 2>> ~/agent-api.log
```

**Verify it is up.**

```bash
curl -s http://127.0.0.1:8787/health
lsof -nP -iTCP:8787 -sTCP:LISTEN       # which process owns the port
```

**Stop.** Press Ctrl+C (or send SIGTERM). The server cancels every active run first, so no agent keeps working in the background, then exits with code 0. If the terminal is gone:

```bash
pkill -f "sdk/src/server/main.ts"
```

**Update to new code.** Stop the server, switch or pull the branch, `npm install` if the lockfile changed, start it again. Open client sessions fail with "Cannot reach ..." until it is back; runs in flight are lost.

**Update the Claude Code plugin.** The plugin is a cached snapshot of a commit. On this machine the marketplace source is the local clone, so updating it from `/plugin` installs **whatever commit is checked out right now**; switch to the branch you intend to ship first. The installed commit is recorded in `~/.claude/plugins/installed_plugins.json`. Restart Claude Code after updating.

## Monitoring

There is no metrics endpoint and no alerting. What exists:

- **Log files:** every SDK process writes JSON lines to `logs/<source>-<day>.jsonl` (`source` is `api`, `panel`, `team`, `mcp` or `cli`), as well as to stderr for `api` and `panel`. Files are mode 600, a day's file moves on to `.1`, `.2`... past 10 MB, and each source keeps at most 14 days and 50 files. `LOG_DIR`, `LOG_LEVEL` (`debug`, `info`, `warn`, `error`) and `LOG_TO_FILE=0` change this. Secret-looking keys and tokens are hidden before anything is written; task texts, passwords and shell contents are never written.
- **In the panel:** the drawer's **Günlük** tab has a **Sunucu** switch (administrator key) that shows these files, newest last, with a source list and the same level filters and search. Events of the browser terminal (typed commands without their task text, run start and cancel, errors) are logged with `channel":"terminal"`; sign-in attempts with `channel":"auth"`. Successful reads are logged at `debug`, refused requests (401, 403, 429) at `warn`.

- **Liveness:** `GET /health`.
- **Request log:** one `request` entry per request with `requestId`, `method`, `path`, `status` and `durationMs`. By outcome: 5xx is `error`, 4xx (refused: 401, 403, 429) is `warn`, a plain GET or HEAD is `debug` (a poller would fill the log; set `LOG_LEVEL=debug` to see them), everything else `info`.
- **Security log:** a `tool call denied` entry (tool name and reason, never tool input) whenever the path guard blocks a call.
- **Failure log:** `agent run failed` with the run id and the real error; clients only ever see a generic message.

Useful checks (replace the log path as needed):

```bash
jq -c 'select(.level=="warn" or .level=="error")' logs/panel-$(date +%F).jsonl   # today's problems in the panel
jq -c 'select(.channel=="terminal")' logs/panel-*.jsonl                           # what happened in the browser terminal
jq -c 'select(.channel=="auth")' logs/panel-*.jsonl                               # sign-ins
grep '"level":"error"' ~/agent-api.log                     # failures
grep 'tool call denied' ~/agent-api.log                    # blocked tool calls
grep -c '"status":401' ~/agent-api.log                     # requests without a valid token
grep -c '"status":429' ~/agent-api.log                     # limits hit
```

| Signal | Likely meaning | Action |
|---|---|---|
| Repeated 401s | A wrong token, or something probing the port | Check what is calling; rotate the token if in doubt (see below) |
| `tool call denied` for paths outside the repo or `.env*` | A model tried to leave the sandbox, possibly steered by text in a task | The guard did its job; review the task that triggered it |
| 429 responses | Concurrency or rate limit reached | Wait, cancel stuck runs, or lower the load |
| `Run timed out after 300000ms` | An agent ran past the deadline | Inspect the task; the run slot is freed when the agent stops |
| `server error` at startup | Port already in use | See the table below |

## Common issues and fixes

| Symptom | Cause | Fix |
|---|---|---|
| `AGENT_API_TOKEN must be set` / `must be at least 32 characters` | Missing or short token | Put `openssl rand -hex 24` output after `AGENT_API_TOKEN=` in `.env` |
| Client: `Cannot reach http://127.0.0.1:8787` | Server not running | `npm run sdk:serve` |
| Client or curl: 401 `Unauthorized` | Token differs between server and client | Make both read the same `.env`; restart the server after editing it |
| 403 `Forbidden host` | Request sent with a non-local `Host` header | Call `127.0.0.1` or `localhost` directly, not through a proxy or alias |
| 429 `Too many active runs` | Two runs are already active | `GET /runs`, then cancel one with `DELETE /runs/<id>` |
| `./start-panel.sh` says "Port 8788 kullanımda" | A panel (often an old one, which keeps serving its old page files) or another program holds the port | Stop the process it names (Ctrl+C in its terminal, or `kill <PID>`) and run it again, or pick another port with `--port` |
| `server error` and exit 1 on start | Port in use | `lsof -nP -iTCP:8787 -sTCP:LISTEN`, stop that process or set `AGENT_API_PORT` |
| Client: `Refusing to send the token to a non-local server` | `AGENT_API_URL` points off this machine | Use a local URL; the token must not leave the machine |
| Run fails with `Agent run failed` | Agent or login problem; details are only in the server log | `grep 'agent run failed' ~/agent-api.log`; check you are signed in to Claude Code |
| Run ends `error_max_turns` or hits the spend cap | Task too large for the per-run limits | Narrow the task; limits live in `sdk/src/config/defaults.ts` |
| A new agent, skill or command is missing in other sessions | The installed plugin is an older snapshot | Update the plugin (see above) and restart Claude Code |
| MCP tool in another project says `Cannot reach ...` | The API is not running | `npm run sdk:serve` in this clone |
| MCP server fails to start in the other project (`/mcp` shows it as failed) | Missing `AGENT_API_TOKEN` in this clone's `.env`, a wrong `--prefix` path, or npm printing to stdout | Check `.env`, the absolute path, and that the registration uses `run --silent` |
| The page shows the sign-in again, or requests return 401 | The session ended (8 hours, Çıkış, or the panel was restarted: sessions live in memory) | Sign in again. After a restart a password that was made up is new: read it in the terminal, or set `MANAGE_*_PASSWORD` in `.env` |
| The page says `Ayarlar kilitli`, or Connections buttons are disabled | You signed in as `user` | Sign out (top right) and sign in as `superuser` |
| Saving settings says the ticket expired or was used | Each save spends a 60 second single-use ticket, also when the values are rejected | Reload the page and save again |
| Saving settings says the value is invalid | The value failed validation (token under 32 characters, port outside 1024-65535, URL not pointing at this machine) | Fix the value; nothing was written |
| Saved settings do not seem to apply | Running processes do not re-read `.env` | Restart what the notice lists: the agent API (Connections page), this panel (Ctrl+C and start again) and Claude Code sessions for the MCP bridge |
| Starting the API from the page says it already runs "panel dışında" | It was started in a terminal, so the panel will not touch it | Stop it in that terminal, or leave it and use it as it is |
| The API started from the page stops at once | Usually `AGENT_API_TOKEN` is missing or short | Open "Günlükleri göster" on the Connections page; set the token on the Settings page |
| The MCP card says `claude komutu bulunamadı` | Claude Code's command is not on the PATH of the panel | Start the panel from a terminal where `claude` works |
| "Güncellemeleri denetle" reports problems | No network, or npm could not answer | The page lists why; try again online. Nothing was changed |
| There are no update buttons on the Dependencies page | Updates are off by default | Restart with `npm run sdk:manage -- --allow-install` |
| After a package update something broke | The update changed `package.json` and `package-lock.json` | `git checkout -- package.json package-lock.json && npm ci` (this also discards your own uncommitted changes to those two files) |
| The Ajan Grafı says an agent "alt ajan ekleyemez (tek seviye)" | The agent is called by an orchestrator, and delegation goes one level deep | Remove it from that orchestrator's subagents first, or give the subagents to the orchestrator instead |
| The Ajan Grafı warns "Bulunamayan alt ajan veya skill" | A `delegates:` or `skills:` entry names a file that does not exist (yet) | Create the agent or skill, or remove the entry on the agent's edit page. Editing in the graph keeps such entries |
| The graph cannot create an agent named `builtin-...` or `general-purpose` | Those names are reserved for Claude Code's built-in subagents | Pick another name |
| Panel save fails with a conflict message | The file changed on disk after you opened it | Click "Yeniden yükle" and redo the edit |
| Panel save says "Needs confirmation" | The edit grants a risky tool or clears an agent's tools | Tick the confirmation in the page if that is what you want |
| The panel terminal prints `[bağlantı koptu]` | The live stream to the panel dropped | It falls back to polling and still prints the result; if the status stays `running`, check `npm run sdk:serve` and the run's timeout |
| A new agent file is not offered in the Run tab or the API (`Unknown agent`) | The file could not be parsed (no frontmatter, no `description`), or its name starts with `builtin-` | `npm run sdk:agent -- validate`; fix the file. No restart is needed |
| The terminal answers `Bilinmeyen komut` | Only `help`, `agents`, `run`, `cancel`, `list`, `show`, `clear` exist; it is not a shell | Type `help` |
| The log says `shell not enabled` and gives a reason | A safety check failed: not macOS, `sandbox-exec` unusable, the sandbox did not block `sudo`, `sudo` works without a password, or `node-pty` could not load | Read the reason. The shell never starts when a check fails; fix the cause or do without the shell |
| `ls`, `git` or `npm` typed in the Çıktı pane answers "Bilinmeyen komut", or the Kabuk tab only shows an explanation | The Çıktı pane is a small command language, not a shell, and the panel was not started with `--allow-shell` (or the safety checks failed) | Restart with `npm run sdk:manage -- --allow-shell` and open the new address (it ends in `&shell=...`) |
| The Graphify page says "Graphify görünümü sunulmuyor: … değişmiş ya da yeni" | A file in `git_repo/graphify-web/ui` no longer matches `sdk/src/manage/graphify/web-pins.json` (for example after a `git pull` in a nested clone), or one was added or removed. None of the view's files is served until they match | Read what changed (`git diff git_repo/graphify-web`), then run `npm run sdk:graphify-pin` and restart the panel |
| Kabuk says it is only for the superuser | You signed in as `user` | Sign in as `superuser` (the panel must also be started with `--allow-shell`) |
| `ps` or `top` say `operation not permitted` in the Kabuk | macOS refuses setuid-root programs in the sandbox (on purpose) | Use `pgrep`, `lsof` or `htop` |
| Shell fails with `posix_spawnp failed` | `node-pty`'s helper lost its executable bit | The panel repairs it at start; if it persists run `chmod +x node_modules/node-pty/prebuilds/*/spawn-helper` |
| Panel Run tab is disabled or answers 502 | No `AGENT_API_TOKEN` in `.env`, or the agent API is not running | Add the token and run `npm run sdk:serve` |
| A command is not listed by Claude Code | Its file has no `description` frontmatter | `npm run sdk:agent -- validate --kind command` |
| `npm run sdk:test` hangs | A test left a server or timer open | Run one file at a time to find it; there is a 30 s per-test timeout |

## Emergency procedures

**Stop everything the agents are doing.** Stop the server (Ctrl+C or `pkill -f "sdk/src/server/main.ts"`). Then look for leftover agent processes: `ps aux | grep -i "[c]laude"`. Anything still running after the server exited can be ended manually.

**Cancel one run.**

```bash
TOKEN=...                                  # the value of AGENT_API_TOKEN
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/runs                       # find the id
curl -s -X DELETE -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/runs/<id>
```

**Rotate the token** (do this if it was pasted somewhere, committed, or you are unsure):

1. Stop the server.
2. Replace the value after `AGENT_API_TOKEN=` in `.env` with a new `openssl rand -hex 24`.
3. Start the server. Clients read `.env` on every start, so they pick the new value up automatically. The MCP bridge also reads it at start: restart the other Claude Code sessions (or `/mcp` reconnect) after rotating.
4. If it was ever committed, rotating is not enough: the old value stays in git history.

**Stop the panel when you are done.** It can write to agents, skills, commands and `.env`, start and stop the agent API, and with `--allow-shell` it can run commands as you. The three keys change at every start, so a leaked address stops working once you restart. If the administrator key or the `.env` file may have leaked, also generate a new `AGENT_API_TOKEN` on the Settings page (or by hand) and restart. The panel ends the agent API process it started when it exits. Ctrl+C ends every shell session and its background jobs. To check for leftovers: `pgrep -fl sandbox-exec`; end them with `pkill -f sandbox-exec`. Restarting the panel changes both keys, so a leaked address stops working. Ctrl+C stops it and invalidates its key. If a panel edit went wrong: `git diff`, then `git restore <path>`.

**The API must never be reachable from other machines.** It binds to `127.0.0.1` only and rejects non-local `Host` headers. If you ever change the bind address or put a proxy in front of it, stop and treat it as an incident: agents can read files in this repository.

## Rollback

| What went wrong | Rollback |
|---|---|
| A code change broke the API | `git log --oneline`, then `git revert <sha>` (keeps history; use on shared branches) or `git switch` to the last good branch or commit; `npm install`; restart the server |
| A bad dependency update | `git checkout <good-sha> -- package.json package-lock.json`, then `npm ci` |
| A settings change went wrong | Restore the previous file: `cp .env.bak .env` (keep mode 600), then restart the services |
| A panel edit went wrong | `git restore <path>` (not yet committed) or `git revert <sha>` |
| A generated agent, skill or command is wrong | Not yet committed: `git restore <path>` for a changed file, or delete the new file. Committed: `git revert <sha>` |
| The plugin update broke Claude Code behaviour (hooks, commands) | Check out the last good commit in this clone, update the plugin from `/plugin`, restart Claude Code. `~/.claude/plugins/installed_plugins.json` shows what is installed |
| Corrupt or lost run history | Nothing to restore, and nothing to repair: a file that does not read is skipped. To start clean, stop the API and delete `.runs/` (it only holds history). It is git-ignored, so it is not in backups of the repository either |
| A secret reached the repository | Rotate it first; removing it from the code does not remove it from history |

## What this runbook does not cover

There is no production environment, scheduled job, database, backup or on-call rotation in this repository, so there are no procedures for them. If the API is ever hosted or shared, that needs a new threat model first (the current design assumes a single local user), and this runbook must be rewritten.
