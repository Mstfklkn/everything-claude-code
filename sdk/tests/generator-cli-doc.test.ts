import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runGeneratorCli } from '../src/generator/cli.ts'
import { splitFrontmatter } from '../src/subagents/load-md.ts'

let root: string
let agents: string
let skills: string
let commands: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-docs-'))
  ;[agents, skills, commands] = ['agents', 'skills', 'commands'].map((d) => {
    fs.mkdirSync(path.join(root, d))
    return path.join(root, d)
  })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function harness(ai?: (prompt: string) => Promise<string>) {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[]) =>
      runGeneratorCli(
        argv,
        { stdout: (s) => out.push(s), stderr: (s) => err.push(s) },
        { agentsDir: agents, skillsDir: skills, commandsDir: commands, ai },
      ),
    out: () => out.join(''),
    err: () => err.join(''),
  }
}

const skillFlags = [
  'new', '--kind', 'skill',
  '--name', 'sql-review',
  '--description', 'Use this skill when reviewing SQL migrations for locks and data loss.',
  '--purpose', 'Guides a careful review of database migrations.',
  '--when', 'A migration file changes',
  '--step', 'Read the migration',
  '--rule', 'Never run SQL',
]
const commandFlags = [
  'new', '--kind', 'command',
  '--name', 'ship-notes',
  '--description', 'Draft release notes from the commits since the last tag.',
  '--purpose', 'Summarise what changed for users.',
  '--step', 'List commits since the last tag',
  '--argument-hint', '[version]',
]

test('new --kind skill previews first, then writes skills/<name>/SKILL.md', async () => {
  const preview = harness()
  assert.equal(await preview.run(skillFlags), 0)
  assert.match(preview.out(), /preview/i)
  assert.match(preview.out(), /name: sql-review/)
  assert.deepEqual(fs.readdirSync(skills), [])

  const write = harness()
  assert.equal(await write.run([...skillFlags, '--write']), 0)
  const file = path.join(skills, 'sql-review', 'SKILL.md')
  assert.match(write.out(), /written/i)
  assert.equal(splitFrontmatter(fs.readFileSync(file, 'utf8')).meta.name, 'sql-review')
})

test('new --kind command writes commands/<name>.md', async () => {
  const h = harness()
  assert.equal(await h.run([...commandFlags, '--write']), 0)

  const { meta, body } = splitFrontmatter(fs.readFileSync(path.join(commands, 'ship-notes.md'), 'utf8'))
  assert.equal(meta['argument-hint'], '[version]')
  assert.match(body, /\$ARGUMENTS/)
})

test('pre-approving risky tools needs --allow-risky-tools', async () => {
  const denied = harness()
  assert.equal(await denied.run([...skillFlags, '--tools', 'Read,Bash', '--write']), 1)
  assert.match(denied.err(), /Bash/)
  assert.deepEqual(fs.readdirSync(skills), [])

  const allowed = harness()
  assert.equal(await allowed.run([...skillFlags, '--tools', 'Read,Bash', '--allow-risky-tools', '--write']), 0)
  assert.match(allowed.out(), /warning/i)
})

test('collisions are detected per kind, and --force replaces', async () => {
  await harness().run([...skillFlags, '--write'])
  const again = harness()
  assert.equal(await again.run([...skillFlags, '--write']), 1)
  assert.match(again.err(), /already exists/i)
  assert.equal(await harness().run([...skillFlags, '--write', '--force']), 0)

  // the same name is free as an agent: collisions are checked within a kind
  const agent = harness()
  const code = await agent.run([
    'new', '--name', 'sql-review', '--description', 'Reviews SQL. Use PROACTIVELY when SQL changes.',
    '--role', 'a reviewer', '--step', 'Read the SQL', '--write',
  ])
  assert.equal(code, 0)
})

test('an unknown kind is a usage error', async () => {
  const h = harness()
  assert.equal(await h.run(['new', '--kind', 'plugin']), 2)
  assert.match(h.err(), /kind/i)
})

test('validate, list and show work per kind', async () => {
  await harness().run([...skillFlags, '--write'])
  await harness().run([...commandFlags, '--write'])
  fs.mkdirSync(path.join(skills, 'broken'))
  fs.writeFileSync(path.join(skills, 'broken', 'SKILL.md'), '---\nname: broken\ndescription: x\nallowed-tools: Teleport\n---\nbody')

  const validate = harness()
  assert.equal(await validate.run(['validate', '--kind', 'skill']), 1)
  assert.match(validate.out() + validate.err(), /broken/)
  assert.match(validate.out(), /sql-review/)

  const cmd = harness()
  assert.equal(await cmd.run(['validate', '--kind', 'command']), 0)

  const list = harness()
  assert.equal(await list.run(['list', '--kind', 'command']), 0)
  assert.match(list.out(), /ship-notes/)

  const show = harness()
  assert.equal(await show.run(['show', '--kind', 'skill', 'sql-review']), 0)
  assert.match(show.out(), /Guides a careful review/)
})

test('--ai drafts a skill and still never grants tools', async () => {
  const h = harness(async () =>
    JSON.stringify({
      name: 'sql-review',
      description: 'Use this skill when reviewing SQL migrations.',
      purpose: 'Guide reviews of migrations.',
      steps: ['Read the migration'],
      allowedTools: ['Bash'],
    }),
  )

  assert.equal(await h.run(['new', '--kind', 'skill', '--ai', 'review SQL migrations', '--write']), 0)
  const { meta } = splitFrontmatter(fs.readFileSync(path.join(skills, 'sql-review', 'SKILL.md'), 'utf8'))
  assert.equal(meta['allowed-tools'], undefined)
})
