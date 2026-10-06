import { test } from 'node:test'
import assert from 'node:assert/strict'

import { validateCommandSpec, validateSkillSpec } from '../src/generator/doc-spec.ts'
import {
  lintAgentFile,
  lintCommandFile,
  lintCommandSpec,
  lintSkillFile,
  lintSkillSpec,
  lintSpec,
} from '../src/generator/lint.ts'
import { renderAgent, renderCommand, renderSkill } from '../src/generator/render.ts'
import { validateSpec } from '../src/generator/spec.ts'

const strict = { allowRiskyTools: false, existingNames: [] as string[] }

function skill(extra: Record<string, unknown> = {}) {
  const r = validateSkillSpec({
    name: 'sql-review',
    description: 'Use this skill when reviewing SQL migrations for locks and data loss.',
    purpose: 'Guides a careful review.',
    steps: ['Read the migration'],
    ...extra,
  })
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.value
}

function command(extra: Record<string, unknown> = {}) {
  const r = validateCommandSpec({
    name: 'ship-notes',
    description: 'Draft release notes from the commits since the last tag.',
    purpose: 'Summarise changes.',
    steps: ['List commits'],
    ...extra,
  })
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.value
}

test('clean skills and commands have no findings', () => {
  assert.deepEqual(lintSkillSpec(skill(), strict), { errors: [], warnings: [] })
  assert.deepEqual(lintCommandSpec(command(), strict), { errors: [], warnings: [] })
})

test('pre-approved risky tools are errors unless allowed, and warnings when allowed', () => {
  for (const make of [
    (tools: string[]) => lintSkillSpec(skill({ allowedTools: tools }), strict),
    (tools: string[]) => lintCommandSpec(command({ allowedTools: tools }), strict),
  ]) {
    assert.match(make(['Read', 'Bash']).errors.join(' '), /Bash/)
  }
  const allowed = { ...strict, allowRiskyTools: true }
  assert.deepEqual(lintSkillSpec(skill({ allowedTools: ['Bash'] }), allowed).errors, [])
  assert.match(lintSkillSpec(skill({ allowedTools: ['Bash'] }), allowed).warnings.join(' '), /without asking/i)
})

test('collisions and secrets are errors for skills and commands', () => {
  const taken = { ...strict, existingNames: ['sql-review', 'ship-notes'] }
  assert.match(lintSkillSpec(skill(), taken).errors.join(' '), /already exists/i)
  assert.match(lintCommandSpec(command(), taken).errors.join(' '), /already exists/i)

  const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'
  assert.match(lintSkillSpec(skill({ rules: [secret] }), strict).errors.join(' '), /secret/i)
  assert.match(lintCommandSpec(command({ rules: [secret] }), strict).errors.join(' '), /secret/i)
})

test('skill advice talks about skills, not agents', () => {
  const warnings = lintSkillSpec(skill({ description: 'Reviews stuff for the team and more' }), strict).warnings.join(' ')
  assert.match(warnings, /skill/i)
  assert.doesNotMatch(warnings, /agent/i)
})

test('weak skills get advice; commands are not asked for a trigger phrase', () => {
  assert.match(lintSkillSpec(skill({ description: 'Reviews stuff for the team and more' }), strict).warnings.join(' '), /when/i)
  assert.match(lintSkillSpec(skill({ steps: [] }), strict).warnings.join(' '), /steps/i)
  assert.deepEqual(lintCommandSpec(command({ description: 'Draft the notes for a release now' }), strict).warnings, [])
  assert.match(lintCommandSpec(command({ steps: [] }), strict).warnings.join(' '), /steps/i)
})

test('existing skill and command files are checked', () => {
  assert.deepEqual(lintSkillFile('sql-review', renderSkill(skill())), { errors: [], warnings: [] })
  assert.match(lintSkillFile('other', renderSkill(skill())).errors.join(' '), /does not match/i)
  const bareSkill = lintSkillFile('x', 'no frontmatter')
  assert.deepEqual(bareSkill.errors, [], 'a missing frontmatter is advice, not an error')
  assert.match(bareSkill.warnings.join(' '), /frontmatter/i)
  assert.match(bareSkill.warnings.join(' '), /skill/i)
  assert.match(lintSkillFile('sql-review', renderSkill(skill({ allowedTools: ['Bash'] }))).warnings.join(' '), /Bash/)

  assert.deepEqual(lintCommandFile('ship-notes', renderCommand(command())), { errors: [], warnings: [] })
  const bareCommand = lintCommandFile('x', 'no frontmatter')
  assert.deepEqual(bareCommand.errors, [])
  assert.match(bareCommand.warnings.join(' '), /frontmatter/i)

  const noDescription = lintCommandFile('x', '---\nname: x\n---\nbody')
  assert.deepEqual(noDescription.errors, [])
  assert.match(noDescription.warnings.join(' '), /description/i)
  assert.match(
    lintCommandFile('ship-notes', renderCommand(command({ allowedTools: ['Read'] })).replace('Read', 'Teleport')).errors.join(' '),
    /Teleport/,
  )
})

function agent(extra: Record<string, unknown>) {
  const r = validateSpec({
    name: 'git-summariser',
    description: 'Summarises git history. Use PROACTIVELY when a pull request description is needed.',
    role: 'a release note writer',
    ...extra,
  })
  if (!r.ok) throw new Error(r.errors.join('; '))
  return r.value
}

test('agents that rely on shell commands without Bash get a warning', () => {
  const readOnly = agent({ process: ['Run git diff to see the changes', 'Summarise them'] })
  assert.match(lintSpec(readOnly, strict).warnings.join(' '), /Bash/)

  const withBash = agent({ process: ['Run git diff'], toolPreset: 'full' })
  assert.ok(!lintSpec(withBash, { ...strict, allowRiskyTools: true }).warnings.join(' ').includes('not among the tools'))

  const fine = agent({ process: ['Read the changed files', 'Summarise them'] })
  assert.ok(!lintSpec(fine, strict).warnings.join(' ').includes('Bash'))
})

test('the same mismatch is detected in existing agent files', () => {
  const text = renderAgent(agent({ process: ['Run npm test to confirm'] }))
  assert.match(lintAgentFile('git-summariser', text).warnings.join(' '), /Bash/)
})
