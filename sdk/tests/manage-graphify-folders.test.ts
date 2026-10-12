import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { createFolderStore, type FolderStore } from '../src/manage/graphify/folders.ts'
import { ApiError } from '../src/server/errors.ts'

let repo = ''
let file = ''
let outside = ''

const store = (defaults: readonly string[] = ['sdk', 'agents']): FolderStore => createFolderStore({ repoRoot: repo, file, defaults })
const refuses = (fn: () => unknown): void => assert.throws(fn, (error: unknown) => error instanceof ApiError && error.statusCode === 400)

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-folders-')))
  file = path.join(repo, 'git_repo', 'graphify-folders.json')
  for (const dir of ['sdk/src', 'agents', 'docs', 'node_modules', '.git', '.claude']) fs.mkdirSync(path.join(repo, dir), { recursive: true })
  fs.writeFileSync(path.join(repo, 'README.md'), 'x')
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-folders-out-'))
})
afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
  fs.rmSync(outside, { recursive: true, force: true })
})

test('without a saved file the defaults apply, minus folders that do not exist', () => {
  assert.deepEqual(store(['sdk', 'agents', 'missing']).list(), ['sdk', 'agents'])
})

test('save keeps a checked, normalized, de-duplicated list and list reads it back', () => {
  const s = store()
  assert.deepEqual(s.save(['docs', './sdk/src/', 'docs', 'sdk\\src']), ['docs', 'sdk/src'])
  assert.deepEqual(store().list(), ['docs', 'sdk/src'], 'a new store reads the saved file')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
})

test('save refuses anything that is not a folder inside the repository', () => {
  const s = store()
  fs.symlinkSync(outside, path.join(repo, 'escape'))
  for (const bad of ['.', '', '/etc', '../x', 'README.md', 'nope', '.git', '.GIT', 'node_modules', 'escape', 42, null, 'a\0b']) refuses(() => s.save([bad]))
  refuses(() => s.save('sdk'))
  refuses(() => s.save(Array.from({ length: 60 }, () => 'sdk')))
  assert.deepEqual(s.list(), ['sdk', 'agents'], 'a refused save changes nothing')
})

test('an empty list is allowed and means no folder may be analysed', () => {
  const s = store()
  assert.deepEqual(s.save([]), [])
  assert.deepEqual(s.list(), [])
})

test('a broken or tampered file falls back to the defaults, and entries that left the repository are dropped', () => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '{not json')
  assert.deepEqual(store().list(), ['sdk', 'agents'])
  fs.writeFileSync(file, JSON.stringify({ folders: ['docs', '../../etc', '/etc', 7, 'gone'] }))
  assert.deepEqual(store().list(), ['docs'])
})

test('suggestions are the visible top-level folders, without hidden, forbidden or already allowed ones', () => {
  fs.mkdirSync(path.join(repo, 'git_repo'), { recursive: true })
  assert.deepEqual(store(['sdk']).suggestions(), ['agents', 'docs', 'git_repo'])
})

test('covers() accepts the folder itself and what lies below it, nothing else', () => {
  const s = store(['sdk'])
  assert.equal(s.covers('sdk'), true)
  assert.equal(s.covers('sdk/src'), true)
  assert.equal(s.covers('sdk-other'), false)
  assert.equal(s.covers('agents'), false)
  assert.equal(s.covers('.'), false)
})
