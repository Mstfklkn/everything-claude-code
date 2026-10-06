import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '../..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

const COMMANDS = [
  { file: 'new-agent.md', kind: 'agent' },
  { file: 'new-skill.md', kind: 'skill' },
  { file: 'new-command.md', kind: 'command' },
] as const

for (const { file, kind } of COMMANDS) {
  const command = fs.readFileSync(path.join(root, 'commands', file), 'utf8')
  const newCommand = kind === 'agent' ? 'new' : `new --kind ${kind}`

  test(`${file}: has the frontmatter description other commands use`, () => {
    assert.match(command, /^---\ndescription: .{20,}\n---\n/)
  })

  test(`${file}: drives the generator through the real npm script`, () => {
    assert.ok(pkg.scripts['sdk:agent'], 'package.json must define sdk:agent')
    assert.ok(command.includes(`npm run sdk:agent -- ${newCommand}`), `must run: ${newCommand}`)
  })

  test(`${file}: previews first and writes only after the user confirms`, () => {
    assert.match(command, /preview/i)
    assert.match(command, /--write/)
    assert.match(command, /confirm/i)
  })

  test(`${file}: keeps dangerous options behind explicit user consent`, () => {
    assert.match(command, /--allow-risky-tools/)
    assert.match(command, /--force/)
    assert.match(command, /never/i)
  })

  test(`${file}: passes specs through a JSON file instead of shell-quoted text`, () => {
    assert.match(command, /--from/)
    assert.match(command, /\$ARGUMENTS/)
  })
}
