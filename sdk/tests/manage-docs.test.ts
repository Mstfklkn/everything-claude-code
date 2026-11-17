import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { ADMIN, TOKEN, startConsole, type Fixture } from './helpers/console-fixture.ts'

let fixture: Fixture
beforeEach(async () => {
  fixture = await startConsole()
})
afterEach(() => fixture.close())

async function call(method: string, url: string, body?: unknown, token: string | null = TOKEN) {
  // Saving needs the administrator key and a confirmation; reading does not.
  const write = method === 'PUT'
  const res = await fetch(fixture.base + url, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json', ...(write && { 'x-admin-key': ADMIN }) },
    body: body === undefined ? undefined : JSON.stringify(write && typeof body === 'object' && body !== null ? { confirm: true, ...body } : body),
  })
  const json = (await res.json()) as { data?: any; error?: string }
  return { status: res.status, data: json.data, error: json.error }
}
const rule = (name: string) => path.join(fixture.root, 'rules', `${name}.md`)

test('rules and contexts are listed with their first heading', async () => {
  const rules = await call('GET', '/api/docs/rules')
  assert.deepEqual(rules.data.map((d: any) => d.name), ['coding-style', 'security'])
  assert.equal(rules.data[1].title, 'Security')
  assert.deepEqual((await call('GET', '/api/docs/contexts')).data.map((d: any) => d.name), ['dev'])
  assert.equal((await call('GET', '/api/docs/agents')).status, 404, 'only rules and contexts')
  assert.equal((await call('GET', '/api/docs/rules', undefined, null)).status, 401)
})

test('one document comes with content, etag, git state and lint-free metadata', async () => {
  const res = await call('GET', '/api/docs/rules/security')
  assert.equal(res.status, 200)
  assert.match(res.data.content, /Never commit secrets/)
  assert.equal(typeof res.data.etag, 'string')
  assert.equal(res.data.state, 'modified')
  assert.equal((await call('GET', '/api/docs/rules/ghost')).status, 404)
  assert.equal((await call('GET', '/api/docs/rules/..%2Fpackage')).status, 404)
})

test('saving needs the current etag and writes the whole file atomically', async () => {
  const { data } = await call('GET', '/api/docs/rules/security')
  const saved = await call('PUT', '/api/docs/rules/security', { etag: data.etag, content: '# Security\n\n- Rotate leaked secrets\n' })
  assert.equal(saved.status, 200, saved.error ?? '')
  assert.equal(fs.readFileSync(rule('security'), 'utf8'), '# Security\n\n- Rotate leaked secrets\n')
  assert.deepEqual(fs.readdirSync(path.join(fixture.root, 'rules')).sort(), ['coding-style.md', 'security.md'], 'no temp file')

  const stale = await call('PUT', '/api/docs/rules/security', { etag: data.etag, content: '# Other\n' })
  assert.equal(stale.status, 409)
  assert.match(fs.readFileSync(rule('security'), 'utf8'), /Rotate leaked/)
})

test('a save is refused for secrets, control characters, size and bad bodies', async () => {
  const { data } = await call('GET', '/api/docs/rules/security')
  const put = (content: unknown) => call('PUT', '/api/docs/rules/security', { etag: data.etag, content })
  assert.equal((await put('# S\nkey sk-abcdefghijklmnopqrstuvwxyz123456\n')).status, 422)
  assert.equal((await put('# S\u0000\n')).status, 422)
  assert.equal((await put('x'.repeat(100_001))).status, 422)
  assert.equal((await put(42)).status, 400)
  assert.equal((await put('')).status, 422, 'an empty rule file is not saved')
  assert.match(fs.readFileSync(rule('security'), 'utf8'), /Never commit secrets/)
})

test('a secret that was already in the file does not block fixing something else', async () => {
  fs.writeFileSync(rule('leaky'), '# Leaky\nold sk-abcdefghijklmnopqrstuvwxyz123456\n')
  const { data } = await call('GET', '/api/docs/rules/leaky')
  const ok = await call('PUT', '/api/docs/rules/leaky', { etag: data.etag, content: '# Leaky rules\nold sk-abcdefghijklmnopqrstuvwxyz123456\n' })
  assert.equal(ok.status, 200)
  const worse = await call('PUT', '/api/docs/rules/leaky', { etag: (await call('GET', '/api/docs/rules/leaky')).data.etag, content: '# L\nsk-abcdefghijklmnopqrstuvwxyz123456 and sk-zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz\n' })
  assert.equal(worse.status, 422)
})

test('the panel never writes through a symlink and the diff comes from git', async () => {
  fs.symlinkSync('/etc/hosts', rule('linked'))
  const res = await call('GET', '/api/docs/rules/linked')
  const put = await call('PUT', '/api/docs/rules/linked', { etag: res.data?.etag ?? 'x', content: '# hi\n' })
  assert.ok([404, 422].includes(put.status))
  assert.doesNotMatch(fs.readFileSync('/etc/hosts', 'utf8'), /^# hi$/m)
  assert.match((await call('GET', '/api/docs/rules/security/diff')).data.diff, /\+ added line/)
})
