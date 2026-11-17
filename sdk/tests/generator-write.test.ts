import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { writeAgentFile } from '../src/generator/write.ts'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-write-'))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('writes <name>.md inside the directory and returns its path', () => {
  const file = writeAgentFile({ dir, name: 'my-agent', content: 'hello\n', force: false })

  assert.equal(file, path.join(dir, 'my-agent.md'))
  assert.equal(fs.readFileSync(file, 'utf8'), 'hello\n')
})

test('refuses to overwrite without force and leaves the file untouched', () => {
  writeAgentFile({ dir, name: 'a', content: 'one', force: false })

  assert.throws(() => writeAgentFile({ dir, name: 'a', content: 'two', force: false }), /already exists/i)
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'one')
})

test('force replaces the file and leaves no temporary files behind', () => {
  writeAgentFile({ dir, name: 'a', content: 'one', force: false })
  writeAgentFile({ dir, name: 'a', content: 'two', force: true })

  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'two')
  assert.deepEqual(fs.readdirSync(dir), ['a.md'])
})

test('rejects names that could escape the directory', () => {
  for (const name of ['../evil', 'a/b', '..', '', '.hidden', 'a\\b']) {
    assert.throws(() => writeAgentFile({ dir, name, content: 'x', force: false }), /name/i, name)
  }
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('refuses to write through a symlinked target', () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'))
  try {
    fs.symlinkSync(path.join(outside, 'target.md'), path.join(dir, 'link.md'))
    assert.throws(() => writeAgentFile({ dir, name: 'link', content: 'x', force: true }), /symlink/i)
    assert.deepEqual(fs.readdirSync(outside), [])
  } finally {
    fs.rmSync(outside, { recursive: true, force: true })
  }
})

test('fails clearly when the directory does not exist', () => {
  assert.throws(
    () => writeAgentFile({ dir: path.join(dir, 'missing'), name: 'a', content: 'x', force: false }),
    /directory/i,
  )
})
