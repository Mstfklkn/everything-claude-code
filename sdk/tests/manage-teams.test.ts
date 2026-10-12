import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createItemStore } from '../src/manage/items.ts'
import { createGuard } from '../src/manage/admin/guard.ts'
import { teamRoutes } from '../src/manage/teams/routes.ts'
import { createTeamsService, type TeamsService } from '../src/manage/teams/service.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import { createTeamStore } from '../src/teams/store.ts'
import type { TeamRun } from '../src/teams/types.ts'
import { createTicketStore } from '../src/manage/terminal/tickets.ts'
import { projectPaths } from '../src/manage/project/paths.ts'
import type { AdminDeps } from '../src/manage/admin/routes.ts'

const TOKEN = 'teams-token-0123456789abcdef0123456'
const ADMIN = 'teams-admin-0123456789abcdef012345'
const RUN_ID = '11111111-1111-4111-8111-111111111111'

const agent = (name: string, budget?: number) => `---\nname: ${name}\ndescription: ${name} agent.\ntools: Read\nmodel: opus\n---\n\nYou are ${name}.\n`

interface Harness {
  base: string
  root: string
  spawned: { file: string; args: readonly string[] }[]
  signals: string[]
  child: () => ChildProcess & { out: PassThrough }
  service: TeamsService
  close(): void
}

function fakeChild(): ChildProcess & { out: PassThrough } {
  const proc = new EventEmitter() as ChildProcess & { out: PassThrough }
  proc.out = new PassThrough()
  ;(proc as { stdout: unknown }).stdout = proc.out
  ;(proc as { stderr: unknown }).stderr = new PassThrough()
  ;(proc as { pid: number }).pid = 4343
  return proc
}

async function start(writable: boolean, withAdmin = true): Promise<Harness> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-teams-'))
  fs.mkdirSync(path.join(root, 'agents'))
  fs.mkdirSync(path.join(root, 'teams'))
  for (const name of ['leader', 'worker']) fs.writeFileSync(path.join(root, 'agents', `${name}.md`), agent(name))
  fs.writeFileSync(path.join(root, 'teams/core.json'), JSON.stringify({ name: 'core', description: 'Core team', leader: 'leader', members: ['worker'] }))
  const store = createTeamStore({ teamsDir: path.join(root, 'teams'), runsDir: path.join(root, '.team-runs') })
  const registry = createDiskRegistry({ agentsDir: path.join(root, 'agents') })
  const spawned: Harness['spawned'] = []
  const signals: string[] = []
  let current = fakeChild()
  const service = createTeamsService({
    store,
    registry,
    repoRoot: root,
    env: {},
    writable,
    maxCostUsd: 10,
    log: () => {},
    spawn: (file, args) => {
      spawned.push({ file, args })
      current = fakeChild()
      return current
    },
    signal: (_pid, signal) => void signals.push(signal),
    graceMs: 60_000,
  })
  const git = { status: async () => 'modified' as const, diff: async () => '' }
  const admin = withAdmin ? ({ key: ADMIN, tickets: createTicketStore({ ttlMs: 60_000 }) } as unknown as AdminDeps) : undefined
  const server: Server = createManageServer({ store: createItemStore({ root, git }), git, registry, token: TOKEN, log: () => {}, teams: service, admin, project: projectPaths(root) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    root,
    spawned,
    signals,
    child: () => current,
    service,
    close: () => {
      server.closeAllConnections()
      server.close()
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

let h: Harness
afterEach(() => h?.close())

async function call(method: string, url: string, body?: unknown, admin = true, token: string | null = TOKEN) {
  const res = await fetch(h.base + url, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json', ...(admin && { 'x-admin-key': ADMIN }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await res.json()) as { data?: any; error?: string }
  return { status: res.status, data: json.data, error: json.error }
}

const plannedRun = (overrides: Partial<TeamRun> = {}): TeamRun => ({
  id: RUN_ID,
  team: 'core',
  goal: 'review the code',
  status: 'planned',
  createdAt: 1,
  updatedAt: 2,
  summary: 'two tasks',
  tasks: [{ id: 'a', title: 'Look', agent: 'worker', instructions: 'look at it', dependsOn: [], status: 'pending', attempts: 0 }],
  ...overrides,
})
const saveRun = (run: TeamRun) => {
  fs.mkdirSync(path.join(h.root, '.team-runs'), { recursive: true })
  fs.writeFileSync(path.join(h.root, '.team-runs', `${run.id}.json`), JSON.stringify(run))
}

beforeEach(() => {})

test('teams and runs can be read without --allow-teams', async () => {
  h = await start(false)
  saveRun(plannedRun({ report: 'token sk-abcdefghijklmnopqrstuv leaked' }))
  const teams = await call('GET', '/api/teams')
  assert.equal(teams.status, 200)
  assert.deepEqual(teams.data.teams.map((t: any) => t.name), ['core'])
  assert.equal(teams.data.writable, false)
  const runs = await call('GET', '/api/team-runs')
  assert.equal(runs.data.length, 1)
  const one = await call('GET', `/api/team-runs/${RUN_ID}`)
  assert.equal(one.status, 200)
  assert.doesNotMatch(one.data.run.report, /sk-abcdef/)
  assert.ok(one.data.worstCaseUsd > 0)
  assert.equal((await call('GET', '/api/team-runs/..%2Fx')).status, 404)
  assert.equal((await call('GET', '/api/teams/ghost')).status, 404)
  assert.equal((await call('GET', '/api/teams', undefined, true, null)).status, 401)
})

test('planning and running are refused while --allow-teams is off', async () => {
  h = await start(false)
  saveRun(plannedRun())
  assert.equal((await call('POST', '/api/teams/core/plan', { goal: 'x', confirm: true })).status, 404)
  assert.equal((await call('POST', `/api/team-runs/${RUN_ID}/run`, { confirm: true })).status, 404)
  assert.equal(h.spawned.length, 0)
})

test('planning needs the administrator key and a confirmation', async () => {
  h = await start(true)
  assert.equal((await call('POST', '/api/teams/core/plan', { goal: 'x', confirm: true }, false)).status, 403)
  assert.equal((await call('POST', '/api/teams/core/plan', { goal: 'x' })).status, 400)
  assert.equal(h.spawned.length, 0)
})

test('planning starts the team command with the goal as one argument', async () => {
  h = await start(true)
  const res = await call('POST', '/api/teams/core/plan', { goal: 'review "the" code; rm -rf /', confirm: true })
  assert.equal(res.status, 202)
  assert.equal(res.data.state, 'running')
  assert.equal(h.spawned.length, 1)
  assert.equal(h.spawned[0].file, process.execPath, 'one node process, not the tsx wrapper')
  assert.ok(h.spawned[0].args.includes('tsx'))
  assert.deepEqual(h.spawned[0].args.slice(-3), ['plan', 'core', 'review "the" code; rm -rf /'])
  assert.equal((await call('POST', '/api/teams/core/plan', { goal: 'again', confirm: true })).status, 409, 'one command at a time')
})

test('bad plan requests are refused before anything starts', async () => {
  h = await start(true)
  for (const [team, goal, status] of [['ghost', 'x', 404], ['core', '', 400], ['core', '   ', 400], ['core', '--force', 400], ['core', 'x'.repeat(2001), 400], ['core', 5, 400]] as const) {
    assert.equal((await call('POST', `/api/teams/${team}/plan`, { goal, confirm: true })).status, status, `${team} ${String(goal).slice(0, 10)}`)
  }
  assert.equal(h.spawned.length, 0)
})

test('output is shown with key-like text hidden, and the activity ends with the exit code', async () => {
  h = await start(true)
  await call('POST', '/api/teams/core/plan', { goal: 'x', confirm: true })
  const child = h.child()
  child.out.write('planned Bearer abcdef123456 done\n')
  await new Promise((r) => setTimeout(r, 20))
  let activity = (await call('GET', '/api/team-activity')).data
  assert.deepEqual(activity.lines, ['planned •••• done'])
  child.emit('exit', 0)
  activity = (await call('GET', '/api/team-activity')).data
  assert.equal(activity.state, 'exited')
  assert.equal(activity.exitCode, 0)
  assert.equal((await call('POST', '/api/teams/core/plan', { goal: 'next', confirm: true })).status, 202, 'free again')
})

test('only a planned run within budget can be run', async () => {
  h = await start(true)
  saveRun(plannedRun({ status: 'done' }))
  assert.equal((await call('POST', `/api/team-runs/${RUN_ID}/run`, { confirm: true })).status, 409)
  saveRun(plannedRun({ tasks: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: 't', agent: 'worker', instructions: 'i', dependsOn: [], status: 'pending' as const, attempts: 0 })) }))
  const over = await call('POST', `/api/team-runs/${RUN_ID}/run`, { confirm: true })
  assert.equal(over.status, 400)
  assert.match(over.error ?? '', /Bütçe/)
  assert.equal((await call('POST', '/api/team-runs/22222222-2222-4222-8222-222222222222/run', { confirm: true })).status, 404)
  assert.equal(h.spawned.length, 0)
})

test('running a planned run starts the run command, and cancel interrupts it once', async () => {
  h = await start(true)
  saveRun(plannedRun())
  const res = await call('POST', `/api/team-runs/${RUN_ID}/run`, { confirm: true })
  assert.equal(res.status, 202)
  assert.deepEqual(h.spawned[0].args.slice(-2), ['run', RUN_ID])
  assert.equal(res.data.runId, RUN_ID)
  assert.equal((await call('POST', '/api/team-activity/cancel', {})).status, 400, 'cancel needs confirmation')
  assert.equal((await call('POST', '/api/team-activity/cancel', { confirm: true })).status, 200)
  assert.deepEqual(h.signals, ['SIGINT'])
  h.child().emit('exit', 1)
  assert.equal((await call('POST', '/api/team-activity/cancel', { confirm: true })).status, 409, 'nothing left to cancel')
})

test('SECURITY.md is served read-only', async () => {
  h = await start(false)
  assert.deepEqual((await call('GET', '/api/project/security-doc')).data, {})
  fs.writeFileSync(path.join(h.root, 'SECURITY.md'), '# Security policy\n')
  assert.equal((await call('GET', '/api/project/security-doc')).data.content, '# Security policy\n')
  fs.rmSync(path.join(h.root, 'SECURITY.md'))
  fs.symlinkSync('/etc/hosts', path.join(h.root, 'SECURITY.md'))
  assert.deepEqual((await call('GET', '/api/project/security-doc')).data, {}, 'a symlink is not followed')
  assert.equal((await call('PUT', '/api/project/security-doc', { content: 'x' })).status, 405)
})

test('team routes exist only when a service is given', () => {
  assert.ok(teamRoutes({} as TeamsService, createGuard('k')).length > 5)
})
