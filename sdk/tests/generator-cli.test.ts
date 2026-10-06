import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runGeneratorCli } from '../src/generator/cli.ts'
import { parseGeneratorArgs } from '../src/generator/args.ts'
import { parseAgentMarkdown } from '../src/subagents/load-md.ts'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-cli-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

function harness(deps: { ai?: (prompt: string) => Promise<string> } = {}) {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[]) =>
      runGeneratorCli(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, { agentsDir: dir, ...deps }),
    out: () => out.join(''),
    err: () => err.join(''),
  }
}

const base = [
  'new',
  '--name', 'api-reviewer',
  '--description', 'Reviews REST API designs. Use PROACTIVELY when a new endpoint is added.',
  '--role', 'a senior API design reviewer',
]

test('new previews by default and writes nothing', async () => {
  const h = harness()
  const code = await h.run([...base, '--step', 'Read the routes', '--rule', 'Never edit files'])

  assert.equal(code, 0)
  assert.match(h.out(), /preview/i)
  assert.match(h.out(), /name: api-reviewer/)
  assert.match(h.out(), /--write/)
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('new --write saves a file the repo loader can read', async () => {
  const h = harness()
  const code = await h.run([...base, '--step', 'Read the routes', '--model', 'haiku', '--write'])

  assert.equal(code, 0)
  const file = path.join(dir, 'api-reviewer.md')
  assert.match(h.out(), /written/i)
  const { name, definition } = parseAgentMarkdown(fs.readFileSync(file, 'utf8'))
  assert.equal(name, 'api-reviewer')
  assert.equal(definition.model, 'haiku')
  assert.deepEqual(definition.tools, ['Read', 'Grep', 'Glob'])
})

test('risky tool presets need --allow-risky-tools', async () => {
  const denied = harness()
  assert.equal(await denied.run([...base, '--tools', 'full', '--write']), 1)
  assert.match(denied.err(), /Bash/)
  assert.deepEqual(fs.readdirSync(dir), [])

  const allowed = harness()
  assert.equal(await allowed.run([...base, '--tools', 'full', '--allow-risky-tools', '--write']), 0)
  assert.match(allowed.out(), /warning/i)
  assert.ok(fs.existsSync(path.join(dir, 'api-reviewer.md')))
})

test('existing agents are protected unless --force', async () => {
  assert.equal(await harness().run([...base, '--write']), 0)

  const again = harness()
  assert.equal(await again.run([...base, '--write']), 1)
  assert.match(again.err(), /already exists/i)

  assert.equal(await harness().run([...base, '--write', '--force']), 0)
})

test('validation errors are listed and exit 1', async () => {
  const h = harness()
  const code = await h.run(['new', '--name', 'Bad Name', '--description', 'x', '--role', ''])

  assert.equal(code, 1)
  assert.match(h.err(), /name/i)
  assert.match(h.err(), /role/i)
})

test('new --from reads a JSON spec', async () => {
  const file = path.join(dir, 'spec.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      name: 'json-agent',
      description: 'Does JSON things. Use PROACTIVELY when JSON is involved.',
      role: 'a JSON specialist',
    }),
  )
  fs.mkdirSync(path.join(dir, 'out'))
  const h = harness()

  const code = await runGeneratorCli(
    ['new', '--from', file, '--write', '--dir', path.join(dir, 'out')],
    { stdout: () => {}, stderr: (s) => h.err() + s },
    { agentsDir: dir },
  )

  assert.equal(code, 0)
  assert.ok(fs.existsSync(path.join(dir, 'out', 'json-agent.md')))
})

test('--ai drafts through the injected runner and still forces the chosen tools', async () => {
  const h = harness({
    ai: async () =>
      JSON.stringify({
        name: 'sql-reviewer',
        description: 'Reviews SQL migrations. Use PROACTIVELY when a migration file changes.',
        role: 'a database migration reviewer',
        process: ['Read the migration'],
        tools: ['Bash'],
      }),
  })

  const code = await h.run(['new', '--ai', 'review SQL migrations', '--write'])

  assert.equal(code, 0)
  const { definition } = parseAgentMarkdown(fs.readFileSync(path.join(dir, 'sql-reviewer.md'), 'utf8'))
  assert.deepEqual(definition.tools, ['Read', 'Grep', 'Glob'])
})

test('--ai output that fails validation is not written', async () => {
  const h = harness({ ai: async () => JSON.stringify({ name: '../evil', description: 'x', role: 'y' }) })

  assert.equal(await h.run(['new', '--ai', 'anything', '--write']), 1)
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('--ai without a configured runner explains itself', async () => {
  const h = harness()
  assert.equal(await h.run(['new', '--ai', 'anything']), 2)
  assert.match(h.err(), /AI/)
})

test('validate checks every agent file and exits 1 on errors', async () => {
  assert.equal(await harness().run([...base, '--write']), 0)
  fs.writeFileSync(path.join(dir, 'broken.md'), 'no frontmatter at all')

  const h = harness()
  const code = await h.run(['validate', '--all'])

  assert.equal(code, 1)
  assert.match(h.out() + h.err(), /broken/)
  assert.match(h.out(), /api-reviewer/)
})

test('validate on a single clean agent exits 0', async () => {
  await harness().run([...base, '--write'])
  const h = harness()
  assert.equal(await h.run(['validate', 'api-reviewer']), 0)
  assert.match(h.out(), /ok/i)
})

test('list and show', async () => {
  await harness().run([...base, '--write'])

  const list = harness()
  assert.equal(await list.run(['list']), 0)
  assert.match(list.out(), /api-reviewer/)
  assert.match(list.out(), /Read, Grep, Glob/)

  const show = harness()
  assert.equal(await show.run(['show', 'api-reviewer']), 0)
  assert.match(show.out(), /senior API design reviewer/)

  const missing = harness()
  assert.equal(await missing.run(['show', 'ghost']), 1)
})

test('usage errors exit 2 and help exits 0', async () => {
  for (const argv of [['bogus'], ['new', '--nope'], ['show']]) {
    const h = harness()
    assert.equal(await h.run(argv), 2, argv.join(' '))
  }
  const help = harness()
  assert.equal(await help.run(['--help']), 0)
  assert.match(help.out(), /Usage/)
  assert.equal(await harness().run([]), 0)
})

test('parseGeneratorArgs collects repeated flags', () => {
  const parsed = parseGeneratorArgs(['new', '--step', 'a', '--step', 'b', '--rule=c', '--responsibility', 'd'])
  assert.equal(parsed.command, 'new')
  assert.deepEqual(parsed.options.process, ['a', 'b'])
  assert.deepEqual(parsed.options.rules, ['c'])
  assert.deepEqual(parsed.options.responsibilities, ['d'])
})
