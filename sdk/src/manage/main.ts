import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createClient, isLoopbackUrl } from '../client/client.ts'
import { readProjectSettings } from '../config/project-settings.ts'
import type { AiRunner } from '../generator/ai.ts'
import { runAgentWithTimeout } from '../lib/run-agent.ts'
import { defaultLog } from '../lib/logger.ts'
import { createDiskRegistry } from '../registry/disk-registry.ts'
import { buildAdmin } from './admin/build.ts'
import { readManageConfig } from './config.ts'
import { childEnvironment } from './services/api-env.ts'
import { createGitInfo } from './git-info.ts'
import { createItemStore } from './items.ts'
import { projectPaths } from './project/paths.ts'
import { createManageServer } from './server.ts'
import { createTeamStore } from '../teams/store.ts'
import { createFolderStore } from './graphify/folders.ts'
import { createGraphifyService } from './graphify/service.ts'
import { createTeamsService } from './teams/service.ts'
import type { ShellOptions } from './terminal/gateway.ts'
import { loadNodePty } from './terminal/pty.ts'
import { sandboxedCommand, selfTest } from './terminal/sandbox.ts'
import { createSessionManager, shellEnvironment } from './terminal/sessions.ts'
import { createTicketStore } from './terminal/tickets.ts'

// Loopback only: the panel edits files in this repository, never expose it.
const HOST = '127.0.0.1'
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
// Graphify lives next to the panel's repository code: git_repo/graphify (source), graphify-web (site), .venv-graphify (install).
const GRAPHIFY_HOME = path.join(REPO_ROOT, 'git_repo')
// What Graphify may analyse until someone saves a list on the Graphify page.
const GRAPHIFY_DEFAULT_FOLDERS = ['sdk', 'agents', 'skills', 'commands', 'scripts', 'hooks', 'rules', 'teams']

/** The shell Terminal.app would start: the user's login shell, if /etc/shells lists it. */
function loginShell(): string {
  const wanted = process.env.SHELL
  try {
    const listed = fs.readFileSync('/etc/shells', 'utf8').split('\n').map((line) => line.trim())
    if (wanted && path.isAbsolute(wanted) && listed.includes(wanted)) return wanted
  } catch {
    // fall back below
  }
  return '/bin/zsh'
}

/** Builds the shell only when asked for with --allow-shell and only if every safety check passes. */
async function prepareShell(env: NodeJS.ProcessEnv): Promise<ShellOptions | undefined> {
  if (!process.argv.includes('--allow-shell')) return undefined
  const outcome = await selfTest()
  if (!outcome.ok) {
    defaultLog('error', 'shell not enabled', { reason: outcome.reason })
    return undefined
  }
  let spawn
  try {
    spawn = await loadNodePty()
  } catch (error) {
    defaultLog('error', 'shell not enabled', { reason: `node-pty could not be loaded: ${error instanceof Error ? error.message : String(error)}` })
    return undefined
  }
  const manager = createSessionManager({
    spawn,
    command: sandboxedCommand(loginShell(), ['-l']),
    cwd: os.homedir(),
    env: shellEnvironment(env),
    log: defaultLog,
  })
  return { key: randomBytes(24).toString('hex'), tickets: createTicketStore(), manager }
}

/** One AI request may make two model calls (a draft and one repair), each with the full budget. */
const AI_TIMEOUT_MS = 120_000

/** A text-only model call (no tools, small spend cap, your Claude Code login), built only with --allow-ai. */
const aiRunner = (generator: { draftModel: string; draftBudgetUsd: number }): AiRunner | undefined =>
  process.argv.includes('--allow-ai')
    ? (prompt, options) => runAgentWithTimeout(prompt, { allowedTools: [], subagents: [], maxTurns: 2, maxBudgetUsd: generator.draftBudgetUsd, model: options?.model ?? generator.draftModel }, AI_TIMEOUT_MS)
    : undefined

async function main(): Promise<void> {
  const config = readManageConfig(process.env)
  // Agents are never started from this process, so they cannot inherit the token.
  delete process.env.AGENT_API_TOKEN
  const shell = await prepareShell(process.env)
  const installEnabled = process.argv.includes('--allow-install')
  const paths = projectPaths(REPO_ROOT)
  const settings = readProjectSettings(paths.settingsFile)
  const ai = aiRunner(settings.generator)
  const configEdit = process.argv.includes('--allow-config-edit')
  const teamsEnabled = process.argv.includes('--allow-teams')
  const teamsBudget = Number(process.env.TEAM_MAX_COST_USD || 10)
  if (teamsEnabled && (!Number.isFinite(teamsBudget) || teamsBudget <= 0)) throw new Error(`Invalid TEAM_MAX_COST_USD: ${process.env.TEAM_MAX_COST_USD} (use a positive number)`)
  // Taken before the secrets are removed from this process, and without the editable settings (see childEnvironment).
  const admin = buildAdmin({ repoRoot: REPO_ROOT, installEnabled, env: process.env, log: defaultLog })

  if (config.agentToken && !isLoopbackUrl(config.agentUrl)) {
    throw new Error(`Refusing to send the agent API token to a non-local server: ${config.agentUrl}`)
  }
  const client = config.agentToken ? createClient({ baseUrl: config.agentUrl, token: config.agentToken }) : undefined

  // A fresh secret per start. It travels in the URL fragment, which browsers never send to the server.
  const token = randomBytes(24).toString('hex')
  const registry = createDiskRegistry({ agentsDir: path.join(REPO_ROOT, 'agents'), settings })
  const teams = createTeamsService({
    store: createTeamStore({ teamsDir: path.join(REPO_ROOT, 'teams'), runsDir: path.join(REPO_ROOT, '.team-runs') }),
    registry,
    repoRoot: REPO_ROOT,
    env: childEnvironment(process.env),
    writable: teamsEnabled,
    maxCostUsd: teamsBudget,
    log: defaultLog,
  })
  const graphifyEnabled = process.argv.includes('--allow-graphify')
  const graphify = createGraphifyService({
    repoRoot: REPO_ROOT,
    home: GRAPHIFY_HOME,
    binary: process.env.GRAPHIFY_BIN || path.join(GRAPHIFY_HOME, '.venv-graphify', 'bin', 'graphify'),
    env: process.env,
    writable: graphifyEnabled,
    folders: createFolderStore({ repoRoot: REPO_ROOT, file: path.join(GRAPHIFY_HOME, 'graphify-folders.json'), defaults: GRAPHIFY_DEFAULT_FOLDERS }),
    log: defaultLog,
  })
  const server = createManageServer({
    graphify,
    graphifyWebDir: path.join(GRAPHIFY_HOME, 'graphify-web'),
    store: createItemStore({ root: REPO_ROOT, git: createGitInfo(REPO_ROOT) }),
    registry,
    teams,
    client,
    token,
    shell,
    admin,
    ai,
    aiMaxCostUsd: settings.generator.draftBudgetUsd * 2,
    project: paths,
    git: createGitInfo(REPO_ROOT),
    configEdit,
  })

  server.on('error', (error) => {
    defaultLog('error', 'server error', { error: error.message })
    process.exit(1)
  })
  server.listen(config.port, HOST, () => {
    defaultLog('info', 'management panel listening', { url: `http://${HOST}:${config.port}`, runsEnabled: client !== undefined })
    const address = `http://${HOST}:${config.port}/#token=${token}&admin=${admin.key}${shell ? `&shell=${shell.key}` : ''}`
    process.stderr.write(`\nOpen this address in your browser (the keys are valid until you stop the server):\n  ${address}\n\n`)
    if (ai) process.stderr.write(`AI ON (--allow-ai): the page may ask a model to draft or rewrite agents, skills and commands. Each request spends model usage (at most ${settings.generator.draftBudgetUsd * 2} USD each: a draft and one repair).\n\n`)
    if (configEdit) process.stderr.write('CONFIG EDITING ON (--allow-config-edit): the page may change hooks/hooks.json and mcp-configs/mcp-servers.json. Hook commands can only be chosen from scripts/hooks/; MCP values must be placeholders.\n\n')
    if (graphifyEnabled) process.stderr.write('GRAPHIFY ON (--allow-graphify): the page may run `graphify update` on a folder of this repository (code only: no model, no network, no keys passed). Output goes to git_repo/graphify-out-<name>.\n\n')
    if (teamsEnabled) process.stderr.write(`TEAMS ON (--allow-teams): the page may plan and run teams. Each run spends model usage (worst case ${teamsBudget} USD, TEAM_MAX_COST_USD) and agents run read-only.\n\n`)
    if (installEnabled) process.stderr.write('PACKAGE UPDATES ON (--allow-install): the page may run npm update for packages in package.json.\n\n')
    if (shell) {
      process.stderr.write('SHELL ON: whoever has this address can run commands as you on this Mac (sandboxed: direct sudo/su are blocked, which makes reaching root harder, not impossible).\nKeep the address private and stop the panel when you are done.\n\n')
    }
  })

  const shutdown = () => {
    shell?.manager.closeAll()
    admin.api.shutdown()
    teams.shutdown()
    graphify.shutdown()
    server.close(() => process.exit(0))
    server.closeAllConnections()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
