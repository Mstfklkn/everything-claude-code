import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { AgentClient, BatchClient, ConnectorClient } from '../../src/client/client.ts'
import { createModelCatalog } from '../../src/config/model-catalog.ts'
import { createModelSync } from '../../src/connectors/models-sync.ts'
import { createConnectorService } from '../../src/connectors/service.ts'
import { connectorSettings } from '../../src/connectors/settings.ts'
import type { Batch } from '../../src/services/batch-service.ts'
import type { ClientEvent } from '../../src/client/format.ts'
import type { AdminDeps } from '../../src/manage/admin/routes.ts'
import type { Job, JobRunner } from '../../src/manage/deps/jobs.ts'
import type { CheckResult, DepsService } from '../../src/manage/deps/npm-info.ts'
import { createItemStore } from '../../src/manage/items.ts'
import { createManageServer } from '../../src/manage/server.ts'
import { projectPaths } from '../../src/manage/project/paths.ts'
import type { ApiService, ApiServiceStatus } from '../../src/manage/services/api-service.ts'
import type { McpRegistration, McpStatus } from '../../src/manage/services/mcp-registration.ts'
import { getValue, parseEnv } from '../../src/manage/settings/env-file.ts'
import { createSettingsStore } from '../../src/manage/settings/store.ts'
import type { ShellOptions } from '../../src/manage/terminal/gateway.ts'
import { createTicketStore } from '../../src/manage/terminal/tickets.ts'
import { createTeamStore } from '../../src/teams/store.ts'
import { createTeamsService } from '../../src/manage/teams/service.ts'
import { computePins } from '../../src/manage/graphify/assets.ts'
import { createFolderStore } from '../../src/manage/graphify/folders.ts'
import { createGraphifyService } from '../../src/manage/graphify/service.ts'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { createDiskRegistry } from '../../src/registry/disk-registry.ts'
import type { Run } from '../../src/repositories/run-repo.ts'

export const TOKEN = 'console-token-0123456789abcdef012345'
export const ADMIN = 'console-admin-0123456789abcdef01234'
export const SHELL_KEY = 'console-shell-0123456789abcdef0123'
export const SECRET = 'S3cretValue'.repeat(4)

const AGENT = '---\nname: planner\ndescription: Plans things carefully.\ntools: Read, Grep, Glob\nmodel: opus\n---\n\nYou are a planner.\n'
const SKILL = '---\nname: tdd-flow\ndescription: Use this skill when writing tests first.\n---\n\n# TDD\n'
const COMMAND = '---\ndescription: Show the plan.\n---\n\n# Plan\n'

const HOOKS = JSON.stringify({
  $schema: 'https://json.schemastore.org/claude-code-settings.json',
  hooks: {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/hooks/pre-bash.js"', timeout: 120 }], description: 'Block dev servers outside tmux' },
      { matcher: 'Write', hooks: [{ type: 'command', command: 'sh -c "echo custom"' }], description: 'A hand-written command' },
    ],
    Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/hooks/stop-check.js"' }], description: 'Check at the end' }],
  },
}, null, 2) + '\n'

const MCP = JSON.stringify({
  mcpServers: {
    github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'YOUR_GITHUB_PAT_HERE' }, description: 'GitHub operations' },
    leaky: { command: 'npx', args: ['-y', 'leaky-server'], env: { API_KEY: 'sk-live-abcdefghijklmnop' }, description: 'Has a real key by mistake' },
    vercel: { type: 'http', url: 'https://mcp.vercel.com', description: 'Vercel', note: 'unknown key to keep' },
    streaming: { type: 'sse', url: 'https://mcp.example.com/sse', description: 'An sse server' },
    compact: { command: 'npx', args: ['-y', 'pkg'], description: 'Short' },
  },
  _comments: { usage: 'Copy what you need into ~/.claude.json' },
}, null, 2) + '\n'

export interface Fixture {
  readonly base: string
  readonly root: string
  readonly calls: string[]
  readonly jobs: { title: string }[]
  /** What the fake agent API reports. Tests may change it. */
  readonly api: { status: ApiServiceStatus }
  readonly mcp: { status: McpStatus }
  readonly logs: string[]
  /** Team commands the panel started (their arguments). */
  readonly teamCommands: string[][]
  /** Graphify commands the panel started (their arguments). */
  readonly graphifyCommands: string[][]
  /** Requests the panel's model sync sent out (host and path). */
  readonly syncRequests: string[]
  close(): void
}

export interface FixtureOptions {
  readonly installEnabled?: boolean
  /** Hooks and MCP catalog may be edited (--allow-config-edit). */
  readonly configEdit?: boolean
  readonly shell?: boolean
  readonly admin?: boolean
  /** Planning and running teams are on (--allow-teams). */
  readonly teams?: boolean
  /** Generating Graphify graphs is on (--allow-graphify). Reading is always on in the fixture. */
  readonly graphify?: boolean
  /** Asking Anthropic for the model list is on (--allow-models-sync). */
  readonly modelsSync?: boolean
  /** What the fake agent API answers to listConnectors; absent means it cannot be reached for that. */
  readonly runningConnectors?: Awaited<ReturnType<ConnectorClient['listConnectors']>>
  /** The model runner behind the panel's AI features (--allow-ai). Absent means they are off. */
  readonly ai?: (prompt: string, options?: { model?: string }) => Promise<string>
  /** After the view's files are pinned, one of them is changed: the panel must refuse to serve them. */
  readonly tamperGraphifyWeb?: boolean
  /** Folder of log files the log view reads. */
  readonly logDir?: string
  /** Called after every successful sign-in. Default: none. */
  readonly onSignIn?: () => Promise<unknown>
  /** Receives the panel's own log entries. Default: dropped. */
  readonly log?: (level: string, message: string, context?: Readonly<Record<string, unknown>>) => void
}

const batch = (overrides: Partial<Batch>): Batch => ({
  id: 'batch-0001',
  createdAt: Date.now() - 1000,
  status: 'succeeded',
  items: [
    { agent: 'planner', task: 'plan it', runId: 'run-0001-aaaa', status: 'succeeded', result: 'the <b>plan</b>' },
    { agent: 'architect', task: 'plan it', runId: 'run-0002-bbbb', status: 'failed', error: 'broke <i>here</i>' },
  ],
  ...overrides,
})

const run = (overrides: Partial<Run> = {}): Run => ({ id: 'run-0001-aaaa', agent: 'planner', task: 'plan it', status: 'succeeded', result: 'the <b>plan</b>', createdAt: Date.now() - 60_000, startedAt: Date.now() - 50_000, finishedAt: Date.now() - 40_000, ...overrides })

const EVENTS: readonly ClientEvent[] = [
  { seq: 1, type: 'status', data: { status: 'running' } },
  { seq: 2, type: 'message', data: { kind: 'tool', name: 'Read' } },
  { seq: 3, type: 'message', data: { kind: 'text', text: 'Working on <i>it</i>' } },
  { seq: 4, type: 'status', data: { status: 'succeeded' } },
]

const check: CheckResult = { checkedAt: new Date().toISOString(), outdated: { zod: { current: '4.6.5', wanted: '4.6.6', latest: '5.0.0' } }, audit: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 }, problems: [] }

const fakeGit = { status: async () => 'modified' as const, diff: async () => '+ added line' }

/** A real panel server on a temporary repository, with fake agent API, MCP, git and npm. */
export async function startConsole(options: FixtureOptions = {}): Promise<Fixture> {
  const { installEnabled = false, shell = false, admin = true } = options
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'console-fixture-'))
  for (const dir of ['agents', 'skills', 'commands', 'rules', 'contexts']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'rules/security.md'), '# Security\n\n- Never commit secrets\n')
  fs.writeFileSync(path.join(root, 'rules/coding-style.md'), '# Coding style\n')
  fs.writeFileSync(path.join(root, 'contexts/dev.md'), '# Dev context\n')
  for (const dir of ['hooks', 'scripts/hooks', 'mcp-configs']) fs.mkdirSync(path.join(root, dir), { recursive: true })
  for (const script of ['pre-bash', 'post-edit', 'stop-check']) fs.writeFileSync(path.join(root, 'scripts/hooks', `${script}.js`), '// hook\n')
  fs.writeFileSync(path.join(root, 'hooks/hooks.json'), HOOKS)
  fs.writeFileSync(path.join(root, 'mcp-configs/mcp-servers.json'), MCP)
  fs.writeFileSync(path.join(root, 'agents/planner.md'), AGENT)
  fs.mkdirSync(path.join(root, 'skills/tdd-flow'))
  fs.writeFileSync(path.join(root, 'skills/tdd-flow/SKILL.md'), SKILL)
  fs.writeFileSync(path.join(root, 'commands/plan.md'), COMMAND)
  fs.writeFileSync(path.join(root, '.env'), `AGENT_API_TOKEN=${SECRET}\nAGENT_API_PORT=8787\n`, { mode: 0o600 })

  const calls: string[] = []
  const logs: string[] = []
  const jobsStarted: { title: string }[] = []
  const apiState = { status: { url: 'http://127.0.0.1:8787', healthy: true, process: { state: 'running', pid: 4242, startedAt: Date.now() - 5000 }, managed: true, external: false } as ApiServiceStatus }
  const mcpState = { status: { available: true, registered: true, connected: true, pathMismatch: false, detail: '--prefix /repo run --silent sdk:mcp' } as McpStatus }

  const talking = { talk: false, write: false, merge: false }
  const client: AgentClient & BatchClient & Partial<ConnectorClient> = {
    ...(options.runningConnectors && { listConnectors: async () => options.runningConnectors ?? [] }),
    listAgents: async () => [],
    startRun: async (agent, task) => (calls.push(`startRun ${agent}`), run({ id: 'run-0002-bbbb', agent, task, status: 'running', result: undefined })),
    listRuns: async () => [run()],
    getRun: async (id) => run({ id }),
    cancelRun: async (id) => (calls.push(`cancel ${id}`), run({ id, status: 'cancelled' })),
    streamEvents: async function* () { for (const event of EVENTS) yield event },
    startBatch: async (agents, task, opts) => (talking.talk = opts?.talk === true, talking.write = opts?.write === true, calls.push(`startBatch ${agents.join(',')}${opts?.talk ? ' talk' : ''}${opts?.write ? ' write' : ''}${opts?.merge ? ` merge:${opts.merge}` : ''}`), (talking.merge = opts?.merge !== undefined), batch({ items: agents.map((agent, i) => ({ agent, task, runId: `run-batch-${i}`, status: 'running' as const })), status: 'running' })),
    getBatch: async () => batch({ ...(talking.talk && { talk: true }), ...(talking.write && { write: true }), ...(talking.merge && { summary: { agent: 'planner', status: 'succeeded' as const, result: 'ONE <i>REPORT</i>' } }) }),
    cancelBatch: async () => (calls.push('cancelBatch'), batch({ status: 'cancelled' })),
    streamBatchEvents: async function* () {},
    startBatchItems: async () => { throw new Error('not used') },
    getBatchBoard: async () => [{ seq: 1, agent: 'planner', text: 'api is <b>v2</b>', at: Date.now() }],
    getBatchChanges: async () => [{ path: 'src/a.ts', agent: 'planner', kind: 'edit' as const, at: Date.now() }],
  }

  const apiService: ApiService = {
    status: async () => apiState.status,
    start: async () => (calls.push('api start'), apiState.status),
    stop: async () => (calls.push('api stop'), apiState.status),
    restart: async () => (calls.push('api restart'), apiState.status),
    logs: () => ['api log line'],
    shutdown: () => {},
  }
  const mcp: McpRegistration = {
    status: async () => mcpState.status,
    register: async () => (calls.push('mcp register'), mcpState.status),
    remove: async () => (calls.push('mcp remove'), { ...mcpState.status, registered: false }),
  }
  const job = (title: string, status: Job['status']): Job => ({ id: 'job-1', title, status, startedAt: Date.now(), steps: [{ label: title, status: status === 'running' ? 'running' : 'succeeded' }], output: ['$ ' + title, 'done'] })
  const jobs: JobRunner = {
    start: (title) => (jobsStarted.push({ title }), calls.push(`job ${title}`), job(title, 'running')),
    get: () => job('npm update zod', 'succeeded'),
    list: () => [],
  }
  const deps: DepsService = {
    list: () => [
      { name: 'zod', range: '^4.6.5', installed: '4.6.5', kind: 'runtime', purpose: 'MCP araçlarının girdi şemaları.' },
      { name: 'tsx', range: '^4.0.0', installed: '4.23.15', kind: 'dev', purpose: 'TypeScript çalıştırır.' },
    ],
    check: async () => check,
    lastCheck: () => undefined,
    isDeclared: (name) => ['zod', 'tsx'].includes(name),
  }

  const shellOptions: ShellOptions | undefined = shell ? { key: SHELL_KEY, tickets: createTicketStore(), manager: { open: () => undefined, count: () => 0, closeAll: () => {} } } : undefined
  fs.mkdirSync(path.join(root, 'connectors'))
  fs.copyFileSync(path.resolve(import.meta.dirname, '../../../connectors/perplexity.json'), path.join(root, 'connectors/perplexity.json'))
  const connectorService = createConnectorService({ dir: path.join(root, 'connectors'), stateFile: path.join(root, 'connector-settings.json'), env: () => { const lines = parseEnv(fs.readFileSync(path.join(root, '.env'), 'utf8')); return new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? getValue(lines, key) : undefined) }) }, requester: async () => { throw new Error('not called by the panel') } })
  const modelCatalog = createModelCatalog({ file: path.join(root, 'model-catalog.json') })
  const syncRequests: string[] = []
  const adminDeps: AdminDeps | undefined = admin
    ? {
        key: ADMIN,
        models: modelCatalog,
        connectors: connectorService,
        ...(options.modelsSync && { modelSync: createModelSync({ catalog: modelCatalog, env: () => ({ ANTHROPIC_API_KEY: 'sk-ant-test-key-0123456789' }), requester: async (request) => { syncRequests.push(`${request.host}${request.path}`); return { status: 200, body: JSON.stringify({ data: [{ id: 'claude-new-9', display_name: 'New Nine' }, { id: 'opus', display_name: 'alias' }, { id: 'not-claude', display_name: 'x' }] }) } } }) }),
        settings: createSettingsStore({ extra: () => connectorSettings(connectorService.list()), envPath: path.join(root, '.env'), isIgnored: async () => true, generate: () => 'G'.repeat(48), log: (_l, message, context) => logs.push(`${message} ${JSON.stringify(context)}`) }),
        tickets: createTicketStore({ ttlMs: 60_000 }),
        api: apiService,
        mcp,
        repo: { repo: async () => ({ branch: 'main', head: 'abc123def456', remote: 'https://example.com/r.git', ahead: 2, behind: 0, changedFiles: 3 }), plugin: async () => ({ installed: true, installedCommit: 'old123', outdated: true }) },
        deps,
        jobs,
        installEnabled,
        log: (_l, message, context) => logs.push(`${message} ${JSON.stringify(context)}`),
      }
    : undefined

  fs.mkdirSync(path.join(root, 'teams'))
  fs.writeFileSync(path.join(root, 'teams/core.json'), JSON.stringify({ name: 'core', description: 'Core team', leader: 'planner', members: ['architect'] }))
  fs.writeFileSync(path.join(root, 'SECURITY.md'), '# Security policy\n\nReport privately.\n')
  const teamCommands: string[][] = []
  const teams = createTeamsService({
    store: createTeamStore({ teamsDir: path.join(root, 'teams'), runsDir: path.join(root, '.team-runs') }),
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    repoRoot: root,
    env: {},
    writable: options.teams === true,
    maxCostUsd: 10,
    log: () => {},
    spawn: (_file, args) => {
      teamCommands.push([...args])
      const proc = new EventEmitter() as ChildProcess
      ;(proc as { stdout: unknown }).stdout = new PassThrough()
      ;(proc as { stderr: unknown }).stderr = new PassThrough()
      ;(proc as { pid: number }).pid = 4343
      return proc
    },
    signal: () => {},
  })

  const GRAPH = JSON.stringify({
    nodes: [{ id: 'a', label: 'Alpha <b>x</b>', community: 0, source_file: 'a.ts', source_location: 'L1' }, { id: 'b', label: 'Beta', community: 0 }, { id: 'c', label: 'Gamma', community: 1 }],
    links: [{ source: 'a', target: 'b', relation: 'calls', confidence: 'EXTRACTED' }, { source: 'b', target: 'c', relation: 'uses', confidence: 'INFERRED' }],
  })
  const home = path.join(root, 'git_repo')
  fs.mkdirSync(path.join(home, 'graphify-out-demo'), { recursive: true })
  fs.writeFileSync(path.join(home, 'graphify-out-demo/graph.json'), GRAPH)
  fs.writeFileSync(path.join(home, 'graphify-out-demo/GRAPH_REPORT.md'), '# Demo raporu\n')
  const webDir = path.join(root, 'graphify-web')
  fs.mkdirSync(path.join(webDir, 'ui/js'), { recursive: true })
  fs.mkdirSync(path.join(webDir, 'ui/css'), { recursive: true })
  fs.writeFileSync(path.join(webDir, 'ui/js/graph-web.js'), 'export async function mount(root){ root.textContent = "graph-web yüklendi"; return { destroy(){} } }\n')
  fs.writeFileSync(path.join(webDir, 'ui/js/main.js'), '// standalone only\n')
  fs.writeFileSync(path.join(webDir, 'ui/css/app.css'), '.gw-root{}\n')
  fs.mkdirSync(path.join(root, 'src/app'), { recursive: true })
  const pins = computePins(webDir)
  if (options.tamperGraphifyWeb) fs.appendFileSync(path.join(webDir, 'ui/js/graph-web.js'), '\n// changed after the review\n')
  const graphifyBinary = path.join(root, 'graphify-bin')
  fs.writeFileSync(graphifyBinary, '#!/bin/sh\n')
  const graphifyCommands: string[][] = []
  const graphify = createGraphifyService({
    repoRoot: root,
    home,
    binary: graphifyBinary,
    env: { PATH: '/usr/bin' },
    writable: options.graphify === true,
    folders: createFolderStore({ repoRoot: root, file: path.join(home, 'graphify-folders.json'), defaults: ['src'] }),
    log: () => {},
    spawn: (_file, args) => {
      graphifyCommands.push([...args])
      const proc = new EventEmitter() as ChildProcess
      ;(proc as { stdout: unknown }).stdout = new PassThrough()
      ;(proc as { stderr: unknown }).stderr = new PassThrough()
      ;(proc as { pid: number }).pid = 4545
      return proc
    },
    signal: () => {},
  })

  const server: Server = createManageServer({
    graphify,
    graphifyWebDir: webDir,
    graphifyWebPins: pins,
    store: createItemStore({ root, git: fakeGit }),
    teams,
    git: fakeGit,
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    client,
    token: TOKEN,
    accounts: TEST_ACCOUNTS,
    onSignIn: options.onSignIn,
    log: options.log ?? (() => {}),
    logDir: options.logDir,
    shell: shellOptions,
    admin: adminDeps,
    ai: options.ai,
    project: projectPaths(root),
    configEdit: options.configEdit,
    // The page tests share one panel and make many requests; the real limit is tested on its own.
    rateLimit: { max: 5000, windowMs: 60_000 },
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    root,
    calls,
    jobs: jobsStarted,
    api: apiState,
    mcp: mcpState,
    logs,
    teamCommands,
    graphifyCommands,
    syncRequests,
    close: () => {
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

/** The page takes nothing from the address any more (it signs in); kept so a test reads the same as before. */
export const keys = (_extra = ''): string => ''

/** The accounts of every test panel: the password of each is its own name. */
export const TEST_ACCOUNTS = [{ username: 'user', password: 'user' }, { username: 'superuser', password: 'superuser' }] as const
