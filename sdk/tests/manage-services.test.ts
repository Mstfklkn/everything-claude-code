import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createApiService } from '../src/manage/services/api-service.ts'
import { createMcpRegistration } from '../src/manage/services/mcp-registration.ts'
import { apiUrl, childEnvironment } from '../src/manage/services/api-env.ts'
import { createProcessManager, type ProcessManager, type ProcessStatus } from '../src/manage/services/process-manager.ts'
import { cleanRemote, createRepoStatus } from '../src/manage/services/repo-status.ts'
import { redact } from '../src/manage/services/redact.ts'
import { createJobRunner } from '../src/manage/deps/jobs.ts'
import { createDepsService } from '../src/manage/deps/npm-info.ts'
import type { Exec } from '../src/manage/exec.ts'
import { ApiError } from '../src/server/errors.ts'

const node = process.execPath
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, label: string, ms = 5000) => {
  for (let waited = 0; waited < ms; waited += 20) {
    if (check()) return
    await wait(20)
  }
  assert.fail(`timed out waiting for ${label}`)
}
const status = async (promise: Promise<unknown>): Promise<number | string> =>
  promise.then(() => 'ok', (e: unknown) => (e instanceof ApiError ? e.statusCode : 'other'))

test('redact hides tokens, keys and bearer values', () => {
  const text = `token ${'ab12'.repeat(12)} key sk-ant-${'x'.repeat(20)} Authorization: Bearer abc.def`
  const out = redact(text)
  assert.doesNotMatch(out, /ab12ab12|sk-ant|abc\.def/)
  assert.match(out, /••••/)
  assert.equal(redact('plain text 12345'), 'plain text 12345')
})

// ---- process manager (real child processes) ----

const spec = (script: string) => ({ file: node, args: ['-e', script], cwd: os.tmpdir(), env: { PATH: process.env.PATH } })

test('the process manager starts a process, keeps redacted logs, and reports its status', async () => {
  const manager = createProcessManager({ spec: spec(`console.log('hello'); console.error('key ${'ab12'.repeat(12)}'); setInterval(()=>{},1000)`), log: () => {} })
  assert.equal(manager.status().state, 'stopped')
  const started = manager.start()
  assert.equal(started.state, 'running')
  assert.ok(started.pid)
  await until(() => manager.logs().length >= 2, 'log lines')
  assert.deepEqual(manager.logs().map((l) => l.replace(/••••/, 'K')), ['hello', 'key K'])
  assert.throws(() => manager.start(), /already running/)
  const stopped = await manager.stop()
  assert.equal(stopped.state, 'exited')
  manager.shutdown()
})

test('stopping asks politely first and forces after the grace period', async () => {
  const stubborn = createProcessManager({ spec: spec(`process.on('SIGTERM',()=>{}); console.log('ready'); setInterval(()=>{},1000)`), graceMs: 300, log: () => {} })
  stubborn.start()
  await until(() => stubborn.logs().includes('ready'), 'ready')
  const began = Date.now()
  const result = await stubborn.stop()
  assert.equal(result.state, 'exited')
  assert.equal(result.signal, 'SIGKILL')
  assert.ok(Date.now() - began >= 250)
})

test('a process that exits by itself is reported with its exit code, and can be started again', async () => {
  const manager = createProcessManager({ spec: spec('process.exit(3)'), log: () => {} })
  manager.start()
  await until(() => manager.status().state === 'exited', 'exit')
  assert.equal(manager.status().exitCode, 3)
  assert.equal(manager.start().state, 'running')
  await until(() => manager.status().state === 'exited', 'second exit')
})

test('a command that cannot start is reported in the log, not thrown', async () => {
  const manager = createProcessManager({ spec: { file: '/nonexistent/program', args: [], cwd: os.tmpdir(), env: {} }, log: () => {} })
  manager.start()
  await until(() => manager.status().state === 'exited', 'failure')
  assert.match(manager.logs().join('\n'), /başlatılamadı/)
})

test('the log keeps only the newest lines', async () => {
  const manager = createProcessManager({ spec: spec(`for (let i=0;i<50;i++) console.log('line'+i)`), maxLogLines: 10, log: () => {} })
  manager.start()
  await until(() => manager.status().state === 'exited', 'exit')
  await until(() => manager.logs().includes('line49'), 'last line')
  assert.equal(manager.logs().length, 10)
  assert.equal(manager.logs()[0], 'line40')
})

// ---- api service (fake process manager) ----

function fakeManager(): ProcessManager & { set(state: ProcessStatus['state']): void; calls: string[] } {
  let current: ProcessStatus = { state: 'stopped' }
  const calls: string[] = []
  return {
    calls,
    set: (state) => { current = { state, ...(state === 'running' && { pid: 1 }) } },
    start: () => { calls.push('start'); current = { state: 'running', pid: 1 }; return current },
    stop: async () => { calls.push('stop'); current = { state: 'exited' }; return current },
    status: () => current,
    logs: () => ['line'],
    shutdown: () => { calls.push('shutdown') },
  }
}

test('the API service reports managed, external and stopped states', async () => {
  const manager = fakeManager()
  let healthy = false
  const service = createApiService({ manager, url: async () => 'http://127.0.0.1:8787', healthy: async () => healthy, pollMs: 5 })
  assert.deepEqual({ ...(await service.status()), process: undefined }, { url: 'http://127.0.0.1:8787', healthy: false, process: undefined, managed: false, external: false })
  healthy = true
  assert.equal((await service.status()).external, true)
  manager.set('running')
  const managed = await service.status()
  assert.equal(managed.managed, true)
  assert.equal(managed.external, false)
})

test('start waits for the health check and refuses when something already runs', async () => {
  const manager = fakeManager()
  let healthy = false
  const service = createApiService({ manager, url: async () => 'http://x', healthy: async () => healthy, pollMs: 5, startupMs: 1000 })
  setTimeout(() => { healthy = true }, 40)
  const result = await service.start()
  assert.equal(result.healthy, true)
  assert.equal(await status(service.start()), 409, 'already managed')

  const external = createApiService({ manager: fakeManager(), url: async () => 'http://x', healthy: async () => true, pollMs: 5 })
  assert.equal(await status(external.start()), 409, 'started elsewhere')
})

test('stop never touches a process it did not start', async () => {
  const external = fakeManager()
  const service = createApiService({ manager: external, url: async () => 'http://x', healthy: async () => true })
  assert.equal(await status(service.stop()), 409)
  assert.deepEqual(external.calls, [])
  const idle = createApiService({ manager: fakeManager(), url: async () => 'http://x', healthy: async () => false })
  assert.equal(await status(idle.stop()), 409)
})

test('stop and restart act on a managed process', async () => {
  const manager = fakeManager()
  manager.set('running')
  const service = createApiService({ manager, url: async () => 'http://x', healthy: async () => manager.status().state === 'running', pollMs: 5 })
  const stopped = await service.stop()
  assert.equal(stopped.healthy, false)
  assert.deepEqual(manager.calls, ['stop'])
  manager.set('running')
  const restarted = await service.restart()
  assert.equal(restarted.healthy, true)
  assert.deepEqual(manager.calls.slice(1), ['stop', 'start'])
})

test('start gives up waiting when the process dies at once', async () => {
  const manager = fakeManager()
  manager.start = () => { manager.calls.push('start'); manager.set('exited'); return manager.status() }
  const service = createApiService({ manager, url: async () => 'http://x', healthy: async () => false, pollMs: 5, startupMs: 5000 })
  const began = Date.now()
  const result = await service.start()
  assert.equal(result.healthy, false)
  assert.ok(Date.now() - began < 1000)
})

// ---- MCP registration (fake claude) ----

const ROOT = '/Users/me/everything-claude-code'
const CONNECTED = `local-agents:\n  Scope: User config\n  Status: ✔ Connected\n  Type: stdio\n  Command: npm\n  Args: --prefix ${ROOT} run --silent sdk:mcp\n`

function fakeClaude(initial: string) {
  const calls: string[][] = []
  let output = initial
  const exec: Exec = async (_file, args) => {
    calls.push([...args])
    if (args[1] === 'get') return { code: 0, stdout: output, stderr: '' }
    if (args[1] === 'remove') output = 'No MCP server named "local-agents". Configured servers: x'
    if (args[1] === 'add') output = CONNECTED
    return { code: 0, stdout: '', stderr: '' }
  }
  return { exec, calls }
}

test('MCP status: connected, not registered, path mismatch, and claude missing', async () => {
  assert.deepEqual(await createMcpRegistration({ exec: fakeClaude(CONNECTED).exec, repoRoot: ROOT }).status(), { available: true, registered: true, connected: true, pathMismatch: false, detail: `--prefix ${ROOT} run --silent sdk:mcp` })
  assert.equal((await createMcpRegistration({ exec: fakeClaude('No MCP server named "local-agents".').exec, repoRoot: ROOT }).status()).registered, false)
  assert.equal((await createMcpRegistration({ exec: fakeClaude(CONNECTED).exec, repoRoot: '/elsewhere' }).status()).pathMismatch, true)
  const missing = createMcpRegistration({ exec: async () => { throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }) }, repoRoot: ROOT })
  assert.deepEqual(await missing.status(), { available: false, registered: false, connected: false, pathMismatch: false, detail: 'claude komutu bulunamadı' })
})

test('MCP register runs fixed arguments with the repository path computed on the server', async () => {
  const claude = fakeClaude('No MCP server named "local-agents".')
  const result = await createMcpRegistration({ exec: claude.exec, repoRoot: ROOT }).register()
  assert.equal(result.registered, true)
  assert.deepEqual(claude.calls.find((c) => c[1] === 'add'), ['mcp', 'add', '--scope', 'user', 'local-agents', '--', 'npm', '--prefix', ROOT, 'run', '--silent', 'sdk:mcp'])
})

test('MCP register replaces a registration that points elsewhere, and remove removes it', async () => {
  const claude = fakeClaude(CONNECTED.replace(ROOT, '/old/place'))
  const registration = createMcpRegistration({ exec: claude.exec, repoRoot: ROOT })
  await registration.register()
  assert.deepEqual(claude.calls.map((c) => c[1]).filter((c) => c !== 'get'), ['remove', 'add'])
  assert.equal((await registration.remove()).registered, false)
})

// ---- repo status ----

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-status-')) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('cleanRemote removes credentials from a remote address', () => {
  assert.equal(cleanRemote('https://user:secret@github.com/a/b.git\n'), 'https://github.com/a/b.git')
  assert.equal(cleanRemote('https://token@github.com/a/b.git'), 'https://github.com/a/b.git')
  assert.equal(cleanRemote('git@github.com:a/b.git'), 'git@github.com:a/b.git')
})

test('repo status reads branch, head, changes and compares the plugin copy', async () => {
  const run = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
  run('init', '-q', '-b', 'main')
  run('-c', 'user.email=a@b.c', '-c', 'user.name=n', 'commit', '-q', '--allow-empty', '-m', 'first')
  fs.writeFileSync(path.join(dir, 'new.txt'), 'x')
  const head = run('rev-parse', 'HEAD').trim()
  const plugins = path.join(dir, 'installed.json')
  const write = (sha: string) => fs.writeFileSync(plugins, JSON.stringify({ plugins: { 'everything-claude-code@everything-claude-code': [{ gitCommitSha: sha, lastUpdated: '2026-01-01T00:00:00Z' }] } }))
  const { exec } = await import('../src/manage/exec.ts')
  const service = createRepoStatus(dir, exec, plugins)

  const repo = await service.repo()
  assert.equal(repo.branch, 'main')
  assert.equal(repo.head, head.slice(0, 12))
  assert.equal(repo.changedFiles, 1)
  assert.equal(repo.ahead, undefined, 'no upstream, no ahead/behind')

  write(head)
  assert.deepEqual(await service.plugin(), { installed: true, installedCommit: head.slice(0, 12), installedAt: '2026-01-01T00:00:00Z', outdated: false })
  write('f'.repeat(40))
  assert.equal((await service.plugin()).outdated, true)
  fs.rmSync(plugins)
  assert.deepEqual(await service.plugin(), { installed: false })
})

// ---- job runner (real child processes) ----

const step = (label: string, script: string) => ({ label, file: node, args: ['-e', script] })

test('a job runs its steps in order, keeps their output and ends succeeded', async () => {
  const jobs = createJobRunner({ cwd: os.tmpdir(), env: { PATH: process.env.PATH }, log: () => {} })
  const job = jobs.start('deneme', [step('bir', `console.log('one')`), step('iki', `console.log('two key ${'cd34'.repeat(10)}')`)])
  assert.equal(job.status, 'running')
  await until(() => jobs.get(job.id)?.status === 'succeeded', 'success')
  const done = jobs.get(job.id)!
  assert.deepEqual(done.steps.map((s) => s.status), ['succeeded', 'succeeded'])
  assert.deepEqual(done.output.filter((l) => !l.startsWith('$')).map((l) => l.replace(/••••/, 'K')), ['one', 'two key K'])
  assert.ok(done.finishedAt)
})

test('a token split across two output chunks is still hidden', async () => {
  const jobs = createJobRunner({ cwd: os.tmpdir(), env: { PATH: process.env.PATH }, log: () => {} })
  const script = `process.stdout.write('key ${'ab12'.repeat(5)}'); setTimeout(() => process.stdout.write('${'cd34'.repeat(7)} end\\n'), 150)`
  const job = jobs.start('bol', [step('s', script)])
  await until(() => jobs.get(job.id)?.status === 'succeeded', 'success')
  const text = jobs.get(job.id)!.output.join('\n')
  assert.doesNotMatch(text, /ab12ab12|cd34cd34/)
  assert.match(text, /key ••••.* end|key •••• end/)
})

test('a failing step fails the job and later steps never run', async () => {
  const jobs = createJobRunner({ cwd: os.tmpdir(), env: { PATH: process.env.PATH }, log: () => {} })
  const job = jobs.start('hata', [step('a', 'process.exit(2)'), step('b', `console.log('never')`)])
  await until(() => jobs.get(job.id)?.status === 'failed', 'failure')
  const done = jobs.get(job.id)!
  assert.deepEqual(done.steps.map((s) => s.status), ['failed', 'pending'])
  assert.ok(!done.output.includes('never'))
})

test('only one job runs at a time, and old jobs are dropped', async () => {
  const jobs = createJobRunner({ cwd: os.tmpdir(), env: { PATH: process.env.PATH }, maxJobs: 2, log: () => {} })
  const first = jobs.start('uzun', [step('x', 'setTimeout(()=>{},300)')])
  assert.equal(await status(Promise.resolve().then(() => jobs.start('ikinci', [step('y', '0')]))), 409)
  await until(() => jobs.get(first.id)?.status === 'succeeded', 'first done')
  jobs.start('b', [step('y', '0')])
  await until(() => jobs.list()[0].status === 'succeeded', 'b done')
  jobs.start('c', [step('y', '0')])
  await until(() => jobs.list()[0].status === 'succeeded', 'c done')
  assert.equal(jobs.list().length, 2)
  assert.equal(jobs.get(first.id), undefined)
})

test('a step that cannot start fails the job', async () => {
  const jobs = createJobRunner({ cwd: os.tmpdir(), env: {}, log: () => {} })
  const job = jobs.start('yok', [{ label: 'x', file: '/nonexistent/program', args: [] }])
  await until(() => jobs.get(job.id)?.status === 'failed', 'failure')
  assert.match(jobs.get(job.id)!.output.join('\n'), /başlatılamadı/)
})

// ---- dependencies ----

function project() {
  fs.mkdirSync(path.join(dir, 'node_modules', 'zod'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'node_modules', 'zod', 'package.json'), '{"version":"4.6.5"}')
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { zod: '^4.6.5', 'not-installed': '^1.0.0' }, devDependencies: { tsx: '^4.0.0' } }))
}

test('the dependency list merges package.json, installed versions and purposes', () => {
  project()
  const deps = createDepsService(dir, async () => ({ code: 0, stdout: '', stderr: '' })).list()
  assert.deepEqual(deps.map((d) => `${d.kind}:${d.name}:${d.installed ?? '-'}`), ['runtime:not-installed:-', 'runtime:zod:4.6.5', 'dev:tsx:-'])
  assert.match(deps.find((d) => d.name === 'zod')?.purpose ?? '', /MCP/)
})

test('only declared packages count as declared', () => {
  project()
  const service = createDepsService(dir, async () => ({ code: 0, stdout: '', stderr: '' }))
  assert.equal(service.isDeclared('zod'), true)
  assert.equal(service.isDeclared('left-pad'), false)
  assert.equal(service.isDeclared('--global'), false)
})

test('check parses npm outdated and npm audit even though they exit non-zero when something is found', async () => {
  project()
  const exec: Exec = async (_file, args) =>
    args[0] === 'outdated'
      ? { code: 1, stdout: JSON.stringify({ zod: { current: '4.6.5', wanted: '4.6.6', latest: '5.0.0' } }), stderr: '' }
      : { code: 1, stdout: JSON.stringify({ metadata: { vulnerabilities: { info: 0, low: 1, moderate: 2, high: 0, critical: 0, total: 3 } } }), stderr: '' }
  const service = createDepsService(dir, exec, () => new Date('2026-10-07T00:00:00Z'))
  const result = await service.check()
  assert.deepEqual(result.outdated.zod, { current: '4.6.5', wanted: '4.6.6', latest: '5.0.0' })
  assert.equal(result.audit?.total, 3)
  assert.equal(result.checkedAt, '2026-10-07T00:00:00.000Z')
  assert.deepEqual(result.problems, [])
  assert.equal(service.lastCheck(), result)
})

test('check reports what went wrong offline instead of throwing', async () => {
  project()
  const service = createDepsService(dir, async () => { throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org') })
  const result = await service.check()
  assert.deepEqual(result.outdated, {})
  assert.equal(result.audit, undefined)
  assert.equal(result.problems.length, 2)
  assert.match(result.problems[0], /ENOTFOUND/)
  const garbled = await createDepsService(dir, async () => ({ code: 0, stdout: 'not json', stderr: '' })).check()
  assert.ok(garbled.problems.length >= 1)
})

test('simultaneous dependency checks share one npm run', async () => {
  project()
  let runs = 0
  const exec: Exec = async () => { runs += 1; await wait(40); return { code: 0, stdout: '{}', stderr: '' } }
  const service = createDepsService(dir, exec)
  const [a, b] = await Promise.all([service.check(), service.check()])
  assert.equal(a, b)
  assert.equal(runs, 2, 'one outdated and one audit, not two of each')
  await service.check()
  assert.equal(runs, 4, 'a later check runs again')
})

test('the agent API address is always this machine, whatever .env says', () => {
  assert.equal(apiUrl({}), 'http://127.0.0.1:8787')
  assert.equal(apiUrl({ port: '9000' }), 'http://127.0.0.1:9000')
  assert.equal(apiUrl({ url: 'http://localhost:9100/' }), 'http://localhost:9100')
  for (const url of ['http://example.com:8787', 'http://169.254.169.254', 'file:///etc/passwd', 'not a url']) assert.equal(apiUrl({ url, port: '9000' }), 'http://127.0.0.1:9000', url)
  assert.equal(apiUrl({ port: 'abc' }), 'http://127.0.0.1:8787')
})

test('processes started by the panel do not inherit the editable settings, so .env stays the source of truth', () => {
  const env = childEnvironment({ PATH: '/bin', HOME: '/h', AGENT_API_PORT: '1111', AGENT_API_TOKEN: 'x', ANTHROPIC_API_KEY: 'k', MANAGE_PORT: '2', AGENT_API_URL: 'u', OTHER: 'keep', GONE: undefined })
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'OTHER', 'PATH'])
})
