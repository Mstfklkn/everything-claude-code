import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createItemStore, type GitInfo, type ItemStore } from '../src/manage/items.ts'
import { ApiError } from '../src/server/errors.ts'

const AGENT = `---
name: planner
description: Plans things. Use PROACTIVELY for plans.
tools: Read, Grep, Glob
model: opus
---

You are a planner.
`
const SKILL = `---
name: tdd-flow
description: Use this skill when writing tests first.
---

# TDD
`
const COMMAND = `---
description: Show the plan.
argument-hint: "[topic]"
---

# Plan
`

const git: GitInfo = { status: async () => 'clean', diff: async () => '' }

let root: string
let store: ItemStore

const write = (rel: string, content: string) => {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const status = async (promise: Promise<unknown>): Promise<number | string> =>
  promise.then(() => 'ok', (e: unknown) => (e instanceof ApiError ? e.statusCode : 'other'))

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-store-'))
  write('agents/planner.md', AGENT)
  write('skills/tdd-flow/SKILL.md', SKILL)
  write('commands/plan.md', COMMAND)
  store = createItemStore({ root, git })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

test('list returns every kind with its description', () => {
  const items = store.list()
  assert.deepEqual(items.map((i) => `${i.kind}:${i.name}`), ['agent:planner', 'skill:tdd-flow', 'command:plan'])
  assert.equal(items[0].description, 'Plans things. Use PROACTIVELY for plans.')
  assert.deepEqual(items[0].tools, ['Read', 'Grep', 'Glob'])
})

test('get returns fields, body, etag and lint results', async () => {
  const item = await store.get('agent', 'planner')
  assert.equal(item.fields.model, 'opus')
  assert.deepEqual(item.fields.tools, ['Read', 'Grep', 'Glob'])
  assert.equal(item.body, 'You are a planner.')
  assert.match(item.etag, /^[0-9a-f]{16}$/)
  assert.deepEqual(item.lint.errors, [])
  assert.equal(item.state, 'clean')
})

test('get for an unknown name or kind is a 404 and never touches the path', async () => {
  assert.equal(await status(store.get('agent', 'nope')), 404)
  assert.equal(await status(store.get('agent', '../../etc/passwd')), 404)
  assert.equal(await status(store.get('hook' as never, 'x')), 404)
})

test('save edits fields and body and writes the file', async () => {
  const before = await store.get('agent', 'planner')
  const saved = await store.save('agent', 'planner', {
    etag: before.etag,
    fields: { description: 'Plans carefully.', model: 'sonnet' },
    body: 'Changed body.',
  })
  assert.equal(saved.fields.model, 'sonnet')
  assert.match(read('agents/planner.md'), /^description: Plans carefully\.$/m)
  assert.match(read('agents/planner.md'), /^tools: Read, Grep, Glob$/m)
  assert.equal(saved.body, 'Changed body.')
  assert.notEqual(saved.etag, before.etag)
})

test('save with a stale etag is a 409 and changes nothing', async () => {
  const before = await store.get('agent', 'planner')
  write('agents/planner.md', AGENT.replace('opus', 'haiku'))
  assert.equal(await status(store.save('agent', 'planner', { etag: before.etag, fields: { model: 'sonnet' } })), 409)
  assert.match(read('agents/planner.md'), /model: haiku/)
})

test('save rejects unknown fields, bad types and bad values with 400', async () => {
  const { etag } = await store.get('agent', 'planner')
  for (const fields of [
    { name: 'evil' },
    { model: 5 },
    { tools: 'Read' },
    { description: 'a\nb' },
    { description: 'x'.repeat(1001) },
  ]) {
    assert.equal(await status(store.save('agent', 'planner', { etag, fields: fields as never })), 400, JSON.stringify(fields).slice(0, 40))
  }
  assert.equal(read('agents/planner.md'), AGENT)
})

test('save rejects an invalid result with 422 and a reason (unknown tool, unknown model)', async () => {
  const { etag } = await store.get('agent', 'planner')
  await assert.rejects(store.save('agent', 'planner', { etag, fields: { tools: ['Read', 'Teleport'] } }), /Unknown tool: Teleport/)
  await assert.rejects(store.save('agent', 'planner', { etag, fields: { model: 'gpt' } }), /model/i)
  assert.equal(read('agents/planner.md'), AGENT)
})

test('save rejects a body that contains a secret', async () => {
  const { etag } = await store.get('agent', 'planner')
  assert.equal(await status(store.save('agent', 'planner', { etag, body: 'key sk-abcdefghijklmnopqrstuvwxyz0123' })), 422)
})

test('granting a risky tool needs confirmation', async () => {
  const { etag } = await store.get('agent', 'planner')
  const edit = { etag, fields: { tools: ['Read', 'Bash'] } }
  assert.equal(await status(store.save('agent', 'planner', edit)), 422)
  assert.equal(read('agents/planner.md'), AGENT)
  const saved = await store.save('agent', 'planner', { ...edit, confirmRisky: true })
  assert.deepEqual(saved.fields.tools, ['Read', 'Bash'])
})

test('removing every tool (agent inherits all tools) needs confirmation', async () => {
  const { etag } = await store.get('agent', 'planner')
  assert.equal(await status(store.save('agent', 'planner', { etag, fields: { tools: [] } })), 422)
})

test('an unrelated edit to an agent that already has a risky tool needs no confirmation', async () => {
  write('agents/planner.md', AGENT.replace('Read, Grep, Glob', 'Read, Bash'))
  const { etag } = await store.get('agent', 'planner')
  await store.save('agent', 'planner', { etag, fields: { description: 'Still plans.' } })
})

test('risky allowed-tools on a skill or command need confirmation too, including patterns', async () => {
  const skill = await store.get('skill', 'tdd-flow')
  assert.equal(await status(store.save('skill', 'tdd-flow', { etag: skill.etag, fields: { 'allowed-tools': ['Bash(git:*)'] } })), 422)
  const cmd = await store.get('command', 'plan')
  const saved = await store.save('command', 'plan', { etag: cmd.etag, fields: { 'allowed-tools': ['Read'], model: 'haiku' } })
  assert.deepEqual(saved.fields['allowed-tools'], ['Read'])
})

test('existing lint errors do not block an unrelated edit, new ones do', async () => {
  write('agents/planner.md', AGENT.replace('model: opus', 'model: weird'))
  const { etag, lint } = await store.get('agent', 'planner')
  assert.ok(lint.errors.some((e) => /model/i.test(e)))
  const saved = await store.save('agent', 'planner', { etag, fields: { description: 'Edited.' } })
  assert.equal(saved.fields.description, 'Edited.')
})

test('a symlinked file is refused', async () => {
  fs.rmSync(path.join(root, 'commands/plan.md'))
  fs.writeFileSync(path.join(root, 'outside.md'), COMMAND)
  fs.symlinkSync(path.join(root, 'outside.md'), path.join(root, 'commands/plan.md'))
  const { etag } = await store.get('command', 'plan')
  await assert.rejects(store.save('command', 'plan', { etag, fields: { description: 'x y z' } }), /symlink/)
  assert.equal(read('outside.md'), COMMAND)
})

test('create writes a new read-only agent from a spec and ignores tools in the input', async () => {
  const item = await store.create('agent', {
    name: 'sql-reviewer',
    description: 'Reviews SQL migrations. Use PROACTIVELY when a migration file changes.',
    role: 'a senior database migration reviewer',
    process: ['Read the migration'],
    tools: ['Bash'],
    toolPreset: 'full',
  })
  assert.equal(item.name, 'sql-reviewer')
  assert.deepEqual(item.fields.tools, ['Read', 'Grep', 'Glob'])
  assert.match(read('agents/sql-reviewer.md'), /^name: sql-reviewer$/m)
})

test('create a skill and a command', async () => {
  const skill = await store.create('skill', { name: 'log-triage', purpose: 'Triage logs.', description: 'Use this skill when a log needs reading.', steps: ['Filter errors'] })
  assert.deepEqual(skill.fields['allowed-tools'], [])
  const cmd = await store.create('command', { name: 'ship-notes', purpose: 'Draft notes.', description: 'Draft release notes from commits.', steps: ['List commits'] })
  assert.equal(cmd.kind, 'command')
  assert.ok(fs.existsSync(path.join(root, 'skills/log-triage/SKILL.md')))
})

test('create refuses duplicates with 409 and invalid specs with 422', async () => {
  const spec = { name: 'planner', description: 'Plans things. Use PROACTIVELY for plans.', role: 'a planner', process: ['Plan'] }
  assert.equal(await status(store.create('agent', spec)), 409)
  assert.equal(await status(store.create('agent', { name: '../evil', description: 'x', role: 'y' })), 422)
})

test('diff and state come from the git helper', async () => {
  const fake: GitInfo = { status: async () => 'modified', diff: async () => '+ changed' }
  const s = createItemStore({ root, git: fake })
  assert.equal((await s.get('agent', 'planner')).state, 'modified')
  assert.equal(await s.diff('agent', 'planner'), '+ changed')
})

test('a failing git helper degrades to an unknown state', async () => {
  const broken: GitInfo = { status: async () => { throw new Error('no git') }, diff: async () => { throw new Error('no git') } }
  const s = createItemStore({ root, git: broken })
  assert.equal((await s.get('agent', 'planner')).state, 'unknown')
  assert.equal(await s.diff('agent', 'planner'), '')
})

// ---- graph editing: delegates and skills -------------------------------------------

const agentFile = (name: string, extra = '') => `---\nname: ${name}\ndescription: ${name} does its job. Use when asked.\ntools: Read, Grep\n${extra}---\n\nYou are ${name}.\n`
const edit = async (name: string, fields: Record<string, string[]>) => {
  const { etag } = await store.get('agent', name)
  return store.save('agent', name, { etag, fields })
}

test('list shows the skills of an agent', () => {
  write('agents/scout.md', agentFile('scout', 'skills: tdd-flow\n'))
  assert.deepEqual(store.list().find((i) => i.name === 'scout')?.skills, ['tdd-flow'])
  assert.equal(store.list().find((i) => i.name === 'planner')?.skills, undefined)
})

test('an agent may delegate to a built-in subagent', async () => {
  write('agents/board.md', agentFile('board'))
  const saved = await edit('board', { delegates: ['planner', 'builtin-explore'] })
  assert.deepEqual(saved.fields.delegates, ['planner', 'builtin-explore'])
})

test('a skill that does not exist is refused, one that exists is saved', async () => {
  write('agents/scout.md', agentFile('scout'))
  assert.equal(await status(edit('scout', { skills: ['no-such-skill'] })), 422)
  const saved = await edit('scout', { skills: ['tdd-flow'] })
  assert.deepEqual(saved.fields.skills, ['tdd-flow'])
})

test('a skill problem that was already there does not block an unrelated edit', async () => {
  write('agents/scout.md', agentFile('scout', 'skills: gone-skill\n'))
  assert.equal(await status(edit('scout', { tools: ['Read'] })), 'ok')
})

test('an agent that another agent delegates to cannot become an orchestrator', async () => {
  write('agents/board.md', agentFile('board', 'delegates: planner\n'))
  write('agents/helper.md', agentFile('helper'))
  assert.equal(await status(edit('planner', { delegates: ['helper'] })), 422)
  assert.equal(await status(edit('helper', { delegates: ['planner'] })), 'ok', 'a leaf can be called by several orchestrators')
})
