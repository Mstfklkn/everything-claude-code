import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isLocalHost, resolveInside, tokenMatches } from '../src/security.ts'

test('isLocalHost accepts loopback only', () => {
  for (const ok of ['127.0.0.1:8790', 'localhost', '[::1]:80']) assert.equal(isLocalHost(ok), true)
  for (const bad of ['evil.com', '127.0.0.1.evil.com', undefined, '']) assert.equal(isLocalHost(bad), false)
})

test('tokenMatches compares bearer tokens', () => {
  assert.equal(tokenMatches('Bearer abc', 'abc'), true)
  assert.equal(tokenMatches('Bearer abd', 'abc'), false)
  assert.equal(tokenMatches(undefined, 'abc'), false)
  assert.equal(tokenMatches('abc', 'abc'), false)
})

test('resolveInside blocks traversal', () => {
  assert.equal(resolveInside('/srv/ui', '/js/app.js'), '/srv/ui/js/app.js')
  assert.equal(resolveInside('/srv/ui', '/../etc/passwd'), null)
  assert.equal(resolveInside('/srv/ui', '/%2e%2e/etc'), null)
  assert.equal(resolveInside('/srv/ui', '/a\0b'), null)
})
