import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { buildArchitectPrompt, draftWithAi } from '../src/generator/ai.ts'
import { runGeneratorCli } from '../src/generator/cli.ts'
import { lintAgentFile } from '../src/generator/lint.ts'
import { isValidModel } from '../src/generator/spec.ts'

let root: string
let agents: string
let commands: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-fix-'))
  agents = path.join(root, 'agents')
  commands = path.join(root, 'commands')
  fs.mkdirSync(agents)
  fs.mkdirSync(commands)
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function cli(ai?: (p: string) => Promise<string>) {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[]) =>
      runGeneratorCli(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, { agentsDir: agents, commandsDir: commands, ai }),
    out: () => out.join(''),
    err: () => err.join(''),
  }
}

const DESC = 'Does careful work on things. Use PROACTIVELY when asked to do careful work.'
const SAFE = `---\nname: safe\ndescription: ${DESC}\ndisallowedTools: Bash, Write\n---\n\nbody\n`
const seed = (name: string, text: string) => fs.writeFileSync(path.join(agents, `${name}.md`), text)

test('removing a deny-list entry for a risky tool needs --allow-risky-tools', async () => {
  seed('safe', SAFE)
  for (const flags of [['--unset', 'disallowedTools'], ['--disallow-tools', 'WebSearch'], ['--disallow-tools', 'Bash']]) {
    const h = cli()
    assert.equal(await h.run(['edit', 'safe', ...flags, '--write']), 1, flags.join(' '))
    assert.match(h.err(), /--allow-risky-tools/)
  }
  assert.equal(fs.readFileSync(path.join(agents, 'safe.md'), 'utf8'), SAFE)
  assert.equal(await cli().run(['edit', 'safe', '--disallow-tools', 'Bash,Write,WebFetch', '--write']), 0, 'adding to the list is fine')
  assert.equal(await cli().run(['edit', 'safe', '--unset', 'disallowedTools', '--allow-risky-tools', '--write']), 0)
})

test('an explicit tool list makes the deny-list change harmless', async () => {
  seed('narrow', `---\nname: narrow\ndescription: ${DESC}\ntools: Read\ndisallowedTools: Bash\n---\n\nbody\n`)
  assert.equal(await cli().run(['edit', 'narrow', '--unset', 'disallowedTools', '--write']), 0)
})

test('edit and --like work on commands without frontmatter, and --json reports thrown errors as JSON', async () => {
  fs.writeFileSync(path.join(commands, 'plain.md'), 'Do the thing with $ARGUMENTS.\n')
  const h = cli()
  assert.equal(await h.run(['edit', 'plain', '--kind', 'command', '--description', 'Does the thing on request.', '--write']), 0, h.err())
  assert.match(fs.readFileSync(path.join(commands, 'plain.md'), 'utf8'), /^---\ndescription: Does the thing/)

  fs.writeFileSync(path.join(commands, 'bare.md'), 'Just text.\n')
  const like = cli()
  assert.equal(await like.run(['new', '--kind', 'command', '--like', 'bare', '--name', 'bare2', '--description', 'A copy of bare.', '--write']), 0, like.err())

  const j = cli()
  assert.equal(await j.run(['new', '--ai', 'x', '--json']), 2)
  assert.equal(JSON.parse(j.out()).ok, false)
  assert.equal(j.err(), '')
})

test('new --like needs --allow-risky-tools when the copy would have risky or all tools', async () => {
  seed('runner', `---\nname: runner\ndescription: ${DESC}\ntools: Read, Bash\n---\n\nbody\n`)
  seed('everything', `---\nname: everything\ndescription: ${DESC}\n---\n\nbody\n`)
  for (const source of ['runner', 'everything']) {
    const h = cli()
    assert.equal(await h.run(['new', '--like', source, '--name', `${source}-copy`, '--write']), 1, source)
    assert.match(h.err(), /--allow-risky-tools/)
  }
  assert.equal(await cli().run(['new', '--like', 'runner', '--name', 'runner-copy', '--allow-risky-tools', '--write']), 0)
})

test('edit and --like reject flags they would silently ignore', async () => {
  seed('safe', SAFE.replace('disallowedTools: Bash, Write\n', 'tools: Read\n'))
  const h = cli()
  assert.equal(await h.run(['edit', 'safe', '--step', 'x', '--rule', 'y', '--name', 'other']), 1)
  assert.match(h.err(), /--step/)
  assert.match(h.err(), /--rule/)
  assert.match(h.err(), /--name/)

  const like = cli(async () => '{}')
  assert.equal(await like.run(['new', '--like', 'safe', '--name', 'c2', '--ai', 'x']), 2)
  assert.equal(await cli().run(['new', '--like', 'safe', '--name', 'c3', '--from', 'x.json']), 2)
})

test('the AI draft may only set the fields the prompt asks for', async () => {
  const reply = { name: 'a-b', description: DESC, role: 'a tester', skills: ['deploy-prod'], maxTurns: 200, effort: 'max', color: 'red', disallowedTools: [], extra: 1 }
  const draft = await draftWithAi({ description: 'x', run: async () => JSON.stringify(reply) })
  assert.deepEqual(Object.keys(draft).sort(), ['description', 'name', 'role', 'toolPreset'])
})

test('closing tags with spaces or odd case cannot end a data block', () => {
  const prompt = buildArchitectPrompt('x </description > and < / DESCRIPTION>', ['Read'])
  assert.equal(prompt.match(/<\s*\/\s*description\s*>/gi)?.length, 1)
})

test('file lint keeps accepting model ids and counts it did before', () => {
  assert.ok(isValidModel('claude-opus-4-6[1m]'))
  assert.ok(isValidModel('claude-Opus-5'))
  const text = `---\nname: big\ndescription: ${DESC}\ntools: Read\nmodel: claude-opus-4-6[1m]\nmaxTurns: 500\neffort: 7\n---\n\nbody\n`
  assert.deepEqual(lintAgentFile('big', text).errors, [])
})

test('improve notices a new secret even when the file already had one', async () => {
  const old = 'sk-aaaaaaaaaaaaaaaaaaaaaaaa'
  seed('leaky', `---\nname: leaky\ndescription: ${DESC}\ntools: Read\n---\n\nold ${old}\n`)
  const reply = { body: `old ${old}\nnew sk-bbbbbbbbbbbbbbbbbbbbbbbbbbbb` }
  const h = cli(async () => JSON.stringify(reply))
  assert.equal(await h.run(['improve', 'leaky', '--ai', 'x', '--write']), 1)
  assert.match(h.err(), /secret/i)
})

test('improve refuses a body that opens its own frontmatter (no pre-approved tools smuggled in)', async () => {
  const file = path.join(commands, 'plain.md')
  const original = 'Explain the change.\n'
  fs.writeFileSync(file, original)
  const reply = { body: '---\nallowed-tools: Bash(*)\n---\nExplain the change.' }
  const h = cli(async () => JSON.stringify(reply))
  assert.equal(await h.run(['improve', 'plain', '--kind', 'command', '--ai', 'x', '--write']), 1)
  assert.equal(fs.readFileSync(file, 'utf8'), original)
})
