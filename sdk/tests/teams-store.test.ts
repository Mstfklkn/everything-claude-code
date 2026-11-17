import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createTeamStore } from '../src/teams/store.ts'
import type { Team, TeamRun } from '../src/teams/types.ts'

const team: Team = { name: 'core', description: 'd', leader: 'project-manager', members: ['architect'] }
const run = (id: string): TeamRun => ({ id, team: 'core', goal: 'g', status: 'planned', createdAt: 1, updatedAt: 1, tasks: [] })

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'teams-'))
  const teamsDir = path.join(root, 'teams')
  const runsDir = path.join(root, 'runs')
  return { root, store: createTeamStore({ teamsDir, runsDir }), teamsDir, runsDir }
}

const ID = '123e4567-e89b-42d3-a456-426614174000'

test('a saved team can be read back and listed', () => {
  const { store } = setup()
  store.saveTeam(team, { force: false })
  assert.deepEqual(store.getTeam('core'), team)
  assert.deepEqual(store.listTeams().map((t) => t.name), ['core'])
})

test('saving over an existing team needs force', () => {
  const { store } = setup()
  store.saveTeam(team, { force: false })
  assert.throws(() => store.saveTeam(team, { force: false }), /already exists/)
  store.saveTeam({ ...team, description: 'new' }, { force: true })
  assert.equal(store.getTeam('core')?.description, 'new')
})

test('unsafe team names are refused', () => {
  const { store } = setup()
  assert.throws(() => store.saveTeam({ ...team, name: '../evil' }, { force: false }), /Invalid/)
  assert.equal(store.getTeam('../evil'), undefined)
})

test('a team needs members, and a leader that is not a member', () => {
  const { store } = setup()
  assert.throws(() => store.saveTeam({ ...team, members: [] }, { force: false }))
  assert.throws(() => store.saveTeam({ ...team, members: ['project-manager'] }, { force: false }), /leader/)
  assert.throws(() => store.saveTeam({ ...team, members: ['a', 'a'] }, { force: false }), /duplicate/i)
})

test('a broken team file is ignored in the list and unreadable by name', () => {
  const { store, teamsDir } = setup()
  store.saveTeam(team, { force: false })
  fs.writeFileSync(path.join(teamsDir, 'bad.json'), '{nope')
  assert.deepEqual(store.listTeams().map((t) => t.name), ['core'])
  assert.equal(store.getTeam('bad'), undefined)
})

test('runs are saved, read back and listed newest first', () => {
  const { store } = setup()
  const other = '223e4567-e89b-42d3-a456-426614174000'
  store.saveRun({ ...run(ID), updatedAt: 1 })
  store.saveRun({ ...run(other), updatedAt: 5 })
  assert.equal(store.getRun(ID)?.goal, 'g')
  assert.deepEqual(store.listRuns().map((r) => r.id), [other, ID])
})

test('run ids that are not uuids are refused', () => {
  const { store } = setup()
  assert.throws(() => store.saveRun(run('../x')), /Invalid/)
  assert.equal(store.getRun('../x'), undefined)
})

test('writing through a symlink is refused', () => {
  const { store, runsDir, root } = setup()
  store.saveRun(run(ID))
  const target = path.join(root, 'victim.json')
  fs.writeFileSync(target, 'keep')
  fs.rmSync(path.join(runsDir, `${ID}.json`))
  fs.symlinkSync(target, path.join(runsDir, `${ID}.json`))
  assert.throws(() => store.saveRun(run(ID)), /symlink/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep')
})

test('a run file with malformed tasks is not returned', () => {
  const { store, runsDir } = setup()
  store.saveRun(run(ID))
  fs.writeFileSync(path.join(runsDir, `${ID}.json`), JSON.stringify({ ...run(ID), tasks: [{}] }))
  assert.equal(store.getRun(ID), undefined)
})

test('a run can only be claimed once at a time', () => {
  const { store } = setup()
  const release = store.claimRun(ID)
  assert.throws(() => store.claimRun(ID), /already/)
  release()
  store.claimRun(ID)()
})

test('a symlinked runs directory is refused', () => {
  const { root } = setup()
  const real = path.join(root, 'real')
  fs.mkdirSync(real)
  fs.symlinkSync(real, path.join(root, 'link'))
  const store = createTeamStore({ teamsDir: path.join(root, 't2'), runsDir: path.join(root, 'link') })
  assert.throws(() => store.saveRun(run(ID)), /symlink/)
})
