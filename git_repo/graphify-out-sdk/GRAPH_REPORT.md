# Graph Report - src  (2026-10-12)

## Corpus Check
- 137 files · ~75,199 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: .css 6, (none) 1)

## Summary
- 1240 nodes · 3322 edges · 72 communities (62 shown, 10 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 117 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `2d5a423e`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- manage/routes.ts
- run-agent.ts
- disk-registry.ts
- config-routes.ts
- studio.ts
- items.ts
- dock.js
- generator/cli.ts
- lint.ts
- LogFn
- settings-routes.ts
- teams/main.ts
- spec.ts
- AgentRegistry
- ai.ts
- manage/main.ts
- server/server.ts
- build.ts
- batch-service.ts
- ApiError
- settings/store.ts
- item-schema.ts
- repo-status.ts
- admin/routes.ts
- edit-plan.ts
- sessions.ts
- run-executor.ts
- run-service.ts
- errors.ts
- TeamStore
- new-command.ts
- docs-routes.ts
- open
- docs.ts
- teamRoutes
- teams/cli.ts
- kinds.ts
- render.ts
- generator/args.ts
- npm-info.ts
- teams/store.ts
- runner.ts
- ApiService
- items.js
- BatchService
- plan.ts
- schema.ts
- project-settings.ts
- gateway.ts
- prompts.ts
- core.js
- build
- studio.js
- pty.ts
- connections.js
- generator/frontmatter-edit.ts
- similarity.ts
- chrome.js
- settings.js
- deps.js
- types.ts
- commands.js
- graph-edit.js
- main.js
- RunEventBus
- settings-hub.js
- RunExecutor

## God Nodes (most connected - your core abstractions)
1. `ApiError` - 74 edges
2. `LogFn` - 31 edges
3. `AgentRegistry` - 21 edges
4. `createHandler()` - 20 edges
5. `RunService` - 19 edges
6. `AgentClient` - 18 edges
7. `ItemStore` - 18 edges
8. `studioRoutes()` - 18 edges
9. `createItemStore()` - 17 edges
10. `main()` - 17 edges

## Surprising Connections (you probably didn't know these)
- `StreamAgentInput` --references--> `AgentRunOptions`  [EXTRACTED]
  sdk/src/lib/run-agent.ts → sdk/src/config/defaults.ts
- `validateSkillSpec()` --indirect_call--> `isKnownTool()`  [INFERRED]
  sdk/src/generator/doc-spec.ts → sdk/src/generator/spec.ts
- `validateCommandSpec()` --indirect_call--> `isKnownTool()`  [INFERRED]
  sdk/src/generator/doc-spec.ts → sdk/src/generator/spec.ts
- `unblockedRiskyTools()` --indirect_call--> `isRiskyTool()`  [INFERRED]
  sdk/src/generator/edit-plan.ts → sdk/src/generator/spec.ts
- `ItemSummary` --references--> `KindName`  [EXTRACTED]
  sdk/src/manage/items.ts → sdk/src/generator/kinds.ts

## Import Cycles
- None detected.

## Communities (72 total, 10 thin omitted)

### Community 0 - "manage/routes.ts"
Cohesion: 0.05
Nodes (64): collect(), Collected, parseArgs(), ParsedArgs, USAGE, BatchArgs, CliIo, execute() (+56 more)

### Community 1 - "run-agent.ts"
Cohesion: 0.06
Nodes (50): runExampleAgent(), summarizeAgent(), ai(), REPO_ROOT, checkGlob(), checkGrep(), checkGrepGlob(), checkPath() (+42 more)

### Community 2 - "disk-registry.ts"
Cohesion: 0.06
Nodes (41): ProjectSettings, KindName, BUILTIN_SUBAGENTS, isBuiltinSubagent(), MAX_DELEGATES, AgentGraph, AgentRole, buildAgentGraph() (+33 more)

### Community 3 - "config-routes.ts"
Cohesion: 0.13
Nodes (36): NAME_PATTERN, newSecrets(), configRoutes(), plan(), Target, Built, CONTROL, etagOf() (+28 more)

### Community 4 - "studio.ts"
Cohesion: 0.10
Nodes (27): AiRunner, DraftKind, DraftLanguage, applyImprovement(), cloneContent(), improveContent(), Improvement, improvementProblems() (+19 more)

### Community 5 - "items.ts"
Cohesion: 0.11
Nodes (31): checkItem(), delegatesOf(), readExisting(), tryMeta(), KINDS, summarizeDoc(), readFields(), createItemStore() (+23 more)

### Community 6 - "dock.js"
Cohesion: 0.12
Nodes (23): close(), closeStream(), connectShell(), createTerminal(), explainShellOff(), finish(), fitShell(), handleEvent() (+15 more)

### Community 7 - "generator/cli.ts"
Cohesion: 0.22
Nodes (23): ParsedGeneratorArgs, dispatch(), ItemCheck, listItems(), printJson(), runGeneratorCli(), showItem(), summarize() (+15 more)

### Community 8 - "lint.ts"
Cohesion: 0.16
Nodes (26): CommandSpec, SkillSpec, baseTool(), descriptionWarnings(), DocLintInput, hasSecret(), lintAgentFile(), lintCommandFile() (+18 more)

### Community 9 - "LogFn"
Cohesion: 0.13
Nodes (18): LogContext, LogFn, LogLevel, BuildAdminOptions, Job, JobRunnerOptions, Step, ExecOptions (+10 more)

### Community 10 - "settings-routes.ts"
Cohesion: 0.13
Nodes (18): DENIED_TOOLS, SUBAGENT_MAX_TURNS, SUBAGENT_TOOLS, createGuard(), AdminDeps, GitInfo, ConfigRouteDeps, projectPaths (+10 more)

### Community 11 - "teams/main.ts"
Cohesion: 0.12
Nodes (22): readProjectSettings(), defaultLog(), streamAgent(), createDiskRegistry(), createInMemoryRunRepository(), boundedInt(), DEFAULT_LIMITS, readConfig() (+14 more)

### Community 12 - "spec.ts"
Cohesion: 0.24
Nodes (23): asObject(), booleanFlag(), freezeLists(), validateCommandSpec(), validateSkillSpec(), checkedName(), LIMITS, list() (+15 more)

### Community 13 - "AgentRegistry"
Cohesion: 0.12
Nodes (13): AgentRegistry, Run, agentRoutes(), cancelQuietly(), parseStartRunBody(), StartRunBody, RouteDeps, ApiServerOptions (+5 more)

### Community 14 - "ai.ts"
Cohesion: 0.15
Nodes (23): AGENT_PROMPT(), askForJson(), AskOptions, buildArchitectPrompt(), buildImprovePrompt(), buildRepairPrompt(), DraftCheck, DraftOptions (+15 more)

### Community 15 - "manage/main.ts"
Cohesion: 0.14
Nodes (20): runAgentWithTimeout(), ManageConfig, readManageConfig(), aiRunner(), loginShell(), main(), prepareShell(), REPO_ROOT (+12 more)

### Community 16 - "server/server.ts"
Cohesion: 0.16
Nodes (17): createRateLimiter(), RateLimiter, RateLimiterOptions, digest(), isAuthorized(), LOCAL_HOSTNAMES, tokensMatch(), matchRoute() (+9 more)

### Community 17 - "build.ts"
Cohesion: 0.17
Nodes (17): buildAdmin(), healthy(), createJobRunner(), execute(), runStep(), createDepsService(), runCheck(), exec (+9 more)

### Community 18 - "batch-service.ts"
Cohesion: 0.15
Nodes (16): RunEvent, RunRepositoryOptions, RunStatus, summarizeRun(), TERMINAL_STATUSES, runRoutes(), openSse(), bad() (+8 more)

### Community 19 - "ApiError"
Cohesion: 0.19
Nodes (17): BASE_POLICY, checkWrite(), createHandler(), createManageServer(), pathnameOf(), RateLimit, reportError(), require (+9 more)

### Community 20 - "settings/store.ts"
Cohesion: 0.16
Nodes (15): EnvLine, getValue(), parseEnv(), removeValue(), serializeEnv(), setValue(), unquote(), Service (+7 more)

### Community 21 - "item-schema.ts"
Cohesion: 0.14
Nodes (17): EditPlan, FieldValue, COLORS, EFFORTS, MODELS, ALLOWED_TOOLS, bad(), checkField() (+9 more)

### Community 22 - "repo-status.ts"
Cohesion: 0.16
Nodes (9): Alert, OverviewInput, ApiServiceOptions, ApiServiceStatus, ProcessManager, ProcessStatus, PluginStatus, RepoStatus (+1 more)

### Community 23 - "admin/routes.ts"
Cohesion: 0.16
Nodes (10): computeAlerts(), createAdminRoutes(), depsRoutes(), ok(), overviewRoutes(), serviceRoutes(), settingsRoutes(), JobRunner (+2 more)

### Community 24 - "edit-plan.ts"
Cohesion: 0.16
Nodes (17): AGENT_ONLY, agentFields(), csv(), Fields, has(), listOf(), NOT_EDITABLE, toolFlag() (+9 more)

### Community 25 - "sessions.ts"
Cohesion: 0.14
Nodes (9): Command, descendants(), endProcessTree(), PtyOptions, ServerMessage, SessionHandle, SessionManager, SessionManagerOptions (+1 more)

### Community 26 - "run-executor.ts"
Cohesion: 0.17
Nodes (11): RunRepository, consume(), createRunExecutor(), createTransition(), getRun(), MAX_EVENT_TEXT_CHARS, MAX_MESSAGES_PER_RUN, MAX_RESULT_CHARS (+3 more)

### Community 27 - "run-service.ts"
Cohesion: 0.24
Nodes (12): AgentRunOptions, DEFAULT_OPTIONS, isTerminal(), createRunEventBus(), RunListener, AgentStreamInput, cancelRun(), createRunService() (+4 more)

### Community 28 - "errors.ts"
Cohesion: 0.18
Nodes (10): Asset, scanAssets(), staticRoutes(), TYPES, Route, RouteContext, RouteMatch, RouteResult (+2 more)

### Community 29 - "TeamStore"
Cohesion: 0.17
Nodes (7): TeamCliDeps, TeamRunner, createTeamStore(), jsonNames(), TeamStore, Team, TeamRun

### Community 30 - "new-command.ts"
Cohesion: 0.28
Nodes (15): planEdit(), readItemText(), delegateProblems(), buildInput(), createItem(), draftCheck(), flagInput(), forkItem() (+7 more)

### Community 31 - "docs-routes.ts"
Cohesion: 0.19
Nodes (8): Guard, DOC_GROUPS, DocGroup, DocStore, decode(), docRoutes(), groupOf(), StudioDeps

### Community 32 - "open"
Cohesion: 0.18
Nodes (7): createSessionManager(), open(), close(), finish(), relieve(), PtyProcess, Sink

### Community 33 - "docs.ts"
Cohesion: 0.21
Nodes (11): createGitInfo(), GitState, run, createDocStore(), detail(), locate(), problemsWith(), DocDetail (+3 more)

### Community 34 - "teamRoutes"
Cohesion: 0.21
Nodes (6): bodyOf(), ok(), teamRoutes(), createTeamsService(), requireWritable(), TeamsService

### Community 35 - "teams/cli.ts"
Cohesion: 0.29
Nodes (12): create(), dispatch(), flag(), formatRun(), need(), parse(), Parsed, runTeamCli() (+4 more)

### Community 36 - "kinds.ts"
Cohesion: 0.26
Nodes (8): assertDirectory(), assertSafeName(), existingKind(), FileTarget, writeAgentFile(), writeFileSafely(), WriteOptions, writeSkillFile()

### Community 37 - "render.ts"
Cohesion: 0.36
Nodes (13): bullets(), frontmatter(), indent(), joinDocument(), numbered(), quote(), renderAgent(), renderCommand() (+5 more)

### Community 38 - "generator/args.ts"
Cohesion: 0.17
Nodes (12): BOOLEAN_FLAGS, COMMANDS, GeneratorCommand, GeneratorOptions, Kind, KIND_NAMES, LIST_FLAGS, Mutable (+4 more)

### Community 39 - "npm-info.ts"
Cohesion: 0.17
Nodes (7): AuditSummary, CheckResult, DepInfo, DepsService, parseAudit(), readJson(), PURPOSES

### Community 40 - "teams/store.ts"
Cohesion: 0.19
Nodes (10): MAX_TASKS, ensurePrivateDir(), entryKind(), MAX_MEMBERS, readJson(), TaskStateSchema, TeamRunSchema, TeamSchema (+2 more)

### Community 41 - "runner.ts"
Cohesion: 0.31
Nodes (10): createTeamRunner(), positive(), sleep(), TeamError, validateGoal(), applyPatch(), BLOCKING, isFinished() (+2 more)

### Community 42 - "ApiService"
Cohesion: 0.24
Nodes (6): ApiService, createApiService(), start(), status(), stop(), waitUntilReady()

### Community 43 - "items.js"
Cohesion: 0.32
Nodes (11): collect(), control(), detailPage(), diffTab(), editTab(), grantedRisks(), lintBanners(), listChoices() (+3 more)

### Community 44 - "BatchService"
Cohesion: 0.26
Nodes (4): batchRoutes(), BatchService, createBatchService(), cancelRuns()

### Community 45 - "plan.ts"
Cohesion: 0.24
Nodes (10): extractJson(), findCycle(), MAX_INSTRUCTIONS, MAX_SUMMARY, outermostBraces(), parsePlan(), planErrors(), PlanResult (+2 more)

### Community 46 - "schema.ts"
Cohesion: 0.25
Nodes (5): isLoopbackUrl(), apiUrl(), localUrl(), SettingDef, SETTINGS

### Community 47 - "project-settings.ts"
Cohesion: 0.27
Nodes (10): check(), DEFAULT_PROJECT_SETTINGS, inspectProjectSettings(), isObject(), merge(), parseProjectSettings(), PROJECT_SETTING_LIMITS, ProjectSettingsChange (+2 more)

### Community 48 - "gateway.ts"
Cohesion: 0.29
Nodes (6): attachShellGateway(), bridge(), check(), refuse(), TERMINAL_WS_PATH, isLocalHost()

### Community 49 - "prompts.ts"
Cohesion: 0.49
Nodes (9): clip(), fence(), MAX_GOAL_CHARS, planningPrompt(), repairPrompt(), reportPrompt(), share(), taskPrompt() (+1 more)

### Community 51 - "build"
Cohesion: 0.31
Nodes (5): arrowMarker(), build(), listOf(), renderDetail(), edgePath()

### Community 52 - "studio.js"
Cohesion: 0.39
Nodes (7): cloneCard(), collectSpec(), createPage(), draftCard(), fillForm(), inputFor(), showPreview()

### Community 53 - "pty.ts"
Cohesion: 0.32
Nodes (4): ensureHelperExecutable(), loadNodePty(), require, SpawnPty

### Community 54 - "connections.js"
Cohesion: 0.39
Nodes (5): apiCard(), confirmed(), logLine(), mcpBody(), processFacts()

### Community 55 - "generator/frontmatter-edit.ts"
Cohesion: 0.48
Nodes (5): applyEdit(), keyIndex(), serialize(), setLine(), withEol()

### Community 56 - "similarity.ts"
Cohesion: 0.38
Nodes (6): Overlap, OVERLAP_THRESHOLD, similarity(), stem(), STOP_WORDS, words()

### Community 59 - "settings.js"
Cohesion: 0.48
Nodes (5): describe(), draw(), restartBanner(), row(), save()

### Community 61 - "types.ts"
Cohesion: 0.40
Nodes (5): Plan, PlanTask, TaskState, TaskStatus, TeamRunStatus

### Community 62 - "commands.js"
Cohesion: 0.60
Nodes (3): parse(), parseRun(), parseShow()

### Community 63 - "graph-edit.js"
Cohesion: 0.70
Nodes (4): addForm(), changeList(), controls(), picker()

### Community 64 - "main.js"
Cohesion: 0.70
Nodes (4): gate(), readKeys(), remember(), start()

### Community 66 - "settings-hub.js"
Cohesion: 0.83
Nodes (3): confirmedSave(), settingsForm(), settingsPage()

## Knowledge Gaps
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ApiError` connect `ApiError` to `manage/routes.ts`, `config-routes.ts`, `studio.ts`, `items.ts`, `LogFn`, `settings-routes.ts`, `AgentRegistry`, `server/server.ts`, `build.ts`, `batch-service.ts`, `settings/store.ts`, `item-schema.ts`, `repo-status.ts`, `admin/routes.ts`, `run-service.ts`, `errors.ts`, `docs-routes.ts`, `docs.ts`, `teamRoutes`, `runner.ts`, `ApiService`, `BatchService`?**
  _High betweenness centrality (0.073) - this node is a cross-community bridge._
- **Should `manage/routes.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.050724637681159424 - nodes in this community are weakly interconnected._
- **Why does `LogFn` connect `LogFn` to `run-agent.ts`, `runner.ts`, `settings-routes.ts`, `AgentRegistry`, `server/server.ts`, `build.ts`, `ApiError`, `settings/store.ts`, `admin/routes.ts`, `sessions.ts`, `run-executor.ts`, `run-service.ts`, `errors.ts`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Should `run-agent.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.060451977401129946 - nodes in this community are weakly interconnected._
- **Why does `SessionManager` connect `sessions.ts` to `gateway.ts`, `settings-routes.ts`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `disk-registry.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06429070580013976 - nodes in this community are weakly interconnected._
- **Should `config-routes.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.13205128205128205 - nodes in this community are weakly interconnected._