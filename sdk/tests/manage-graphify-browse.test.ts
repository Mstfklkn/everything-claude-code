import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { browseFolder } from '../src/manage/graphify/browse.ts'
import { ApiError } from '../src/server/errors.ts'

let repo = ''
let outside = ''
const none = () => false
const names = (result: ReturnType<typeof browseFolder>) => result.entries.map((entry) => entry.name)

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-browse-')))
  for (const dir of ['sdk/src/manage', 'sdk/tests', 'agents', 'docs', 'node_modules/x', '.git/objects', '.claude']) fs.mkdirSync(path.join(repo, dir), { recursive: true })
  fs.writeFileSync(path.join(repo, 'README.md'), 'x')
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-browse-out-'))
})
afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
})

test('the repository lists its folders only: no files, no hidden folders, no node_modules', () => {
  const result = browseFolder(repo, '', none)
  assert.deepEqual(names(result), ['agents', 'docs', 'sdk'])
  assert.equal(result.path, '')
  assert.equal(result.parent, null)
  assert.equal(result.truncated, false)
})

test('a folder shows its children, whether they have children, and the way back', () => {
  const sdk = browseFolder(repo, 'sdk', none)
  assert.deepEqual(sdk.entries.map((e) => [e.name, e.path, e.hasChildren]), [['src', 'sdk/src', true], ['tests', 'sdk/tests', false]])
  assert.equal(sdk.parent, '')
  assert.equal(browseFolder(repo, 'sdk/src', none).parent, 'sdk')
})

test('allowed folders and the ones below them are marked', () => {
  const covers = (relative: string) => relative === 'sdk' || relative.startsWith('sdk/')
  assert.deepEqual(browseFolder(repo, '', covers).entries.map((e) => [e.name, e.allowed]), [['agents', false], ['docs', false], ['sdk', true]])
  assert.equal(browseFolder(repo, 'sdk', covers).entries.every((e) => e.allowed), true)
})

test('paths that leave the repository or enter .git and node_modules are refused', () => {
  fs.symlinkSync(outside, path.join(repo, 'escape'))
  for (const bad of ['/etc', '../x', 'sdk/../..', '.git', '.GIT/objects', 'node_modules', 'README.md', 'nope', 'escape', 'a\0b']) {
    assert.throws(() => browseFolder(repo, bad, none), (error: unknown) => error instanceof ApiError && error.statusCode === 400, bad)
  }
})

test('a link that points out of the repository is not listed, one that stays inside is', () => {
  fs.symlinkSync(outside, path.join(repo, 'escape'))
  fs.symlinkSync(path.join(repo, 'docs'), path.join(repo, 'alias'))
  const result = browseFolder(repo, '', none)
  assert.equal(names(result).includes('escape'), false)
  assert.deepEqual(result.entries.find((e) => e.name === 'alias')?.path, 'docs')
})

test('a folder with more than 500 folders is cut and says so', () => {
  for (let i = 0; i < 510; i++) fs.mkdirSync(path.join(repo, 'docs', `d${String(i).padStart(3, '0')}`))
  const result = browseFolder(repo, 'docs', none)
  assert.equal(result.entries.length, 500)
  assert.equal(result.truncated, true)
})

test('a hidden folder cannot be opened by naming it, and the way back (..) is refused', () => {
  for (const bad of ['.claude', '.github', 'sdk/.cache', '..', 'sdk/..']) {
    assert.throws(() => browseFolder(repo, bad, none), (error: unknown) => error instanceof ApiError && error.statusCode === 400, bad)
  }
})
