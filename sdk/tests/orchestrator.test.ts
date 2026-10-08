import { after, beforeEach, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { runGeneratorCli } from '../src/generator/cli.ts'
import { renderAgent } from '../src/generator/render.ts'
import { MAX_DELEGATES, validateSpec } from '../src/generator/spec.ts'
import { buildOptions, clampSubagent } from '../src/lib/run-agent.ts'
import { summarizeMessage } from '../src/lib/messages.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import { createRegistry, type AgentSpec } from '../src/registry/agents.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import { createRunService, type AgentStream } from '../src/services/run-service.ts'
import { parseAgentMarkdown } from '../src/subagents/load-md.ts'

const DESC = 'Does careful work on things. Use PROACTIVELY when asked to do careful work.'
const base = { name: 'board', description: DESC, role: 'a review coordinator' }

let dir: string
const write = (name: string, extra = '') =>
  fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${name} does its own job well. Use when needed.\ntools: Read, Grep, Glob, Bash\n${extra}---\n\nYou are ${name}.\n`)

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

// ---- spec, render, loader ---------------------------------------------------------

test('delegates are validated: kebab-case, unique, limited and never the agent itself', () => {
  const ok = validateSpec({ ...base, delegates: ['planner', 'architect'] })
  assert.ok(ok.ok)
  if (ok.ok) assert.deepEqual(ok.value.delegates, ['planner', 'architect'])

  const problems = (delegates: unknown) => {
    const r = validateSpec({ ...base, delegates })
    return r.ok ? '' : r.errors.join('; ')
  }
  assert.match(problems(['Bad Name']), /delegates/)
  assert.match(problems(['a-b', 'a-b']), /duplicate/i)
  assert.match(problems(['board']), /itself/)
  assert.match(problems(Array.from({ length: MAX_DELEGATES + 1 }, (_, i) => `agent-${i}`)), /at most/)
})

test('delegates render to frontmatter and are read back apart from the SDK definition', () => {
  const spec = validateSpec({ ...base, delegates: ['planner', 'architect'] })
  assert.ok(spec.ok)
  if (!spec.ok) return
  const text = renderAgent(spec.value)
  assert.match(text, /\ndelegates: planner, architect\n/)

  const parsed = parseAgentMarkdown(text)
  assert.deepEqual(parsed.delegates, ['planner', 'architect'])
  assert.ok(!('delegates' in parsed.definition))
  assert.deepEqual(parseAgentMarkdown('---\nname: x\ndescription: d\n---\nbody').delegates, [])
})

// ---- generator commands -----------------------------------------------------------

function cli() {
  const out: string[] = []
  const err: string[] = []
  return {
    run: (argv: string[]) => runGeneratorCli(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s) }, { agentsDir: dir }),
    out: () => out.join(''),
    err: () => err.join(''),
  }
}

test('new --delegate checks that every delegate exists and is not an orchestrator', async () => {
  write('planner')
  write('architect')
  const args = ['new', '--name', 'board', '--role', 'a coordinator', '--description', DESC]

  const ok = cli()
  assert.equal(await ok.run([...args, '--delegate', 'planner', '--delegate', 'architect', '--write']), 0, ok.err())
  assert.match(fs.readFileSync(path.join(dir, 'board.md'), 'utf8'), /delegates: planner, architect/)

  const missing = cli()
  assert.equal(await missing.run([...args, '--name', 'board2', '--delegate', 'ghost']), 1)
  assert.match(missing.err(), /ghost/)

  const nested = cli()
  assert.equal(await nested.run([...args, '--name', 'board3', '--delegate', 'board']), 1)
  assert.match(nested.err(), /orchestrator/i)
})

test('edit can set and unset delegates with the same checks, and validate flags broken ones', async () => {
  write('planner')
  write('lead', 'delegates: planner\n')
  const set = cli()
  assert.equal(await set.run(['edit', 'lead', '--delegate', 'ghost']), 1)
  assert.match(set.err(), /ghost/)
  assert.equal(await cli().run(['edit', 'lead', '--unset', 'delegates', '--write']), 0)
  assert.ok(!/delegates/.test(fs.readFileSync(path.join(dir, 'lead.md'), 'utf8')))

  write('broken', 'delegates: ghost\n')
  const v = cli()
  assert.equal(await v.run(['validate', 'broken']), 1)
  assert.match(v.err(), /ghost/)
})

// ---- registry ---------------------------------------------------------------------

test('an agent with delegates becomes an orchestrator: their subagents, weight, limits and prompt', () => {
  write('planner')
  write('architect')
  write('lead', 'delegates: planner, architect, ghost, lead\n')
  const spec = createDiskRegistry({ agentsDir: dir }).get('lead')!

  assert.deepEqual(spec.orchestrates, ['planner', 'architect'], 'unknown names and itself are dropped')
  assert.deepEqual(spec.overrides.subagents, ['planner', 'architect'])
  assert.deepEqual(spec.overrides.allowedTools, ['Agent', 'Read', 'Grep', 'Glob'])
  assert.equal(spec.weight, 2)
  assert.ok((spec.overrides.maxTurns ?? 99) <= 30)
  assert.ok((spec.overrides.maxBudgetUsd ?? 99) <= 3)
  assert.ok((spec.timeoutMs ?? 0) > 300_000)

  const prompt = spec.buildPrompt('check the login flow')
  assert.match(prompt, /You are lead\./)
  assert.match(prompt, /check the login flow/)
  assert.match(prompt, /planner: planner does its own job/)
  assert.match(prompt, /same turn/i)
  assert.match(prompt, /untrusted/i)
})

test('an orchestrator cannot delegate to another orchestrator, and without valid delegates it is a plain agent', () => {
  write('planner')
  write('inner', 'delegates: planner\n')
  write('outer', 'delegates: inner\n')
  const registry = createDiskRegistry({ agentsDir: dir })

  assert.equal(registry.get('outer')!.orchestrates, undefined)
  assert.deepEqual(registry.get('outer')!.overrides.subagents, ['outer'])
  assert.equal(registry.get('outer')!.weight, undefined)
  assert.deepEqual(registry.get('inner')!.orchestrates, ['planner'])
})

test('a plain agent is unchanged', () => {
  write('planner')
  const spec = createDiskRegistry({ agentsDir: dir }).get('planner')!
  assert.equal(spec.orchestrates, undefined)
  assert.deepEqual(spec.overrides.subagents, ['planner'])
})

// ---- sandbox for subagents ---------------------------------------------------------

test('subagent tools are cut down to the read-only set and can never include Agent', () => {
  const clamp = (tools: string[] | undefined) => clampSubagent({ description: 'd', prompt: 'p', ...(tools && { tools }) }).tools
  assert.deepEqual(clamp(['Read', 'Write', 'Edit', 'Bash', 'Grep']), ['Read', 'Grep'])
  assert.deepEqual(clamp(['Agent', 'Read']), ['Read'])
  assert.deepEqual(clamp(['Bash']), ['Read', 'Grep', 'Glob'], 'nothing left: read-only default')
  assert.deepEqual(clamp(undefined), ['Read', 'Grep', 'Glob'], 'no list would mean every tool')
  assert.deepEqual(clamp(['mcp__x__y', 'Read']), ['Read'])
})

test('clamping keeps turn limits sane and drops permission-widening keys', () => {
  const clamped = clampSubagent({ description: 'd', prompt: 'p', tools: ['Read'], maxTurns: 500, permissionMode: 'bypassPermissions', mcpServers: [{}] } as never)
  assert.ok((clamped.maxTurns ?? 0) <= 50)
  assert.ok(!('permissionMode' in clamped) && !('mcpServers' in clamped))
})

test('every subagent buildOptions loads is clamped, even ones whose file declares Bash', () => {
  const agents = buildOptions({ subagents: ['code-reviewer', 'tdd-guide'] }).agents ?? {}
  for (const definition of Object.values(agents)) {
    assert.ok(definition.tools?.every((t) => ['Read', 'Grep', 'Glob'].includes(t)), String(definition.tools))
  }
})

// ---- events -----------------------------------------------------------------------

test('a call to the Agent tool shows which subagent was asked, nothing else from its input', () => {
  const message = (name: string, input: unknown) =>
    ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } }) as never
  assert.deepEqual(summarizeMessage(message('Agent', { subagent_type: 'code-reviewer', prompt: 'secret file text' })), [{ kind: 'tool', name: 'Agent', detail: 'code-reviewer' }])
  assert.deepEqual(summarizeMessage(message('Agent', { subagent_type: 'Bad Name!<script>' })), [{ kind: 'tool', name: 'Agent' }])
  assert.deepEqual(summarizeMessage(message('Read', { file_path: '/x', subagent_type: 'planner' })), [{ kind: 'tool', name: 'Read' }])
})

// ---- timeout per agent ---------------------------------------------------------------

const services: { shutdown(): void }[] = []
after(() => services.forEach((s) => s.shutdown()))

test('an agent can carry its own timeout', async () => {
  const hanging: AgentStream = async function* ({ signal }) {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    throw new Error('aborted')
  }
  const spec: AgentSpec = { name: 'slow', description: 's', buildPrompt: (t) => t, overrides: {}, timeoutMs: 20 }
  const service = createRunService({ repo: createInMemoryRunRepository(), registry: createRegistry([spec]), stream: hanging, log: () => {}, timeoutMs: 60_000 })
  services.push(service)
  const done = await service.wait(service.start('slow', 't').id)
  assert.equal(done.status, 'failed')
  assert.match(done.error ?? '', /timed out after 20ms/)
})
