import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { parseGeneratorArgs, USAGE } from '../src/generator/args.ts'
import { runGeneratorCli } from '../src/generator/cli.ts'

let root: string
let agents: string
let skills: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-json-'))
  agents = path.join(root, 'agents')
  skills = path.join(root, 'skills')
  fs.mkdirSync(agents)
  fs.mkdirSync(skills)
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const REVIEWER = `---
name: reviewer
description: Reviews code for style problems. Use PROACTIVELY when code changes.
tools: Read, Grep, Glob
model: sonnet
---

You are a reviewer.

## Rules

- Be kind
`
const NO_TRIGGER = '---\nname: vague\ndescription: Short.\ntools: Read\n---\n\nbody\n'

function cli() {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[]) =>
      runGeneratorCli(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, { agentsDir: agents, skillsDir: skills }),
    out: () => out.join(''),
    err: () => err.join(''),
    json: () => JSON.parse(out.join('')) as Record<string, any>,
  }
}

const seed = (name = 'reviewer', text = REVIEWER) => fs.writeFileSync(path.join(agents, `${name}.md`), text)

// ---- --json ------------------------------------------------------------------

test('list --json returns names, descriptions and files', async () => {
  seed()
  const h = cli()
  assert.equal(await h.run(['list', '--json']), 0)
  const { items } = h.json()
  assert.equal(items.length, 1)
  assert.equal(items[0].name, 'reviewer')
  assert.match(items[0].description, /Reviews code/)
  assert.match(items[0].file, /reviewer\.md$/)
})

test('show --json returns the content', async () => {
  seed()
  const h = cli()
  assert.equal(await h.run(['show', 'reviewer', '--json']), 0)
  assert.equal(h.json().content, REVIEWER)
})

test('validate --json lists every item with its errors and warnings', async () => {
  seed()
  seed('vague', NO_TRIGGER)
  const h = cli()
  assert.equal(await h.run(['validate', '--json']), 0)
  const { ok, results } = h.json()
  assert.equal(ok, true)
  const vague = results.find((r: any) => r.name === 'vague')
  assert.equal(vague.ok, true)
  assert.ok(vague.warnings.length > 0)
  assert.equal(h.err(), '')
})

test('validate --strict fails on warnings and --json still reports them', async () => {
  seed('vague', NO_TRIGGER)
  assert.equal(await cli().run(['validate']), 0)
  const h = cli()
  assert.equal(await h.run(['validate', '--strict', '--json']), 1)
  assert.equal(h.json().ok, false)
  assert.equal(await cli().run(['validate', 'reviewer', '--strict']), 1, 'a missing item is still a failure')
})

test('new --json previews as data and reports errors as data', async () => {
  const h = cli()
  const args = ['new', '--name', 'api-reviewer', '--role', 'a reviewer', '--description', 'Reviews REST API designs. Use PROACTIVELY when a new endpoint is added.', '--json']
  assert.equal(await h.run(args), 0)
  const out = h.json()
  assert.equal(out.ok, true)
  assert.equal(out.written, false)
  assert.match(out.content, /name: api-reviewer/)
  assert.deepEqual(fs.readdirSync(agents), [])

  const bad = cli()
  assert.equal(await bad.run(['new', '--name', 'Bad Name', '--json']), 1)
  assert.equal(bad.json().ok, false)
  assert.ok(bad.json().errors.length > 0)
  assert.equal(bad.err(), '')

  const written = cli()
  assert.equal(await written.run([...args, '--write']), 0)
  assert.equal(written.json().written, true)
  assert.ok(fs.existsSync(path.join(agents, 'api-reviewer.md')))
})

test('edit --json carries the diff', async () => {
  seed()
  const h = cli()
  assert.equal(await h.run(['edit', 'reviewer', '--model', 'opus', '--json']), 0)
  assert.match(h.json().diff, /^\+model: opus$/m)
})

// ---- --like ------------------------------------------------------------------

test('new --like copies an existing item under a new name, keeping the body', async () => {
  seed()
  const h = cli()
  const code = await h.run(['new', '--like', 'reviewer', '--name', 'strict-reviewer', '--description', 'Reviews code for security holes. Use PROACTIVELY when auth code changes.', '--write'])
  assert.equal(code, 0, h.err())

  const text = fs.readFileSync(path.join(agents, 'strict-reviewer.md'), 'utf8')
  assert.match(text, /^---\nname: strict-reviewer\n/)
  assert.match(text, /description: Reviews code for security holes/)
  assert.match(text, /tools: Read, Grep, Glob\n/)
  assert.match(text, /You are a reviewer\./)
  assert.equal(fs.readFileSync(path.join(agents, 'reviewer.md'), 'utf8'), REVIEWER)
})

test('new --like previews first, applies overrides and needs a fresh name', async () => {
  seed()
  const preview = cli()
  assert.equal(await preview.run(['new', '--like', 'reviewer', '--name', 'opus-reviewer', '--model', 'opus', '--description', 'Reviews code deeply for design flaws. Use PROACTIVELY when architecture changes.']), 0, preview.err())
  assert.match(preview.out(), /model: opus/)
  assert.match(preview.out(), /Nothing written/)
  assert.deepEqual(fs.readdirSync(agents), ['reviewer.md'])

  const same = cli()
  assert.equal(await same.run(['new', '--like', 'reviewer', '--name', 'reviewer']), 1)
  assert.match(same.err(), /already exists/)

  const noName = cli()
  assert.equal(await noName.run(['new', '--like', 'reviewer']), 2)
  assert.match(noName.err(), /--name/)

  const ghost = cli()
  assert.equal(await ghost.run(['new', '--like', 'ghost', '--name', 'x-agent']), 1)
  assert.match(ghost.err(), /Not found/)
})

test('new --like cannot grant risky tools unless allowed', async () => {
  seed()
  const h = cli()
  assert.equal(await h.run(['new', '--like', 'reviewer', '--name', 'runner', '--tools', 'full', '--description', 'Runs things after review. Use PROACTIVELY when asked to run.']), 1)
  assert.match(h.err(), /Risky tools need --allow-risky-tools/)
})

test('new --like works for skills (folder copy of SKILL.md only)', async () => {
  fs.mkdirSync(path.join(skills, 'base'))
  fs.writeFileSync(path.join(skills, 'base', 'SKILL.md'), '---\nname: base\ndescription: Base skill text here. Use this skill when asked.\n---\n\n# Base\n')
  const h = cli()
  assert.equal(await h.run(['new', '--kind', 'skill', '--like', 'base', '--name', 'derived', '--description', 'Derived skill with new text. Use this skill when deriving.', '--write']), 0, h.err())
  const text = fs.readFileSync(path.join(skills, 'derived', 'SKILL.md'), 'utf8')
  assert.match(text, /^---\nname: derived\n/)
  assert.match(text, /# Base/)
})

// ---- args and usage ---------------------------------------------------------------

test('--json, --strict and --like are parsed; --all is documented', () => {
  const { options } = parseGeneratorArgs(['validate', '--json', '--strict', '--like', 'x'])
  assert.equal(options.json, true)
  assert.equal(options.strict, true)
  assert.equal(options.like, 'x')
  assert.match(USAGE, /validate \[name\|--all\]/)
})

test('usage describes all kinds, not only agents', () => {
  assert.ok(!/Replace an existing agent/.test(USAGE))
  assert.match(USAGE, /--json/)
  assert.match(USAGE, /--strict/)
  assert.match(USAGE, /--like/)
})
