# Graph Report - sdk  (2026-10-13)

## Corpus Check
- 320 files · ~212,629 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 10 file(s) not represented in the graph (top: .css 9, (none) 1)

## Summary
- 2436 nodes · 7241 edges · 123 communities (108 shown, 15 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 220 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `425e0bfa`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- createMcpServer
- run-agent.ts
- connectors/service.ts
- console-fixture.ts
- batch-service.ts
- ref_node_path
- lint.ts
- run-service.ts
- mcp/server.ts
- logger.ts
- new-command.ts
- model.ts
- settings/store.ts
- ai.ts
- docs.ts
- config-routes.ts
- spec.ts
- items.ts
- Run
- createRegistry
- manage/main.ts
- errors.ts
- ref_node_os
- client/cli.ts
- workspace.ts
- auth/sessions.ts
- start-script.test.ts
- disk-registry.ts
- model-catalog.ts
- graph.ts
- manage-admin.test.ts
- ref_node_assert
- client.ts
- build.ts
- tools.ts
- manage-teams.test.ts
- run-repo.ts
- openPage
- manage/server.ts
- manage-graph-dom.test.ts
- guard.ts
- server/main.ts
- cli.test.ts
- path-guard.ts
- kinds.ts
- teams/store.ts
- settings-routes.ts
- runner.ts
- server/server.ts
- manage-ui-shell-dom.test.ts
- AgentRegistry
- edit-plan.ts
- item-schema.ts
- manage-shell.test.ts
- manage/routes.ts
- admin/routes.ts
- assets.ts
- dock.js
- page.ts
- extension-routes.ts
- load-md.ts
- router.ts
- log-core.test.ts
- teams/cli.ts
- TeamStore
- execution.ts
- plan.ts
- manage-terminal-commands.test.ts
- board.ts
- api-service.ts
- build
- batches.ts
- gateway.ts
- folders.ts
- Agent SDK
- Management console
- items.js
- ApiError
- draw
- mcp-tool-catalog.test.ts
- teams/main.ts
- manage-graphify-dom.test.ts
- server.test.ts
- streamAgent
- createCommandTracker
- prompts.ts
- deps.js
- manage-login.test.ts
- generator/frontmatter-edit.ts
- core.js
- studio.js
- manage-account-menu-dom.test.ts
- manage-server.test.ts
- npm reference
- similarity.ts
- openShell
- manage-extensions.test.ts
- teams-runner.test.ts
- chrome.js
- CommandTracker
- dock-log.js
- drawList
- connections.js
- lineDiff
- messages.ts
- commands.js
- graph-edit.js
- card
- runs.ts
- card
- settings-hub.js
- dock-server.js
- main.js

## God Nodes (most connected - your core abstractions)
1. `ApiError` - 119 edges
2. `LogFn` - 48 edges
3. `createRunService()` - 44 edges
4. `startConsole()` - 43 edges
5. `createRegistry()` - 41 edges
6. `createInMemoryRunRepository()` - 39 edges
7. `validateSpec()` - 33 edges
8. `createBatchService()` - 33 edges
9. `Run` - 32 edges
10. `createItemStore()` - 30 edges

## Surprising Connections (you probably didn't know these)
- `Testing` --references--> `streamAgent()`  [INFERRED]
  README.md → src/lib/run-agent.ts
- `Generator for agents, skills and slash commands` --references--> `maxTurns()`  [INFERRED]
  README.md → src/generator/spec.ts
- `Layout` --references--> `createLogger()`  [INFERRED]
  README.md → src/lib/logger.ts
- `The runner and its sandbox` --references--> `buildOptions()`  [INFERRED]
  README.md → src/lib/run-agent.ts
- `Commands` --references--> `show()`  [INFERRED]
  README.md → src/manage/ui/js/dock.js

## Import Cycles
- None detected.

## Communities (123 total, 15 thin omitted)

### Community 0 - "createMcpServer"
Cohesion: 0.11
Nodes (12): graphifyHome, log, repoRoot, canListModels(), canRunBatches(), canUseConnectors(), createMcpServer(), agentClient (+4 more)

### Community 1 - "run-agent.ts"
Cohesion: 0.12
Nodes (18): BOARD_SERVER_NAME, BOARD_TOOL_NAMES, boardServer(), reply(), FILE_SERVER_NAME, FILE_TOOL_NAMES, attempt(), filePath (+10 more)

### Community 2 - "connectors/service.ts"
Cohesion: 0.06
Nodes (53): ConnectorDefinition, definitionSchema, fillTemplate(), FORBIDDEN_HEADERS, FORBIDDEN_SEGMENTS, JSON_PATH, jsonLeaf, ParsedDefinition (+45 more)

### Community 3 - "console-fixture.ts"
Cohesion: 0.07
Nodes (30): createModelSync(), McpStatus, ADMIN, batch(), check, EVENTS, fakeGit, Fixture (+22 more)

### Community 4 - "batch-service.ts"
Cohesion: 0.06
Nodes (33): RunEvent, RunStatus, followBatch(), FollowedBatch, BatchSummary, cut(), MergeInput, mergeTask() (+25 more)

### Community 5 - "ref_node_path"
Cohesion: 0.08
Nodes (18): assertDirectory(), assertSafeName(), existingKind(), FileTarget, writeAgentFile(), writeFileSafely(), writeSkillFile(), signalGroup() (+10 more)

### Community 6 - "lint.ts"
Cohesion: 0.10
Nodes (45): CommandSpec, SkillSpec, baseTool(), descriptionWarnings(), DocLintInput, hasSecret(), lintAgentFile(), lintCommandFile() (+37 more)

### Community 7 - "run-service.ts"
Cohesion: 0.09
Nodes (29): AgentRunOptions, AgentSpec, CURATED_SPECS, READ_ONLY_TOOLS, UnavailableAgent, isTerminal(), Collaboration, RunEventBus (+21 more)

### Community 8 - "mcp/server.ts"
Cohesion: 0.12
Nodes (37): ConnectorClient, GraphReader, CONNECTOR_CALL_DESCRIPTION, CONNECTOR_LIST_DESCRIPTION, connectorCall(), connectorCallShape, connectorList(), failure() (+29 more)

### Community 9 - "logger.ts"
Cohesion: 0.12
Nodes (26): LogSource, PATTERNS, redactAny(), redactContext(), redactText(), defaultLog(), entryOf(), FIXED_FIELDS (+18 more)

### Community 10 - "new-command.ts"
Cohesion: 0.15
Nodes (38): ParsedGeneratorArgs, checkItem(), delegatesOf(), dispatch(), ItemCheck, listItems(), printJson(), showItem() (+30 more)

### Community 11 - "model.ts"
Cohesion: 0.09
Nodes (27): BrowseResult, readGraph(), Confidence, CONFIDENCES, Connection, explainNode(), GraphEdge, GraphNode (+19 more)

### Community 12 - "settings/store.ts"
Cohesion: 0.09
Nodes (27): isLoopbackUrl(), connectorSettings(), apiUrl(), EnvLine, getValue(), parseEnv(), removeValue(), serializeEnv() (+19 more)

### Community 13 - "ai.ts"
Cohesion: 0.10
Nodes (37): AGENT_PROMPT(), AiRunner, askForJson(), AskOptions, buildArchitectPrompt(), buildImprovePrompt(), buildRepairPrompt(), DraftCheck (+29 more)

### Community 14 - "docs.ts"
Cohesion: 0.09
Nodes (26): newSecrets(), secretsIn(), Guard, AdminDeps, GitInfo, StoreOptions, ConfigRouteDeps, createDocStore() (+18 more)

### Community 15 - "config-routes.ts"
Cohesion: 0.13
Nodes (35): NAME_PATTERN, configRoutes(), plan(), Target, Built, CONTROL, etagOf(), isObject() (+27 more)

### Community 16 - "spec.ts"
Cohesion: 0.14
Nodes (31): asObject(), booleanFlag(), freezeLists(), validateCommandSpec(), validateSkillSpec(), checkedName(), LIMITS, list() (+23 more)

### Community 17 - "items.ts"
Cohesion: 0.10
Nodes (29): KindName, isRiskyTool(), Context, GitState, readFields(), createItemStore(), checkedWrite(), detail() (+21 more)

### Community 18 - "Run"
Cohesion: 0.08
Nodes (18): AgentClient, ClientEvent, DEFAULT_OPTIONS, ceilingUsd(), Run, RunSummary, costCeilingFor(), createRemoteRuns() (+10 more)

### Community 19 - "createRegistry"
Cohesion: 0.09
Nodes (23): createRegistry(), createBatchService(), summaryOf(), view(), closers, serve(), spec(), stream() (+15 more)

### Community 20 - "manage/main.ts"
Cohesion: 0.10
Nodes (23): runAgentWithTimeout(), loadAccounts(), ManageConfig, readManageConfig(), aiRunner(), GRAPHIFY_DEFAULT_FOLDERS, GRAPHIFY_HOME, log (+15 more)

### Community 21 - "errors.ts"
Cohesion: 0.12
Nodes (26): BrowseEntry, browseFolder(), hiddenOrForbidden(), resolveChild(), slashed(), visibleFolders(), createGraphCache(), GraphCache (+18 more)

### Community 22 - "ref_node_os"
Cohesion: 0.09
Nodes (26): BOOLEAN_FLAGS, COMMANDS, GeneratorCommand, Kind, KIND_NAMES, LIST_FLAGS, Mutable, parseGeneratorArgs() (+18 more)

### Community 23 - "client/cli.ts"
Cohesion: 0.13
Nodes (22): collect(), Collected, parseArgs(), ParsedArgs, USAGE, BatchArgs, CliIo, execute() (+14 more)

### Community 24 - "workspace.ts"
Cohesion: 0.09
Nodes (24): resolveReal(), Claim, ClaimResult, createLocks(), DEFAULT_CLAIM_MS, FileLocks, LocksOptions, MAX_CLAIMS_PER_OWNER (+16 more)

### Community 25 - "auth/sessions.ts"
Cohesion: 0.13
Nodes (21): Account, authenticate(), LoadedAccounts, Role, loginRoutes(), clearedCookie(), cookieValue(), digest() (+13 more)

### Community 26 - "start-script.test.ts"
Cohesion: 0.08
Nodes (18): open(), close(), finish(), relieve(), descendants(), endProcessTree(), PtyProcess, signal() (+10 more)

### Community 27 - "disk-registry.ts"
Cohesion: 0.11
Nodes (21): ProjectSettings, BUILTIN_SUBAGENTS, isBuiltinSubagent(), MAX_DELEGATES, BUILTIN_AGENTS, UNAVAILABLE_BUILTINS, createDiskRegistry(), directorySignature() (+13 more)

### Community 28 - "model-catalog.ts"
Cohesion: 0.13
Nodes (25): ALIASES, createModelCatalog(), isAlias(), isRecord(), ModelCatalogOptions, ModelEntry, stripControl(), toCustom() (+17 more)

### Community 29 - "graph.ts"
Cohesion: 0.10
Nodes (24): AgentGraph, AgentRole, buildAgentGraph(), BUILTINS, commandReferences(), escapeRegExp(), GraphAgent, GraphBuiltin (+16 more)

### Community 30 - "manage-admin.test.ts"
Cohesion: 0.07
Nodes (17): Job, DepsService, ApiService, admin, ADMIN_ROUTES, api, auth, check (+9 more)

### Community 31 - "ref_node_assert"
Cohesion: 0.13
Nodes (14): checkToolAccess(), createPathGuard(), buildOptions(), clampSubagent(), selectSubagents(), TOKEN, Handler, draft (+6 more)

### Community 32 - "client.ts"
Cohesion: 0.12
Nodes (21): AgentInfo, BatchItemInput, ClientError, ClientOptions, ConnectorAnswer, createClient(), createTransport(), failure() (+13 more)

### Community 33 - "build.ts"
Cohesion: 0.09
Nodes (29): buildAdmin(), BuildAdminOptions, healthy(), createJobRunner(), execute(), runStep(), AuditSummary, CheckResult (+21 more)

### Community 34 - "tools.ts"
Cohesion: 0.11
Nodes (20): BatchClient, ModelClient, agentName, batchInputProblem(), boardBlock(), changesBlock(), failure(), LIST_MODELS_DESCRIPTION (+12 more)

### Community 35 - "manage-teams.test.ts"
Cohesion: 0.13
Nodes (13): createManageServer(), securityHeaders(), bodyOf(), ok(), teamRoutes(), createTeamsService(), requireWritable(), start() (+5 more)

### Community 36 - "run-repo.ts"
Cohesion: 0.11
Nodes (14): runRepositoryFromEnv(), createInMemoryRunRepository(), RunRepository, RunRepositoryOptions, TERMINAL_STATUSES, createRunEventBus(), RunListener, base (+6 more)

### Community 37 - "openPage"
Cohesion: 0.15
Nodes (13): keys(), openPage(), ready(), page(), open(), Panel, open(), page() (+5 more)

### Community 38 - "manage/server.ts"
Cohesion: 0.14
Nodes (23): createGuard(), createSessionStore(), markRole(), WebStatus, projectRoutes(), BASE_POLICY, buildRoutes(), capabilitiesOf() (+15 more)

### Community 39 - "manage-graph-dom.test.ts"
Cohesion: 0.14
Nodes (16): TEST_ACCOUNTS, query(), type(), until(), open(), confirmDialog(), choose(), graphPage() (+8 more)

### Community 40 - "guard.ts"
Cohesion: 0.17
Nodes (18): LOG_SOURCES, LEVEL_ORDER, LogLevel, isLogLevel(), isLogSource(), listFiles(), LogQuery, LogRecord (+10 more)

### Community 41 - "server/main.ts"
Cohesion: 0.14
Nodes (20): loggerOptionsFromEnv(), parseLevel(), boundedInt(), DEFAULT_LIMITS, readAllowWrite(), readConfig(), readConnectorCeiling(), readLimits() (+12 more)

### Community 42 - "cli.test.ts"
Cohesion: 0.17
Nodes (16): QueryFn, capture, harness(), capture, base, executionErrorRun, init, maxTurnsRun (+8 more)

### Community 43 - "path-guard.ts"
Cohesion: 0.16
Nodes (22): checkGlob(), checkGrep(), checkGrepGlob(), checkPath(), checkRead(), checkSensitive(), checkWriteTarget(), fold() (+14 more)

### Community 44 - "kinds.ts"
Cohesion: 0.13
Nodes (9): prepareCreate(), readExisting(), Result, Kind, KINDS, summarizeDoc(), LintOptions, LintReport (+1 more)

### Community 45 - "teams/store.ts"
Cohesion: 0.13
Nodes (16): createTeamStore(), ensurePrivateDir(), entryKind(), jsonNames(), MAX_MEMBERS, readJson(), TaskStateSchema, TeamRunSchema (+8 more)

### Community 46 - "settings-routes.ts"
Cohesion: 0.17
Nodes (18): check(), DEFAULT_PROJECT_SETTINGS, inspectProjectSettings(), isObject(), merge(), parseProjectSettings(), PROJECT_SETTING_LIMITS, ProjectSettingsChange (+10 more)

### Community 47 - "runner.ts"
Cohesion: 0.17
Nodes (12): AgentRunner, AgentRunnerDeps, createAgentRunner(), sleep(), ExecutionDeps, parsePlan(), planErrors(), createTeamRunner() (+4 more)

### Community 48 - "server/server.ts"
Cohesion: 0.11
Nodes (20): requestLogLevel(), readJsonBody(), matchRoute(), createApiServer(), createHandler(), Handler, parsePathname(), RateLimitOptions (+12 more)

### Community 49 - "manage-ui-shell-dom.test.ts"
Cohesion: 0.12
Nodes (6): byId(), FakeSocket, FakeTerminal, openShellPane(), submit(), textAfter()

### Community 50 - "AgentRegistry"
Cohesion: 0.13
Nodes (11): ModelCatalog, Requester, ModelSuggestion, ModelSyncOptions, ConnectorServiceOptions, FULL_MODEL_ID, ManageDeps, AgentRegistry (+3 more)

### Community 51 - "edit-plan.ts"
Cohesion: 0.19
Nodes (17): GeneratorOptions, AGENT_ONLY, agentFields(), csv(), Fields, has(), listOf(), NOT_EDITABLE (+9 more)

### Community 52 - "item-schema.ts"
Cohesion: 0.15
Nodes (16): EditPlan, FieldValue, COLORS, EFFORTS, ALLOWED_TOOLS, bad(), checkField(), checkText() (+8 more)

### Community 53 - "manage-shell.test.ts"
Cohesion: 0.06
Nodes (36): ensureHelperExecutable(), loadNodePty(), require, BLOCKED_SERVICES, buildProfile(), Command, HOME_STARTUP_FILES, LAUNCH_FOLDERS (+28 more)

### Community 54 - "manage/routes.ts"
Cohesion: 0.25
Nodes (13): KNOWN_TOOLS, RISKY_TOOLS, requireClient(), viaClient(), batchClient(), batchRoutes(), canBatch(), createManageRoutes() (+5 more)

### Community 55 - "admin/routes.ts"
Cohesion: 0.17
Nodes (10): computeAlerts(), createAdminRoutes(), depsRoutes(), ok(), overviewRoutes(), serviceRoutes(), settingsRoutes(), JobRunner (+2 more)

### Community 56 - "assets.ts"
Cohesion: 0.16
Nodes (14): computePins(), graphifyWebAssets(), loadPins(), Pins, Servable, sha256(), STANDALONE_ONLY, changes (+6 more)

### Community 57 - "dock.js"
Cohesion: 0.20
Nodes (14): close(), closeStream(), finish(), handleEvent(), loadScript(), loadXterm(), parseBlock(), poll() (+6 more)

### Community 58 - "page.ts"
Cohesion: 0.14
Nodes (8): click(), closePages(), opened, PageOptions, entries, Entry, field(), prompts

### Community 59 - "extension-routes.ts"
Cohesion: 0.15
Nodes (8): ConnectorSummary, ModelSync, ConnectorService, bodyOf(), ExtensionDeps, extensionRoutes(), ok(), running()

### Community 60 - "load-md.ts"
Cohesion: 0.21
Nodes (13): summarizeAgent(), EFFORT_LEVELS, isEffort(), loadAgentDefinition(), loadAgentDefinitions(), parseAgentMarkdown(), ParsedAgent, parseFrontmatter() (+5 more)

### Community 61 - "router.ts"
Cohesion: 0.22
Nodes (11): Route, RouteContext, RouteMatch, RouteResult, agentRoutes(), cancelQuietly(), parseStartRunBody(), StartRunBody (+3 more)

### Community 62 - "log-core.test.ts"
Cohesion: 0.23
Nodes (11): createFileSink(), dayOf(), DEFAULTS, FileSink, FileSinkOptions, logFileName(), NAME(), pad() (+3 more)

### Community 63 - "teams/cli.ts"
Cohesion: 0.29
Nodes (12): create(), dispatch(), flag(), formatRun(), need(), parse(), Parsed, runTeamCli() (+4 more)

### Community 64 - "TeamStore"
Cohesion: 0.19
Nodes (6): TeamCliDeps, TeamRunner, TeamRunnerDeps, TeamStore, Team, TeamRun

### Community 65 - "execution.ts"
Cohesion: 0.29
Nodes (11): executeClaimed(), applyPatch(), BLOCKING, isFinished(), readyTasks(), skipBlocked(), Plan, PlanTask (+3 more)

### Community 66 - "plan.ts"
Cohesion: 0.16
Nodes (10): extractJson(), findCycle(), MAX_INSTRUCTIONS, MAX_SUMMARY, MAX_TASKS, outermostBraces(), PlanResult, PlanSchema (+2 more)

### Community 67 - "manage-terminal-commands.test.ts"
Cohesion: 0.16
Nodes (7): Commands, inVm, Parsed, source, SCRIPTS, STYLES, UI

### Community 68 - "board.ts"
Cohesion: 0.22
Nodes (9): StreamAgentInput, BOARD_PROMPT, boardAccess, BoardOptions, createBoard(), MAX_BOARD_MESSAGES, MAX_BOARD_TEXT, MAX_POSTS_PER_RUN (+1 more)

### Community 69 - "api-service.ts"
Cohesion: 0.25
Nodes (12): Alert, OverviewInput, ApiServiceStatus, createApiService(), start(), status(), stop(), waitUntilReady() (+4 more)

### Community 70 - "build"
Cohesion: 0.24
Nodes (11): arrowMarker(), build(), renderDetail(), edgePath(), legendOf(), listOf(), nodeCard(), nodeElement() (+3 more)

### Community 71 - "batches.ts"
Cohesion: 0.23
Nodes (8): batchRoutes(), parseStartBody(), StartBatchBody, ApiServerOptions, BatchOptions, BatchService, cancelRuns(), mergeWhenDone()

### Community 72 - "gateway.ts"
Cohesion: 0.22
Nodes (8): attachShellGateway(), bridge(), check(), refuse(), ShellOptions, TERMINAL_WS_PATH, SessionManager, isLocalHost()

### Community 73 - "folders.ts"
Cohesion: 0.21
Nodes (7): createFolderStore(), FolderStore, FolderStoreOptions, readSaved(), relativeFolder(), tryRelative(), unique()

### Community 74 - "Agent SDK"
Cohesion: 0.18
Nodes (11): Agent SDK, Authentication and cost, Command-line client, Commands, Generator for agents, skills and slash commands, Quick start, Scripts, Teams (+3 more)

### Community 75 - "Management console"
Cohesion: 0.18
Nodes (11): How edits are applied, Management console, Pages, Security model, Settings, processes and packages (administrator actions), Sign-in and personal settings, The terminal drawer, node() (+3 more)

### Community 76 - "items.js"
Cohesion: 0.32
Nodes (11): collect(), control(), detailPage(), diffTab(), editTab(), grantedRisks(), lintBanners(), listChoices() (+3 more)

### Community 77 - "ApiError"
Cohesion: 0.27
Nodes (10): omit(), panelSpec(), aiRequest(), hasFrontmatter(), kindOf(), object(), studioRoutes(), exclusively() (+2 more)

### Community 78 - "draw"
Cohesion: 0.25
Nodes (5): describe(), draw(), restartBanner(), row(), save()

### Community 79 - "mcp-tool-catalog.test.ts"
Cohesion: 0.24
Nodes (7): MCP_TOOLS, McpToolInfo, agents, count(), files(), ROOT, client

### Community 80 - "teams/main.ts"
Cohesion: 0.18
Nodes (9): interrupt, limits, log, registry, REPO_ROOT, runner, runs, settings (+1 more)

### Community 81 - "manage-graphify-dom.test.ts"
Cohesion: 0.18
Nodes (5): Mount, mounted, picker(), save(), standIn()

### Community 82 - "server.test.ts"
Cohesion: 0.24
Nodes (8): auth, call(), json, seenOverrides, Started, startRun(), startServer(), stream()

### Community 83 - "streamAgent"
Cohesion: 0.29
Nodes (7): Layout, The runner and its sandbox, runExampleAgent(), ai(), runAgent(), streamAgent(), validateRunInput()

### Community 84 - "createCommandTracker"
Cohesion: 0.27
Nodes (5): createCommandTracker(), readStream(), stop(), watch(), build()

### Community 85 - "prompts.ts"
Cohesion: 0.49
Nodes (9): clip(), fence(), MAX_GOAL_CHARS, planningPrompt(), repairPrompt(), reportPrompt(), share(), taskPrompt() (+1 more)

### Community 86 - "deps.js"
Cohesion: 0.25
Nodes (6): Local agent API, Parallel runs, batches and orchestrators, Security model, summary(), table(), versionCells()

### Community 87 - "manage-login.test.ts"
Cohesion: 0.31
Nodes (7): Real shell (opt-in, macOS), text(), call(), cookieOf(), json, login(), origin()

### Community 88 - "generator/frontmatter-edit.ts"
Cohesion: 0.36
Nodes (5): applyEdit(), keyIndex(), serialize(), setLine(), withEol()

### Community 90 - "studio.js"
Cohesion: 0.39
Nodes (7): cloneCard(), collectSpec(), createPage(), draftCard(), fillForm(), inputFor(), showPreview()

### Community 91 - "manage-account-menu-dom.test.ts"
Cohesion: 0.28
Nodes (6): buttons(), choice(), footButton(), hidden(), Prefs, trigger()

### Community 92 - "manage-server.test.ts"
Cohesion: 0.22
Nodes (6): auth, BATCH, fakeClient, json, listen(), RUN

### Community 93 - "npm reference"
Cohesion: 0.25
Nodes (8): Adding or removing packages, Dependencies, Environment files, Install, npm problems, npm reference, Updating and checking dependencies, Versions and project settings

### Community 94 - "similarity.ts"
Cohesion: 0.36
Nodes (7): descriptionOverlap(), Overlap, OVERLAP_THRESHOLD, similarity(), stem(), STOP_WORDS, words()

### Community 95 - "openShell"
Cohesion: 0.36
Nodes (8): connectShell(), createTerminal(), explainShellOff(), fitShell(), onShellMessage(), openShell(), shellSend(), showPane()

### Community 96 - "manage-extensions.test.ts"
Cohesion: 0.25
Nodes (4): admin, auth, SECOND, plain()

### Community 97 - "teams-runner.test.ts"
Cohesion: 0.36
Nodes (7): goodHandler(), Handler, planText(), setup(), spec(), task(), team

### Community 101 - "dock-log.js"
Cohesion: 0.67
Nodes (5): add(), clear(), drawChips(), redraw(), showRemote()

### Community 102 - "drawList"
Cohesion: 0.73
Nodes (5): drawChosen(), drawCrumbs(), drawList(), go(), row()

### Community 103 - "connections.js"
Cohesion: 0.47
Nodes (3): apiCard(), logLine(), processFacts()

### Community 104 - "lineDiff"
Cohesion: 0.60
Nodes (4): lineDiff(), Op, operations(), splitLines()

### Community 105 - "messages.ts"
Cohesion: 0.60
Nodes (3): AgentMessage, summarizeMessage(), toolMessage()

### Community 106 - "commands.js"
Cohesion: 0.60
Nodes (3): parse(), parseRun(), parseShow()

### Community 107 - "graph-edit.js"
Cohesion: 0.70
Nodes (4): addForm(), changeList(), controls(), picker()

### Community 108 - "card"
Cohesion: 0.70
Nodes (4): addForm(), card(), keyChip(), row()

### Community 109 - "runs.ts"
Cohesion: 0.70
Nodes (3): summarizeRun(), runRoutes(), openSse()

### Community 110 - "card"
Cohesion: 0.83
Nodes (3): addForm(), card(), syncBlock()

### Community 112 - "settings-hub.js"
Cohesion: 0.83
Nodes (3): confirmedSave(), settingsForm(), settingsPage()

## Knowledge Gaps
- **15 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ApiError` connect `ApiError` to `connectors/service.ts`, `batch-service.ts`, `ref_node_path`, `run-service.ts`, `mcp/server.ts`, `logger.ts`, `model.ts`, `settings/store.ts`, `ai.ts`, `docs.ts`, `config-routes.ts`, `items.ts`, `Run`, `createRegistry`, `errors.ts`, `auth/sessions.ts`, `model-catalog.ts`, `build.ts`, `manage-teams.test.ts`, `manage/server.ts`, `guard.ts`, `settings-routes.ts`, `runner.ts`, `server/server.ts`, `AgentRegistry`, `item-schema.ts`, `manage/routes.ts`, `admin/routes.ts`, `extension-routes.ts`, `router.ts`, `execution.ts`, `api-service.ts`, `batches.ts`, `folders.ts`?**
  _High betweenness centrality (0.066) - this node is a cross-community bridge._
- **Should `createMcpServer` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
- **Why does `Agent SDK` connect `Agent SDK` to `Management console`, `streamAgent`, `npm reference`, `deps.js`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Should `run-agent.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.12433862433862433 - nodes in this community are weakly interconnected._
- **Why does `npm reference` connect `npm reference` to `Agent SDK`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **Should `connectors/service.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.055288461538461536 - nodes in this community are weakly interconnected._
- **Should `console-fixture.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06623376623376623 - nodes in this community are weakly interconnected._