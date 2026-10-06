import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  parseAgentMarkdown,
  loadAgentDefinitions,
} from '../src/subagents/load-md.ts'

const SAMPLE = `---
name: planner
description: Expert planning specialist
tools: Read, Grep, Glob
model: opus
---

You are a planner.
`

test('parseAgentMarkdown maps frontmatter to an AgentDefinition', () => {
  const { name, definition } = parseAgentMarkdown(SAMPLE)

  assert.equal(name, 'planner')
  assert.equal(definition.description, 'Expert planning specialist')
  assert.deepEqual(definition.tools, ['Read', 'Grep', 'Glob'])
  assert.equal(definition.model, 'opus')
  assert.equal(definition.prompt, 'You are a planner.')
})

test('parseAgentMarkdown strips surrounding quotes from values', () => {
  const { definition } = parseAgentMarkdown('---\nname: "a"\ndescription: \'quoted text\'\n---\nbody')
  assert.equal(definition.description, 'quoted text')
})

test('parseAgentMarkdown leaves tools undefined when not declared', () => {
  const { definition } = parseAgentMarkdown(
    '---\nname: a\ndescription: d\n---\nbody',
  )

  assert.equal(definition.tools, undefined)
  assert.equal(definition.model, undefined)
})

test('parseAgentMarkdown throws without frontmatter', () => {
  assert.throws(() => parseAgentMarkdown('just text'), /frontmatter/i)
})

test('parseAgentMarkdown throws when name or description is missing', () => {
  assert.throws(
    () => parseAgentMarkdown('---\ndescription: d\n---\nbody'),
    /name/,
  )
  assert.throws(
    () => parseAgentMarkdown('---\nname: a\n---\nbody'),
    /description/,
  )
})

test('loadAgentDefinitions loads every .md file in a directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'))
  try {
    fs.writeFileSync(path.join(dir, 'planner.md'), SAMPLE)
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored')

    const defs = loadAgentDefinitions(dir)

    assert.deepEqual(Object.keys(defs), ['planner'])
    assert.equal(defs.planner.model, 'opus')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('loadAgentDefinitions loads the real repo agents', () => {
  const repoAgents = path.resolve(import.meta.dirname, '../../agents')
  const defs = loadAgentDefinitions(repoAgents)

  assert.ok('planner' in defs)
  assert.ok(defs.planner.prompt.length > 0)
})

test('loadAgentDefinitions throws for a missing directory', () => {
  assert.throws(() => loadAgentDefinitions('/nonexistent/agents-dir'), /not found/i)
})

test('parseAgentMarkdown unescapes double-quoted values', () => {
  const { definition } = parseAgentMarkdown('---\nname: a\ndescription: "say \\"hi\\" \\\\ ok"\n---\nbody')
  assert.equal(definition.description, 'say "hi" \\ ok')
})
