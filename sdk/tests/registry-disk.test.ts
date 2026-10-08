import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import { BUILTIN_AGENTS, UNAVAILABLE_BUILTINS } from '../src/registry/builtin-agents.ts'

const md = (name: string, tools: string, description = `Does ${name} work.`) =>
  `---\nname: ${name}\ndescription: ${description}\n${tools ? `tools: ${tools}\n` : ''}model: sonnet\n---\n\nYou are ${name}.\n`

let dir: string
const write = (file: string, content: string) => fs.writeFileSync(path.join(dir, file), content)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'disk-registry-'))
  write('planner.md', md('planner', 'Read, Grep, Glob', 'Plans.'))
  write('code-reviewer.md', md('code-reviewer', 'Read, Grep, Glob, Bash'))
  write('tdd-guide.md', md('tdd-guide', 'Read, Write, Edit, Bash, Grep'))
  write('broken.md', 'no frontmatter here')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('lists every valid agent file, skips broken ones, then the built-ins', () => {
  const names = createDiskRegistry({ agentsDir: dir }).list().map((s) => s.name)
  assert.deepEqual(names, ['code-reviewer', 'planner', 'tdd-guide', 'builtin-explore', 'builtin-general-purpose', 'builtin-plan'])
})

test('a file added later shows up without restarting anything', () => {
  const registry = createDiskRegistry({ agentsDir: dir })
  assert.equal(registry.get('sql-reviewer'), undefined)
  write('sql-reviewer.md', md('sql-reviewer', 'Read, Grep'))
  assert.equal(registry.get('sql-reviewer')?.description, 'Does sql-reviewer work.')
})

test('files are parsed again only when the directory changed', () => {
  const registry = createDiskRegistry({ agentsDir: dir })
  const first = registry.get('planner')
  assert.equal(registry.get('planner'), first, 'an unchanged directory is served from the cache')

  write('planner.md', md('planner', 'Read, Grep, Glob', 'Plans, with a longer description now.'))
  assert.equal(registry.get('planner')?.description, 'Plans, with a longer description now.')

  fs.rmSync(path.join(dir, 'planner.md'))
  assert.equal(registry.get('planner'), undefined)
})

test('repo agents run the subagent of the same name and read-only', () => {
  const spec = createDiskRegistry({ agentsDir: dir }).get('tdd-guide')!
  assert.equal(spec.group, 'repo')
  assert.deepEqual(spec.overrides.subagents, ['tdd-guide'])
  assert.deepEqual(spec.overrides.allowedTools, ['Agent', 'Read', 'Grep', 'Glob'])
  assert.match(spec.buildPrompt('fix the tests'), /tdd-guide subagent.*fix the tests/)
})

test('agents that declare risky tools carry a note that they run read-only', () => {
  const registry = createDiskRegistry({ agentsDir: dir })
  assert.match(registry.get('tdd-guide')!.note ?? '', /Write, Edit, Bash/)
  assert.match(registry.get('tdd-guide')!.note ?? '', /salt okunur/)
  assert.match(registry.get('code-reviewer')!.note ?? '', /Bash/)
  assert.equal(registry.get('planner')!.note, undefined)
})

test('an agent without a tools line is flagged because it would inherit everything', () => {
  write('open.md', md('open', ''))
  assert.match(createDiskRegistry({ agentsDir: dir }).get('open')!.note ?? '', /tüm araçları devralırdı/)
})

test('planner and architect keep their curated prompts', () => {
  const planner = createDiskRegistry({ agentsDir: dir }).get('planner')!
  assert.match(planner.buildPrompt('x'), /produce an implementation plan for: x/)
})

test('built-in agents use Claude Code subagent types with no repo subagent', () => {
  const registry = createDiskRegistry({ agentsDir: dir })
  const explore = registry.get('builtin-explore')!
  assert.equal(explore.group, 'builtin')
  assert.deepEqual(explore.overrides.subagents, [])
  assert.match(explore.buildPrompt('find x'), /subagent_type "Explore".*find x/)
  assert.match(registry.get('builtin-plan')!.buildPrompt('p'), /subagent_type "Plan"/)
  assert.match(registry.get('builtin-general-purpose')!.buildPrompt('p'), /subagent_type "general-purpose"/)
})

test('a repo file cannot take over a built-in name', () => {
  write('builtin-explore.md', md('builtin-explore', 'Read'))
  const spec = createDiskRegistry({ agentsDir: dir }).get('builtin-explore')!
  assert.equal(spec.group, 'builtin')
})

test('no agent can ever get more than the read-only tools', () => {
  const allowed = ['Agent', 'Read', 'Grep', 'Glob']
  for (const spec of createDiskRegistry({ agentsDir: dir }).list()) {
    assert.ok(spec.overrides.allowedTools?.every((t) => allowed.includes(t)), spec.name)
  }
  assert.ok(BUILTIN_AGENTS.length === 3)
})

test('built-ins that cannot work in the sandbox are listed with a reason', () => {
  assert.deepEqual(UNAVAILABLE_BUILTINS.map((u) => u.name).sort(), ['claude-code-guide', 'statusline-setup', 'web-fetch'])
  assert.ok(UNAVAILABLE_BUILTINS.every((u) => u.reason.length > 10))
})

test('a missing directory still gives the built-ins', () => {
  const registry = createDiskRegistry({ agentsDir: path.join(dir, 'nope') })
  assert.deepEqual(registry.list().map((s) => s.name), ['builtin-explore', 'builtin-general-purpose', 'builtin-plan'])
})
