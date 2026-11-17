import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { writeSkillFile } from '../src/generator/write.ts'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-write-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('creates <dir>/<name>/SKILL.md and returns its path', () => {
  const file = writeSkillFile({ dir, name: 'my-skill', content: 'hello\n', force: false })

  assert.equal(file, path.join(dir, 'my-skill', 'SKILL.md'))
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello\n')
})

test('refuses to overwrite SKILL.md without force, replaces it with force', () => {
  writeSkillFile({ dir, name: 'a', content: 'one', force: false })

  assert.throws(() => writeSkillFile({ dir, name: 'a', content: 'two', force: false }), /already exists/i)
  assert.equal(fs.readFileSync(path.join(dir, 'a', 'SKILL.md'), 'utf8'), 'one')

  writeSkillFile({ dir, name: 'a', content: 'two', force: true })
  assert.equal(fs.readFileSync(path.join(dir, 'a', 'SKILL.md'), 'utf8'), 'two')
  assert.deepEqual(fs.readdirSync(path.join(dir, 'a')), ['SKILL.md'])
})

test('an existing skill folder without SKILL.md is filled in, other files are kept', () => {
  fs.mkdirSync(path.join(dir, 'a'))
  fs.writeFileSync(path.join(dir, 'a', 'notes.txt'), 'keep me')

  writeSkillFile({ dir, name: 'a', content: 'x', force: false })

  assert.deepEqual(fs.readdirSync(path.join(dir, 'a')).sort(), ['SKILL.md', 'notes.txt'])
})

test('rejects unsafe names without creating anything', () => {
  for (const name of ['../evil', 'a/b', '..', '', '.hidden']) {
    assert.throws(() => writeSkillFile({ dir, name, content: 'x', force: false }), /name/i, name)
  }
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('refuses a symlinked skill folder', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'))
  try {
    fs.symlinkSync(outside, path.join(dir, 'linked'))
    assert.throws(() => writeSkillFile({ dir, name: 'linked', content: 'x', force: true }), /symlink/i)
    assert.deepEqual(fs.readdirSync(outside), [])
  } finally {
    fs.rmSync(outside, { recursive: true, force: true })
  }
})

test('fails clearly when the skills directory does not exist', () => {
  assert.throws(
    () => writeSkillFile({ dir: path.join(dir, 'missing'), name: 'a', content: 'x', force: false }),
    /directory/i,
  )
})
