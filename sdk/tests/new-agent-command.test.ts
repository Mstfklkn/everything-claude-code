import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')
const command = fs.readFileSync(path.join(root, 'commands', 'new-agent.md'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

test('the command has the frontmatter description other commands use', () => {
  assert.match(command, /^---\ndescription: .{20,}\n---\n/)
})

test('it drives the generator through the real npm script', () => {
  assert.ok(pkg.scripts['sdk:agent'], 'package.json must define sdk:agent')
  assert.match(command, /npm run sdk:agent -- new/)
})

test('it previews first and writes only after the user confirms', () => {
  assert.match(command, /preview/i)
  assert.match(command, /--write/)
  assert.match(command, /confirm/i)
})

test('it keeps the dangerous options behind explicit user consent', () => {
  assert.match(command, /read-only/i)
  assert.match(command, /--allow-risky-tools/)
  assert.match(command, /--force/)
  assert.match(command, /never/i)
})

test('it passes specs through a JSON file instead of shell-quoted text', () => {
  assert.match(command, /--from/)
  assert.match(command, /\$ARGUMENTS/)
})
