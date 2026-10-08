import { test } from 'node:test'
import assert from 'node:assert/strict'

import { lintAgentFile, lintSpec, newSecrets } from '../src/generator/lint.ts'
import { renderAgent } from '../src/generator/render.ts'
import { validateSpec } from '../src/generator/spec.ts'

function spec(extra: Record<string, unknown> = {}) {
  const result = validateSpec({
    name: 'api-reviewer',
    description: 'Reviews REST API designs. Use PROACTIVELY when a new endpoint is added.',
    role: 'a senior API design reviewer',
    process: ['Read the routes'],
    ...extra,
  })
  if (!result.ok) throw new Error(result.errors.join('; '))
  return result.value
}

const strict = { allowRiskyTools: false, existingNames: [] as string[] }

test('a clean read-only spec has no errors or warnings', () => {
  const report = lintSpec(spec(), strict)
  assert.deepEqual(report, { errors: [], warnings: [] })
})

test('risky tools are errors unless explicitly allowed', () => {
  for (const tool of ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch']) {
    const risky = spec({ tools: ['Read', tool] })
    assert.match(lintSpec(risky, strict).errors.join(' '), new RegExp(tool))
    assert.deepEqual(lintSpec(risky, { ...strict, allowRiskyTools: true }).errors, [])
  }
})

test('allowed risky tools still produce a warning', () => {
  const report = lintSpec(spec({ toolPreset: 'full' }), { ...strict, allowRiskyTools: true })
  assert.match(report.warnings.join(' '), /Bash/)
})

test('name collisions are errors', () => {
  const report = lintSpec(spec(), { ...strict, existingNames: ['api-reviewer'] })
  assert.match(report.errors.join(' '), /already exists/i)
})

test('secret-looking text is an error', () => {
  for (const secret of ['sk-ant-api03-abcdefghijklmnopqrstuv', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'AKIAABCDEFGHIJKLMNOP', '-----BEGIN PRIVATE KEY-----']) {
    const report = lintSpec(spec({ rules: [`Use ${secret} for access`] }), strict)
    assert.match(report.errors.join(' '), /secret/i, secret)
  }
})

const MORE_SECRETS = [
  'sk_live_abcdefghijklmnopqrstuvwx',
  'github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789',
  'AIzaSyA1234567890abcdefghijklmnopqrstuv',
  'ASIAABCDEFGHIJKLMNOP',
  'glpat-abcdefghij1234567890',
  'npm_abcdefghijklmnopqrstuvwxyz0123456789',
  'https://x.example/mcp?api_key=Ab3dEf6hIj9kLm2nOp5qRs8t',
  'token=a1b2c3d4e5f6a7b8c9d0e1f2',
  'API_KEY=Ab3dEf6hIj9kLm2nOp5qRs8t',
  'PASSWORD=Abcdef1234567890xyzQ',
]

test('more provider keys and key=value secrets are found', () => {
  for (const secret of MORE_SECRETS) {
    assert.equal(newSecrets('', `value ${secret}`), true, secret)
    assert.match(lintSpec(spec({ rules: [`Use ${secret} for access`] }), strict).errors.join(' '), /secret/i, secret)
  }
})

test('placeholders and prose are not secrets', () => {
  for (const text of ['api_key=${API_KEY}', 'token=<your-token>', 'set the password= field', 'secret=changeme', 'sig=abcdefghijklmnopqrstuvwxyz']) {
    assert.equal(newSecrets('', text), false, text)
  }
})

test('weak descriptions and prompts produce warnings', () => {
  assert.match(lintSpec(spec({ description: 'Reviews stuff for the team' }), strict).warnings.join(' '), /when/i)
  assert.match(lintSpec(spec({ description: 'Short one' }), strict).warnings.join(' '), /short/i)
  assert.match(lintSpec(spec({ process: [] }), strict).warnings.join(' '), /process/i)
})

test('lintAgentFile checks existing files', () => {
  const good = renderAgent(spec())
  assert.deepEqual(lintAgentFile('api-reviewer', good), { errors: [], warnings: [] })

  assert.match(lintAgentFile('other-name', good).errors.join(' '), /does not match/i)
  assert.match(lintAgentFile('x', 'no frontmatter').errors.join(' '), /frontmatter/i)
  assert.match(lintAgentFile('x', good.replace('tools: Read, Grep, Glob', 'tools: Read, Teleport')).errors.join(' '), /Teleport/)
  assert.match(lintAgentFile('api-reviewer', good.replace('model: sonnet', 'model: gpt')).errors.join(' '), /model/i)
})

test('lintAgentFile reports risky tools as warnings, not errors', () => {
  const text = renderAgent(spec({ toolPreset: 'full' }))
  const report = lintAgentFile('api-reviewer', text)
  assert.deepEqual(report.errors, [])
  assert.match(report.warnings.join(' '), /Bash/)
})
