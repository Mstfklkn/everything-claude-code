import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { runTeamCli } from '../src/teams/cli.ts'
import { createTeamStore } from '../src/teams/store.ts'
import type { TeamRunner } from '../src/teams/runner.ts'
import type { TeamRun } from '../src/teams/types.ts'

const spec = (name: string): AgentSpec => ({ name, description: name, buildPrompt: (t) => t, overrides: {} })
const registry = createRegistry(['project-manager', 'architect', 'code-reviewer'].map(spec))
const ID = '123e4567-e89b-42d3-a456-426614174000'

const planned: TeamRun = {
  id: ID, team: 'core', goal: 'g', status: 'planned', createdAt: 1, updatedAt: 2, summary: 'sum',
  tasks: [{ id: 'a', title: 'A', agent: 'architect', instructions: 'i', dependsOn: [], status: 'pending', attempts: 0 }],
}

function setup(runner: Partial<TeamRunner> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'team-cli-'))
  const store = createTeamStore({ teamsDir: path.join(root, 't'), runsDir: path.join(root, 'r') })
  const out: string[] = []
  const err: string[] = []
  const run = (args: string[]) =>
    runTeamCli(args, {
      store,
      registry,
      runner: { plan: async () => planned, execute: async () => ({ ...planned, status: 'done', report: 'REPORT' }), ...runner },
      io: { stdout: (t) => void out.push(t), stderr: (t) => void err.push(t) },
    })
  return { run, store, out, err }
}

test('create saves a team, list and show print it', async () => {
  const { run, out } = setup()
  assert.equal(await run(['create', 'core', '--leader', 'project-manager', '--members', 'architect,code-reviewer', '--description', 'Core team']), 0)
  assert.equal(await run(['list']), 0)
  assert.equal(await run(['show', 'core']), 0)
  assert.match(out.join(''), /architect/)
})

test('create refuses members that are not registered agents', async () => {
  const { run, err } = setup()
  assert.equal(await run(['create', 'core', '--leader', 'project-manager', '--members', 'ghost', '--description', 'd']), 1)
  assert.match(err.join(''), /ghost/)
})

test('plan prints the tasks and how to run them', async () => {
  const { run, out } = setup()
  assert.equal(await run(['plan', 'core', 'ship it']), 0)
  assert.match(out.join(''), new RegExp(ID))
  assert.match(out.join(''), /sdk:team -- run/)
})

test('run prints the report and exits 0 on success', async () => {
  const { run, out } = setup()
  assert.equal(await run(['run', ID]), 0)
  assert.match(out.join(''), /REPORT/)
})

test('run exits 1 when the run did not finish cleanly', async () => {
  const { run } = setup({ execute: async () => ({ ...planned, status: 'failed', error: 'x' }) })
  assert.equal(await run(['run', ID]), 1)
})

test('a TeamError from the runner is reported, not thrown', async () => {
  const { TeamError } = await import('../src/teams/runner.ts')
  const { run, err } = setup({ plan: async () => { throw new TeamError(404, 'Unknown team: core') } })
  assert.equal(await run(['plan', 'core', 'g']), 1)
  assert.match(err.join(''), /Unknown team/)
})

test('usage errors exit 2', async () => {
  const { run } = setup()
  assert.equal(await run([]), 2)
  assert.equal(await run(['bogus']), 2)
  assert.equal(await run(['plan', 'core']), 2)
})

test('status shows one run and lists all runs', async () => {
  const { run, store, out } = setup()
  store.saveRun(planned)
  assert.equal(await run(['status', ID]), 0)
  assert.equal(await run(['status']), 0)
  assert.match(out.join(''), /pending/)
  assert.equal(await run(['status', '00000000-0000-4000-8000-000000000000']), 1)
})
