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

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(fixture.base + url, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await res.json()) as { data?: any; error?: string }
  return { status: res.status, data: json.data, error: json.error }
}
const admin = { 'x-admin-key': ADMIN }
const file = () => path.join(fixture.root, 'project-settings.json')
const ticket = async () => (await call('POST', '/api/project-settings/ticket', {}, admin)).data.ticket as string

test('reading shows the defaults, the allowed ranges and which process restarts', async () => {
  const res = await call('GET', '/api/project-settings')
  assert.equal(res.status, 200)
  assert.equal(res.data.settings.runs.timeoutSeconds, 300)
  assert.deepEqual(res.data.limits['runs.maxTurns'], [1, 100])
  assert.deepEqual(res.data.restarts.runs, ['api'])
  assert.deepEqual(res.data.problems, [])
})

test('a change needs the administrator key, a confirmation and a fresh single-use ticket', async () => {
  const changes = { runs: { timeoutSeconds: 120 } }
  assert.equal((await call('PUT', '/api/project-settings', { confirm: true, ticket: 'x', changes })).status, 403, 'no admin key')
  assert.equal((await call('PUT', '/api/project-settings', { confirm: true, ticket: 'x', changes }, admin)).status, 403, 'bad ticket')

  const t = await ticket()
  assert.equal((await call('PUT', '/api/project-settings', { ticket: t, changes }, admin)).status, 400, 'no confirmation')
  const ok = await call('PUT', '/api/project-settings', { confirm: true, ticket: t, changes }, admin)
  assert.equal(ok.status, 200, ok.error ?? '')
  assert.equal(ok.data.settings.runs.timeoutSeconds, 120)
  assert.equal(JSON.parse(fs.readFileSync(file(), 'utf8')).runs.timeoutSeconds, 120)
  assert.equal((await call('PUT', '/api/project-settings', { confirm: true, ticket: t, changes }, admin)).status, 403, 'a ticket works once')
})

test('values outside the hard limits are refused and nothing is written', async () => {
  const res = await call('PUT', '/api/project-settings', { confirm: true, ticket: await ticket(), changes: { runs: { maxBudgetUsd: 500 }, generator: { draftModel: 'gpt-4' } } }, admin)
  assert.equal(res.status, 400)
  assert.match(res.error ?? '', /maxBudgetUsd/)
  assert.match(res.error ?? '', /draftModel/)
  assert.equal(fs.existsSync(file()), false)
  assert.equal((await call('PUT', '/api/project-settings', { confirm: true, ticket: await ticket(), changes: 'x' }, admin)).status, 400)
})

test('a settings file with bad values is reported, and the defaults apply for those values', async () => {
  fs.writeFileSync(file(), JSON.stringify({ runs: { maxTurns: 9999, timeoutSeconds: 60 } }))
  const res = await call('GET', '/api/project-settings')
  assert.equal(res.data.settings.runs.maxTurns, 20)
  assert.equal(res.data.settings.runs.timeoutSeconds, 60)
  assert.match(res.data.problems.join(' '), /maxTurns/)
})

test('the security summary lists what the sandbox enforces and cannot be changed through settings', async () => {
  const res = await call('GET', '/api/project/security')
  assert.equal(res.status, 200)
  assert.ok(res.data.deniedTools.includes('Bash'))
  assert.deepEqual(res.data.subagentTools, ['Read', 'Grep', 'Glob'])
  assert.equal(res.data.subagentMaxTurns, 50)
  assert.ok(!res.data.runTools.includes('Bash'))
  assert.equal((await call('PUT', '/api/project/security', {})).status, 405)
})
