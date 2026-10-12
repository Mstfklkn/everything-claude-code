import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import { test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'

import { createFolderStore } from '../src/manage/graphify/folders.ts'
import { createGraphifyService, signalGroup, type GraphifyService } from '../src/manage/graphify/service.ts'
import { ApiError } from '../src/server/errors.ts'

const GRAPH = JSON.stringify({ nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], links: [{ source: 'a', target: 'b' }] })

let repo = ''
let home = ''
let binary = ''
let spawned: { file: string; args: string[]; env: NodeJS.ProcessEnv; proc: ChildProcess }[] = []
let signals: [number, string][] = []
let outside = ''

const fakeProc = (): ChildProcess => {
  const proc = new EventEmitter() as ChildProcess
  ;(proc as { stdout: unknown }).stdout = new PassThrough()
  ;(proc as { stderr: unknown }).stderr = new PassThrough()
  ;(proc as { pid: number }).pid = 5151
  return proc
}

function service(options: { writable?: boolean; binary?: string; timeoutMs?: number; graceMs?: number } = {}): GraphifyService {
  return createGraphifyService({
    repoRoot: repo,
    home,
    binary: options.binary ?? binary,
    env: { PATH: '/usr/bin', HOME: '/home/x', ANTHROPIC_API_KEY: 'sk-secret-secret-secret-1', AGENT_API_TOKEN: 'a'.repeat(48) },
    writable: options.writable ?? true,
    folders: createFolderStore({ repoRoot: repo, file: path.join(home, 'graphify-folders.json'), defaults: ['src'] }),
    log: () => {},
    spawn: (file, args, opts) => {
      const proc = fakeProc()
      spawned = [...spawned, { file, args: [...args], env: { ...(opts.env ?? {}) }, proc }]
      return proc
    },
    signal: (pid, signal) => {
      signals = [...signals, [pid, signal]]
    },
    graceMs: options.graceMs ?? 10_000,
    timeoutMs: options.timeoutMs,
  })
}

const fails = (fn: () => unknown, status: number): void =>
  assert.throws(fn, (error: unknown) => error instanceof ApiError && error.statusCode === status)

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-repo-')))
  home = path.join(repo, 'git_repo')
  fs.mkdirSync(path.join(repo, 'src/app'), { recursive: true })
  fs.mkdirSync(path.join(home, 'graphify-out-sdk'), { recursive: true })
  fs.writeFileSync(path.join(home, 'graphify-out-sdk/graph.json'), GRAPH)
  fs.writeFileSync(path.join(home, 'graphify-out-sdk/GRAPH_REPORT.md'), '# Rapor\n')
  fs.mkdirSync(path.join(home, 'graphify-out-empty'))
  fs.mkdirSync(path.join(home, 'graphify/worked/httpx'), { recursive: true })
  fs.writeFileSync(path.join(home, 'graphify/worked/httpx/graph.json'), GRAPH)
  binary = path.join(repo, 'graphify-bin')
  fs.writeFileSync(binary, '#!/bin/sh\n')
  spawned = []
  signals = []
})
afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
  if (outside) fs.rmSync(outside, { recursive: true, force: true })
  outside = ''
})

test('the catalog lists generated graphs and bundled examples, and skips folders without graph.json', () => {
  const ids = service().catalog().map((entry) => entry.id)
  assert.deepEqual([...ids].sort(), ['ornek-httpx', 'out-sdk'])
  assert.equal(service().catalog().find((entry) => entry.id === 'out-sdk')?.hasReport, true)
})

test('load parses a graph once for parallel callers and rejects unknown or malformed ids', async () => {
  const svc = service()
  const [a, b] = await Promise.all([svc.load('out-sdk'), svc.load('out-sdk')])
  assert.equal(a, b)
  assert.equal(a.nodes.length, 2)
  await assert.rejects(svc.load('out-nope'), (e: unknown) => e instanceof ApiError && e.statusCode === 404)
  await assert.rejects(svc.load('../../etc/passwd'), (e: unknown) => e instanceof ApiError && e.statusCode === 404)
})

test('load reports a broken graph.json as 422 and reads again after the file changes', async () => {
  const svc = service()
  const file = path.join(home, 'graphify-out-sdk/graph.json')
  fs.writeFileSync(file, '{not json')
  await assert.rejects(svc.load('out-sdk'), (e: unknown) => e instanceof ApiError && e.statusCode === 422)
  fs.writeFileSync(file, JSON.stringify({ nodes: [{ id: 'x' }], links: [], pad: 'changes the size' }))
  assert.equal((await svc.load('out-sdk')).nodes.length, 1)
})

test('report returns the markdown next to the graph, 404 when there is none', async () => {
  const svc = service()
  assert.match(await svc.report('out-sdk'), /# Rapor/)
  await assert.rejects(svc.report('ornek-httpx'), (e: unknown) => e instanceof ApiError && e.statusCode === 404)
})

test('generate is closed unless writable', () => {
  fails(() => service({ writable: false }).generate('src', 'demo'), 404)
  assert.equal(spawned.length, 0)
})

test('generate checks the source folder and the name before starting anything', () => {
  const svc = service()
  fs.writeFileSync(path.join(repo, 'file.txt'), 'x')
  fs.mkdirSync(path.join(repo, '.git'))
  fs.mkdirSync(path.join(repo, 'node_modules'))
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-out-'))
  fs.symlinkSync(outside, path.join(repo, 'escape'))
  for (const bad of [undefined, 42, '', '/etc', '../x', 'src/../../x', 'file.txt', 'nope', '.git', '.GIT', 'node_modules', 'NODE_MODULES', 'escape', 'src\0x']) {
    fails(() => svc.generate(bad, 'demo'), 400)
  }
  for (const bad of [undefined, '', 'UP', 'a b', '-x', '../y', 'a'.repeat(60)]) fails(() => svc.generate('src', bad), 400)
  assert.equal(spawned.length, 0)
})

test('generate runs graphify update with a fixed command, GRAPHIFY_OUT and no secrets', () => {
  const activity = service().generate('src/app', 'demo')
  assert.equal(activity.state, 'running')
  assert.equal(spawned.length, 1)
  assert.equal(spawned[0].file, binary)
  assert.deepEqual(spawned[0].args, ['update', path.join(repo, 'src/app')])
  assert.equal(spawned[0].env.GRAPHIFY_OUT, path.join(home, 'graphify-out-demo'))
  assert.equal(spawned[0].env.PATH, '/usr/bin')
  assert.equal(spawned[0].env.ANTHROPIC_API_KEY, undefined)
  assert.equal(spawned[0].env.AGENT_API_TOKEN, undefined)
})

test('only one run at a time, and a missing binary is a 503', () => {
  const svc = service()
  svc.generate('src', 'one')
  fails(() => svc.generate('src', 'two'), 409)
  fails(() => service({ binary: path.join(repo, 'missing') }).generate('src', 'x'), 503)
})

test('output is shown with key-like text hidden and the exit is recorded', async () => {
  const svc = service()
  svc.generate('src', 'demo')
  const { proc } = spawned[0]
  ;(proc.stdout as PassThrough).write(`Rebuilt: 2 nodes ${'f'.repeat(40)}\n`)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(svc.activity().lines.some((line) => line.includes('Rebuilt') && !line.includes('ffff')))
  proc.emit('close', 0)
  assert.equal(svc.activity().state, 'exited')
  assert.equal(svc.activity().exitCode, 0)
  svc.generate('src', 'again')
  assert.equal(spawned.length, 2, 'a new run may start after the first ended')
})

test('cancel interrupts once, escalates after the grace period, and needs a running command', () => {
  const svc = service()
  fails(() => svc.cancel(), 409)
  svc.generate('src', 'demo')
  svc.cancel()
  svc.cancel()
  assert.deepEqual(signals, [[5151, 'SIGINT']])
  spawned[0].proc.emit('close', 130)
  assert.equal(svc.activity().state, 'exited')
})

test('a timed-out run is stopped like a cancel: SIGINT to the group, then SIGKILL after the grace period', () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const svc = service({ timeoutMs: 1000, graceMs: 500 })
    svc.generate('src', 'slow')
    mock.timers.tick(1000)
    assert.deepEqual(signals, [[5151, 'SIGINT']])
    assert.equal(svc.activity().cancelRequested, true)
    assert.ok(svc.activity().lines.some((line) => line.includes('zaman aşımı')))
    mock.timers.tick(500)
    assert.deepEqual(signals, [[5151, 'SIGINT'], [5151, 'SIGKILL']])
  } finally {
    mock.timers.reset()
  }
})

test('a command that cannot start ends the run with no exit code and frees the lock', () => {
  const svc = service()
  svc.generate('src', 'broken')
  spawned[0].proc.emit('error', new Error('spawn EACCES'))
  assert.equal(svc.activity().state, 'exited')
  assert.equal(svc.activity().exitCode, null)
  assert.ok(svc.activity().lines.some((line) => line.includes('EACCES')))
  svc.generate('src', 'retry')
  assert.equal(spawned.length, 2)
})

test('output that arrives after a run ended does not land in the next run', async () => {
  const svc = service()
  svc.generate('src', 'first')
  const first = spawned[0].proc
  first.emit('close', 0)
  svc.generate('src', 'second')
  ;(first.stdout as PassThrough).write('late line from the first run\n')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(svc.activity().lines, [])
})

test('graphs and reports reached through a link that leaves git_repo are refused', async () => {
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-out-'))
  fs.writeFileSync(path.join(outside, 'graph.json'), GRAPH)
  fs.writeFileSync(path.join(outside, 'secret.md'), 'top secret')
  fs.symlinkSync(outside, path.join(home, 'graphify-out-linked'))
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(home, 'graphify-out-sdk/GRAPH_REPORT.md.link'))
  fs.rmSync(path.join(home, 'graphify-out-sdk/GRAPH_REPORT.md'))
  fs.symlinkSync(path.join(outside, 'secret.md'), path.join(home, 'graphify-out-sdk/GRAPH_REPORT.md'))
  const svc = service()
  assert.ok(!svc.catalog().some((entry) => entry.id === 'out-linked'))
  await assert.rejects(svc.load('out-linked'), (e: unknown) => e instanceof ApiError && e.statusCode === 404)
  await assert.rejects(svc.report('out-sdk'), (e: unknown) => e instanceof ApiError && e.statusCode === 404)
})

test('a failed read is not remembered and only a few graphs stay in memory', async () => {
  const svc = service()
  const file = path.join(home, 'graphify-out-sdk/graph.json')
  fs.writeFileSync(file, '{broken')
  await assert.rejects(svc.load('out-sdk'))
  fs.writeFileSync(file, GRAPH)
  assert.equal((await svc.load('out-sdk')).nodes.length, 2)
  const a = await svc.load('out-sdk')
  await svc.load('ornek-httpx')
  fs.mkdirSync(path.join(home, 'graphify-out-third'))
  fs.writeFileSync(path.join(home, 'graphify-out-third/graph.json'), GRAPH)
  await svc.load('out-third')
  assert.notEqual(await svc.load('out-sdk'), a, 'the oldest entry was dropped and is parsed again')
})

test('signalGroup stops the command and the workers it started', async () => {
  const proc = spawn('sh', ['-c', 'sleep 30 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const workerPid = await new Promise<number>((resolve) => proc.stdout?.once('data', (chunk) => resolve(Number(String(chunk).trim()))))
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  assert.ok(alive(workerPid))
  signalGroup(proc.pid as number, 'SIGKILL')
  await new Promise((resolve) => proc.once('close', resolve))
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(alive(workerPid), false, 'the worker died with its parent')
  assert.doesNotThrow(() => signalGroup(proc.pid as number, 'SIGKILL'), 'a group that is gone is not an error')
})

test('generate only analyses allowed folders, and the list can be changed only when writable', () => {
  const svc = service()
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true })
  assert.throws(() => svc.generate('docs', 'd'), (e: unknown) => e instanceof ApiError && e.statusCode === 403)
  assert.equal(spawned.length, 0)
  assert.deepEqual(svc.folders().allowed, ['src'])
  assert.ok(svc.folders().suggestions.includes('docs'))
  assert.deepEqual(svc.setFolders(['src', 'docs']), ['src', 'docs'])
  svc.generate('docs', 'd')
  assert.equal(spawned.length, 1)
  fails(() => service({ writable: false }).setFolders(['docs']), 404)
  fails(() => svc.setFolders(['../etc']), 400)
})
