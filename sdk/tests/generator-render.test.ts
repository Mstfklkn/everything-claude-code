import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderAgent } from '../src/generator/render.ts'
import { validateSpec } from '../src/generator/spec.ts'
import { parseAgentMarkdown } from '../src/subagents/load-md.ts'

function spec(extra: Record<string, unknown> = {}) {
  const result = validateSpec({
    name: 'api-reviewer',
    description: 'Reviews REST API designs. Use PROACTIVELY when a new endpoint is added.',
    role: 'a senior API design reviewer',
    responsibilities: ['Check resource naming', 'Check error formats'],
    process: ['Read the changed routes', 'Compare against conventions'],
    outputFormat: 'A prioritised list of findings with file:line.',
    rules: ['Never edit files', 'Cite evidence'],
    model: 'haiku',
    color: 'blue',
    ...extra,
  })
  if (!result.ok) throw new Error(result.errors.join('; '))
  return result.value
}

test('renders frontmatter and the standard sections', () => {
  const text = renderAgent(spec())

  assert.match(text, /^---\nname: api-reviewer\n/)
  assert.match(text, /\ntools: Read, Grep, Glob\n/)
  assert.match(text, /\nmodel: haiku\n/)
  assert.match(text, /\ncolor: blue\n/)
  assert.match(text, /You are a senior API design reviewer\./)
  for (const heading of ['## Your Role', '## Process', '## Output Format', '## Rules']) {
    assert.ok(text.includes(heading), heading)
  }
  assert.match(text, /1\. Read the changed routes\n2\. Compare against conventions/)
})

test('omits empty sections and the color line', () => {
  const text = renderAgent(spec({ responsibilities: [], process: [], outputFormat: undefined, rules: [], color: undefined }))

  assert.ok(!text.includes('## Process'))
  assert.ok(!text.includes('## Output Format'))
  assert.ok(!text.includes('color:'))
})

test('round-trips through the repo loader', () => {
  const original = spec()
  const { name, definition } = parseAgentMarkdown(renderAgent(original))

  assert.equal(name, original.name)
  assert.equal(definition.description, original.description)
  assert.deepEqual(definition.tools, [...original.tools])
  assert.equal(definition.model, 'haiku')
  assert.match(definition.prompt, /Check resource naming/)
})

test('descriptions with YAML-special characters are quoted and still round-trip', () => {
  for (const description of [
    'Reviews code: strictly. Use when asked.',
    'Handles "quoted" names and a backslash \\ in text',
    'Notes # not a comment, ok',
  ]) {
    const { definition } = parseAgentMarkdown(renderAgent(spec({ description })))
    assert.equal(definition.description, description)
  }
})

test('plain descriptions stay unquoted like the existing agents', () => {
  assert.match(renderAgent(spec()), /\ndescription: Reviews REST API designs\./)
})

test('body text cannot inject frontmatter', () => {
  const text = renderAgent(spec({ rules: ['---\ntools: Bash\n---'] }))
  const { definition } = parseAgentMarkdown(text)

  assert.deepEqual(definition.tools, ['Read', 'Grep', 'Glob'])
})

test('output ends with a single newline', () => {
  assert.match(renderAgent(spec()), /[^\n]\n$/)
})
