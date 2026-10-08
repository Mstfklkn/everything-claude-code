import { after, beforeEach, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  DEFAULT_PROJECT_SETTINGS,
  PROJECT_SETTING_LIMITS,
  parseProjectSettings,
  readProjectSettings,
  updateProjectSettings,
} from '../src/config/project-settings.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-settings-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))
const file = () => path.join(dir, 'project-settings.json')

test('a missing or empty file gives the defaults', () => {
  assert.deepEqual(readProjectSettings(file()), DEFAULT_PROJECT_SETTINGS)
  fs.writeFileSync(file(), '{}')
  assert.deepEqual(readProjectSettings(file()), DEFAULT_PROJECT_SETTINGS)
})

test('the defaults are the values the code used before the file existed', () => {
  assert.deepEqual(DEFAULT_PROJECT_SETTINGS.runs, { timeoutSeconds: 300, maxTurns: 20, maxBudgetUsd: 1 })
  assert.deepEqual(DEFAULT_PROJECT_SETTINGS.orchestrator, { timeoutSeconds: 600, maxTurns: 30, maxBudgetUsd: 3 })
  assert.deepEqual(DEFAULT_PROJECT_SETTINGS.generator, { draftModel: 'sonnet', draftBudgetUsd: 0.5 })
})

test('a file is merged over the defaults, and bad values fall back with a note instead of stopping the server', () => {
  const parsed = parseProjectSettings({ runs: { timeoutSeconds: 120, maxTurns: 'lots', maxBudgetUsd: 99 }, generator: { draftModel: 'gpt-4' }, extra: 1 })
  assert.equal(parsed.settings.runs.timeoutSeconds, 120)
  assert.equal(parsed.settings.runs.maxTurns, 20)
  assert.equal(parsed.settings.runs.maxBudgetUsd, 1)
  assert.equal(parsed.settings.generator.draftModel, 'sonnet')
  assert.equal(parsed.problems.length, 3)

  fs.writeFileSync(file(), '{ not json')
  assert.deepEqual(readProjectSettings(file()), DEFAULT_PROJECT_SETTINGS)
})

test('hard limits cannot be exceeded from the file', () => {
  for (const [key, [, max]] of Object.entries(PROJECT_SETTING_LIMITS)) {
    const [group, name] = key.split('.')
    const parsed = parseProjectSettings({ [group]: { [name]: max + 1 } })
    assert.equal((parsed.settings as any)[group][name], (DEFAULT_PROJECT_SETTINGS as any)[group][name], key)
  }
})

test('an update validates every change, keeps the rest and writes the file', () => {
  const ok = updateProjectSettings(file(), { runs: { timeoutSeconds: 90 }, generator: { draftModel: 'haiku' } })
  assert.ok(ok.ok)
  const saved = JSON.parse(fs.readFileSync(file(), 'utf8'))
  assert.equal(saved.runs.timeoutSeconds, 90)
  assert.equal(saved.runs.maxTurns, 20)
  assert.equal(saved.generator.draftModel, 'haiku')
  assert.equal(fs.statSync(file()).mode & 0o022, 0, 'not writable by group or others')
  assert.deepEqual(fs.readdirSync(dir), ['project-settings.json'], 'no temp file is left')

  const bad = updateProjectSettings(file(), { runs: { maxTurns: 0 }, orchestrator: { maxBudgetUsd: 500 }, generator: { draftModel: 'x y' }, unknown: {} } as never)
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.equal(bad.errors.length, 4)
  assert.equal(JSON.parse(fs.readFileSync(file(), 'utf8')).runs.timeoutSeconds, 90, 'nothing changed')
})

test('the registry applies the run limits to every agent and the orchestrator limits to orchestrators', () => {
  fs.mkdirSync(path.join(dir, 'agents'))
  const agent = (name: string, extra = '') => fs.writeFileSync(path.join(dir, 'agents', `${name}.md`), `---\nname: ${name}\ndescription: ${name} does a job.\ntools: Read\n${extra}---\n\nYou are ${name}.\n`)
  agent('planner')
  agent('lead', 'delegates: planner\n')
  const registry = createDiskRegistry({
    agentsDir: path.join(dir, 'agents'),
    settings: { ...DEFAULT_PROJECT_SETTINGS, runs: { timeoutSeconds: 120, maxTurns: 7, maxBudgetUsd: 0.4 }, orchestrator: { timeoutSeconds: 900, maxTurns: 11, maxBudgetUsd: 2 } },
  })
  assert.equal(registry.get('planner')!.overrides.maxTurns, 7)
  assert.equal(registry.get('planner')!.overrides.maxBudgetUsd, 0.4)
  assert.equal(registry.get('planner')!.timeoutMs, 120_000)
  assert.equal(registry.get('builtin-explore')!.overrides.maxTurns, 7)
  assert.equal(registry.get('lead')!.overrides.maxTurns, 11)
  assert.equal(registry.get('lead')!.overrides.maxBudgetUsd, 2)
  assert.equal(registry.get('lead')!.timeoutMs, 900_000)
})

after(() => undefined)
