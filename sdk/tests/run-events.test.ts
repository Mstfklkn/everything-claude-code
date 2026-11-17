import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createRunEventBus } from '../src/services/run-events.ts'
import { createInMemoryRunRepository } from '../src/repositories/run-repo.ts'
import type { LogFn } from '../src/lib/logger.ts'

const base = { id: 'r1', agent: 'planner', task: 't', status: 'running' as const, createdAt: 1 }

function setup(status: 'running' | 'succeeded' = 'running', log: LogFn = () => {}) {
  const repo = createInMemoryRunRepository()
  repo.create({ ...base, status })
  return { repo, bus: createRunEventBus(repo, log) }
}

test('emit stores the event and notifies live listeners', () => {
  const { repo, bus } = setup()
  const seen: number[] = []
  bus.subscribe('r1', (e) => seen.push(e.seq))

  bus.emit('r1', 'message', { text: 'hi' })

  assert.deepEqual(seen, [1])
  assert.equal(repo.events('r1').length, 1)
})

test('subscribe replays history before going live', () => {
  const { bus } = setup()
  bus.emit('r1', 'status', { status: 'running' })

  const seen: number[] = []
  bus.subscribe('r1', (e) => seen.push(e.seq))
  bus.emit('r1', 'message', { text: 'x' })

  assert.deepEqual(seen, [1, 2])
})

test('unsubscribe removes the listener and drops empty entries', () => {
  const { bus } = setup()
  const off = bus.subscribe('r1', () => {})
  assert.equal(bus.listenerCount('r1'), 1)

  off()

  assert.equal(bus.listenerCount('r1'), 0)
})

test('subscribing to a finished run replays but registers nothing', () => {
  const { bus } = setup('succeeded')
  bus.emit('r1', 'status', { status: 'succeeded' })

  const seen: number[] = []
  const off = bus.subscribe('r1', (e) => seen.push(e.seq))
  off()

  assert.deepEqual(seen, [1])
  assert.equal(bus.listenerCount('r1'), 0)
})

test('clear removes every listener for a run', () => {
  const { bus } = setup()
  bus.subscribe('r1', () => {})
  bus.subscribe('r1', () => {})

  bus.clear('r1')

  assert.equal(bus.listenerCount('r1'), 0)
})

test('a throwing listener is isolated, logged, and does not block the others', () => {
  const logged: string[] = []
  const { bus } = setup('running', (_level, message) => logged.push(message))
  const seen: number[] = []
  bus.subscribe('r1', () => { throw new Error('bad listener') })
  bus.subscribe('r1', (e) => seen.push(e.seq))

  assert.doesNotThrow(() => bus.emit('r1', 'message', { text: 'x' }))

  assert.deepEqual(seen, [1])
  assert.equal(logged.length, 1)
})
