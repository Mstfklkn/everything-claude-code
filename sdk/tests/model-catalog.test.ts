import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createModelCatalog } from '../src/config/model-catalog.ts'

const tmp = (): string => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'models-')), 'model-catalog.json')

test('a new catalog holds the four aliases and nothing else', () => {
  const catalog = createModelCatalog({ file: tmp() })
  assert.deepEqual(catalog.list().map((entry) => entry.id), ['sonnet', 'opus', 'haiku', 'fable'])
  assert.ok(catalog.list().every((entry) => entry.kind === 'alias'))
  assert.equal(catalog.has('opus'), true)
  assert.equal(catalog.has('inherit'), false)
})

test('a full claude-* id can be added, is saved privately and is found again by a fresh catalog', () => {
  const file = tmp()
  const added = createModelCatalog({ file, now: () => 42 }).add({ id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'deep reasoning' })
  assert.deepEqual(added, { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'deep reasoning', kind: 'custom', addedAt: 42 })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const again = createModelCatalog({ file })
  assert.equal(again.has('claude-opus-5-5'), true)
  assert.equal(again.list().at(-1)?.label, 'Opus 5.5')
})

test('a model without a label is shown by its id', () => {
  assert.equal(createModelCatalog({ file: tmp() }).add({ id: 'claude-plain' }).label, 'claude-plain')
})

test('ids that are not claude-* ids, aliases and duplicates are refused', () => {
  const catalog = createModelCatalog({ file: tmp() })
  for (const id of ['gpt-5', 'claude-', 'claude-x y', '../claude-x', 'opus', '', 42, undefined]) {
    assert.throws(() => catalog.add({ id, label: 'x' }), { statusCode: 400 }, String(id))
  }
  catalog.add({ id: 'claude-sonnet-5-5', label: 'Sonnet' })
  assert.throws(() => catalog.add({ id: 'claude-sonnet-5-5', label: 'again' }), { statusCode: 409 })
})

test('label and note are bounded and control characters are removed', () => {
  const catalog = createModelCatalog({ file: tmp() })
  assert.throws(() => catalog.add({ id: 'claude-a1', label: 'x'.repeat(61) }), { statusCode: 400 })
  assert.throws(() => catalog.add({ id: 'claude-a2', label: 'ok', note: 'x'.repeat(201) }), { statusCode: 400 })
  assert.throws(() => catalog.add({ id: 'claude-a4', label: 7 }), { statusCode: 400 })
  assert.equal(catalog.add({ id: 'claude-a3', label: 'A\u001b[31mB\n' }).label, 'A[31mB')
})

test('at most 50 custom models', () => {
  const catalog = createModelCatalog({ file: tmp() })
  for (let i = 0; i < 50; i += 1) catalog.add({ id: `claude-m${i}`, label: `m${i}` })
  assert.throws(() => catalog.add({ id: 'claude-overflow', label: 'x' }), { statusCode: 400 })
})

test('a custom model can be removed, an alias and an unknown id cannot', () => {
  const catalog = createModelCatalog({ file: tmp() })
  catalog.add({ id: 'claude-gone', label: 'Gone' })
  catalog.remove('claude-gone')
  assert.equal(catalog.has('claude-gone'), false)
  assert.throws(() => catalog.remove('opus'), { statusCode: 400 })
  assert.throws(() => catalog.remove('claude-never'), { statusCode: 404 })
})

test('a damaged or hostile file is ignored entry by entry, never trusted', () => {
  const file = tmp()
  fs.writeFileSync(file, JSON.stringify({ models: [{ id: 'claude-ok', label: 'Ok' }, { id: 'evil; rm -rf', label: 'x' }, { id: 'opus', label: 'dup' }, 7, null] }))
  assert.deepEqual(createModelCatalog({ file }).list().map((entry) => entry.id), ['sonnet', 'opus', 'haiku', 'fable', 'claude-ok'])
  fs.writeFileSync(file, '{broken')
  assert.equal(createModelCatalog({ file }).list().length, 4)
})

test('a file that is a link is not followed', () => {
  const file = tmp()
  const real = path.join(path.dirname(file), 'real.json')
  fs.writeFileSync(real, JSON.stringify({ models: [{ id: 'claude-linked', label: 'L' }] }))
  fs.symlinkSync(real, file)
  assert.equal(createModelCatalog({ file }).has('claude-linked'), false)
})
