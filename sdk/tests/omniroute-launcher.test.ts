import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createOmniRouteLauncher } from '../src/manage/services/omniroute-launcher.ts'
import type { ProcessManager, ProcessStatus } from '../src/manage/services/process-manager.ts'

function fakeManager(initial: ProcessStatus = { state: 'stopped' }) {
  const calls: string[] = []
  let status = initial
  const manager: ProcessManager = {
    start: () => (calls.push('start'), (status = { state: 'running', pid: 1, startedAt: 0 })),
    stop: async () => (calls.push('stop'), (status = { state: 'stopped' })),
    status: () => status,
    logs: () => [],
    shutdown: () => void calls.push('shutdown'),
  }
  return { manager, calls }
}

const make = (overrides: { installed?: boolean; listening?: boolean; manager?: ProcessManager; enabled?: boolean } = {}) => {
  const fake = fakeManager()
  const logs: string[] = []
  const launcher = createOmniRouteLauncher({
    manager: overrides.manager ?? fake.manager,
    port: 20128,
    enabled: overrides.enabled ?? true,
    installed: () => overrides.installed ?? true,
    listening: async () => overrides.listening ?? false,
    log: (_level, message) => void logs.push(message),
  })
  return { launcher, fake, logs }
}

test('a sign-in starts OmniRoute when it is installed and nothing listens on its port', async () => {
  const { launcher, fake } = make()
  assert.equal(await launcher.onSignIn(), 'started')
  assert.deepEqual(fake.calls, ['start'])
})

test('a second sign-in does not start it again', async () => {
  const { launcher, fake } = make()
  await launcher.onSignIn()
  assert.equal(await launcher.onSignIn(), 'already-running')
  assert.deepEqual(fake.calls, ['start'])
})

test('an OmniRoute started elsewhere is left alone', async () => {
  const { launcher, fake } = make({ listening: true })
  assert.equal(await launcher.onSignIn(), 'external')
  assert.deepEqual(fake.calls, [])
})

test('without OmniRoute installed nothing is started and the reason is logged', async () => {
  const { launcher, fake, logs } = make({ installed: false })
  assert.equal(await launcher.onSignIn(), 'not-installed')
  assert.deepEqual(fake.calls, [])
  assert.ok(logs.some((line) => line.includes('not installed')))
})

test('when switched off a sign-in does nothing', async () => {
  const { launcher, fake } = make({ enabled: false })
  assert.equal(await launcher.onSignIn(), 'disabled')
  assert.deepEqual(fake.calls, [])
})

test('a failing start is reported as failed and never throws into the sign-in', async () => {
  const { manager } = fakeManager()
  const broken: ProcessManager = { ...manager, start: () => { throw new Error('boom') } }
  const { launcher, logs } = make({ manager: broken })
  assert.equal(await launcher.onSignIn(), 'failed')
  assert.ok(logs.some((line) => line.includes('failed')))
})

test('shutdown stops only what the launcher started', async () => {
  const { launcher, fake } = make()
  await launcher.onSignIn()
  launcher.shutdown()
  assert.deepEqual(fake.calls, ['start', 'shutdown'])
})
