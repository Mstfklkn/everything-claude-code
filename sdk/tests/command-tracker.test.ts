import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'

import { createCommandTracker } from '../src/manage/services/command-tracker.ts'

function fakeChild(pid = 4242) {
  const proc = new EventEmitter() as ChildProcess & { out: PassThrough }
  proc.out = new PassThrough()
  ;(proc as { stdout: unknown }).stdout = proc.out
  ;(proc as { stderr: unknown }).stderr = new PassThrough()
  ;(proc as { pid: number }).pid = pid
  return proc
}

function build(extra: object = {}) {
  const signals: string[] = []
  const logs: { message: string; context: unknown }[] = []
  const tracker = createCommandTracker<{ name: string }>({
    label: 'demo',
    log: (_level, message, context) => void logs.push({ message, context }),
    signal: (_pid, signal) => void signals.push(signal),
    graceMs: 60_000,
    ...extra,
  })
  return { tracker, signals, logs }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 10))

test('a started command is running, carries the service\'s own facts, and is logged under its label', () => {
  const { tracker, logs } = build()
  const proc = fakeChild()
  const activity = tracker.start(proc, { name: 'sdk' })
  assert.deepEqual([activity.state, activity.name, tracker.running()], ['running', 'sdk', true])
  assert.deepEqual(logs[0], { message: 'demo command started', context: { name: 'sdk' } })
})

test('output is kept as lines with key-like text hidden, and the tail is bounded', async () => {
  const { tracker } = build()
  const proc = fakeChild() as ChildProcess & { out: PassThrough }
  tracker.start(proc, { name: 'x' })
  proc.out.write('first\nBearer abcdef123456 second\n')
  await tick()
  assert.deepEqual(tracker.activity().lines, ['first', '•••• second'])
  for (let i = 0; i < 400; i++) proc.out.write(`line ${i}\n`)
  await tick()
  assert.equal(tracker.activity().lines.length, 300)
  assert.equal(tracker.activity().lines.at(-1), 'line 399')
})

test('the end event decides when it is over: close by default, exit when asked, and the exit code is kept', () => {
  const closing = build()
  const a = fakeChild()
  closing.tracker.start(a, { name: 'a' })
  a.emit('exit', 0)
  assert.equal(closing.tracker.running(), true, 'exit alone does not end it when close is waited for')
  a.emit('close', 3)
  assert.deepEqual([closing.tracker.activity().state, closing.tracker.activity().exitCode], ['exited', 3])
  assert.deepEqual(closing.logs.at(-1), { message: 'demo command exited', context: { name: 'a', exitCode: 3 } })

  const exiting = build({ endEvent: 'exit' })
  const b = fakeChild()
  exiting.tracker.start(b, { name: 'b' })
  b.emit('exit', 0)
  assert.deepEqual([exiting.tracker.activity().state, exiting.tracker.activity().exitCode], ['exited', 0])
})

test('a command that cannot start ends with a note and no exit code', () => {
  const { tracker } = build()
  const proc = fakeChild()
  tracker.start(proc, { name: 'x' })
  proc.emit('error', new Error('ENOENT'))
  assert.equal(tracker.activity().state, 'exited')
  assert.equal(tracker.activity().exitCode, null)
  assert.match(tracker.activity().lines.join('\n'), /başlatılamadı.*ENOENT/)
})

test('cancel asks once however often it is asked, and says when nothing runs', () => {
  const { tracker, signals, logs } = build()
  assert.equal(tracker.cancel(), false)
  const proc = fakeChild()
  tracker.start(proc, { name: 'x' })
  assert.equal(tracker.cancel(), true)
  assert.equal(tracker.cancel(), true)
  assert.deepEqual(signals, ['SIGINT'])
  assert.equal(logs.filter((entry) => entry.message === 'demo command cancel requested').length, 1)
  assert.equal(tracker.activity().cancelRequested, true)
  proc.emit('close', 130)
  assert.equal(tracker.cancel(), false)
})

test('after the grace period a command that did not stop is killed', async () => {
  const { tracker, signals } = build({ graceMs: 10 })
  tracker.start(fakeChild(), { name: 'x' })
  tracker.cancel()
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(signals, ['SIGINT', 'SIGKILL'])
})

test('a time limit, when there is one, asks the command to stop and says so; without one there is no limit', async () => {
  const limited = build({ timeoutMs: 10 })
  limited.tracker.start(fakeChild(), { name: 'x' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(limited.signals, ['SIGINT'])
  assert.match(limited.tracker.activity().lines.join('\n'), /zaman aşımı/)

  const open = build()
  open.tracker.start(fakeChild(), { name: 'y' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(open.signals, [])
})

test('shutdown interrupts a running command once, and leaves a cancelled or finished one alone', () => {
  const running = build()
  running.tracker.start(fakeChild(), { name: 'x' })
  running.tracker.interruptForShutdown()
  assert.deepEqual(running.signals, ['SIGINT'])

  const cancelled = build()
  cancelled.tracker.start(fakeChild(), { name: 'x' })
  cancelled.tracker.cancel()
  cancelled.tracker.interruptForShutdown()
  assert.deepEqual(cancelled.signals, ['SIGINT'])

  assert.deepEqual((() => { const idle = build(); idle.tracker.interruptForShutdown(); return idle.signals })(), [])
})
