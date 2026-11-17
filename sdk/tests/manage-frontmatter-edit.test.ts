import { test } from 'node:test'
import assert from 'node:assert/strict'

import { applyEdit } from '../src/manage/frontmatter-edit.ts'

const AGENT = `---
name: planner
description: Plans things.
tools: Read, Grep, Glob
model: opus
---

You are a planner.
`

test('replaces a value and keeps every other line and the body', () => {
  const out = applyEdit(AGENT, { model: 'sonnet' })
  assert.equal(out, AGENT.replace('model: opus', 'model: sonnet'))
})

test('writes lists comma separated and bools as true', () => {
  const out = applyEdit(AGENT, { tools: ['Read', 'Grep'], 'disable-model-invocation': true })
  assert.match(out, /^tools: Read, Grep$/m)
  assert.match(out, /^disable-model-invocation: true$/m)
})

test('quotes values that plain YAML would misread', () => {
  const out = applyEdit(AGENT, { description: 'Use when: a thing happens # now' })
  assert.match(out, /^description: "Use when: a thing happens # now"$/m)
})

test('empty values remove an optional line', () => {
  const out = applyEdit(AGENT, { model: '', tools: [] })
  assert.doesNotMatch(out, /^model:/m)
  assert.doesNotMatch(out, /^tools:/m)
  assert.match(out, /^name: planner$/m)
})

test('a false bool removes the line', () => {
  const withFlag = AGENT.replace('model: opus', 'model: opus\ndisable-model-invocation: true')
  assert.doesNotMatch(applyEdit(withFlag, { 'disable-model-invocation': false }), /disable-model-invocation/)
})

test('adds a missing key inside the frontmatter, not the body', () => {
  const out = applyEdit(AGENT, { color: 'blue' })
  assert.match(out, /model: opus\ncolor: blue\n---/)
})

test('replaces the body and trims it', () => {
  const out = applyEdit(AGENT, {}, '\n\nNew body.\n\n')
  assert.equal(out.endsWith('---\n\nNew body.\n'), true)
  assert.match(out, /^tools: Read, Grep, Glob$/m)
})

test('keeps the body untouched when none is given', () => {
  assert.equal(applyEdit(AGENT, { model: 'haiku' }).endsWith('\n\nYou are a planner.\n'), true)
})

test('keeps CRLF line endings', () => {
  const crlf = AGENT.replace(/\n/g, '\r\n')
  const out = applyEdit(crlf, { model: 'sonnet' }, 'Body\nline two')
  assert.equal(out.includes('\r\n'), true)
  assert.equal(/[^\r]\n/.test(out), false)
})

test('does not match keys that only share a prefix', () => {
  const content = '---\ndescription: d\ntools-extra: x\n---\n\nbody\n'
  const out = applyEdit(content, { tools: ['Read'] })
  assert.match(out, /^tools-extra: x$/m)
  assert.match(out, /^tools: Read$/m)
})

test('refuses to edit a key whose value spans several lines', () => {
  const multi = '---\ndescription: first\n  continued\nmodel: opus\n---\n\nbody\n'
  assert.throws(() => applyEdit(multi, { description: 'x' }), /multi-line/)
})

test('adds a frontmatter block to a file without one', () => {
  const out = applyEdit('# Title\n\nText\n', { description: 'Does a thing.' })
  assert.equal(out, '---\ndescription: Does a thing.\n---\n\n# Title\n\nText\n')
})

test('leaves a file without frontmatter alone when nothing is set', () => {
  assert.equal(applyEdit('# Title\n', { description: '' }), '# Title\n')
})

test('rejects values that would break out of the frontmatter', () => {
  assert.throws(() => applyEdit(AGENT, { description: 'a\n---\nname: evil' }), /single line/)
  assert.throws(() => applyEdit(AGENT, { tools: ['Read\nname: evil'] }), /single line/)
})
