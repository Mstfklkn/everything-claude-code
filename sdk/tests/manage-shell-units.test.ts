import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createTicketStore } from '../src/manage/terminal/tickets.ts'
import { PRIVILEGE_BINARIES, buildProfile, sandboxedCommand, selfTest, type Run } from '../src/manage/terminal/sandbox.ts'

test('a ticket works once', () => {
  const tickets = createTicketStore()
  const ticket = tickets.issue()
  assert.match(ticket, /^[0-9a-f]{48}$/)
  assert.equal(tickets.redeem(ticket), true)
  assert.equal(tickets.redeem(ticket), false)
})

test('unknown, empty and non-string tickets are refused', () => {
  const tickets = createTicketStore()
  for (const value of ['', 'nope', '0'.repeat(48), undefined, null, 5] as unknown[]) assert.equal(tickets.redeem(value as string), false)
})

test('a ticket expires', () => {
  let now = 1_000
  const tickets = createTicketStore({ ttlMs: 10_000, now: () => now })
  const ticket = tickets.issue()
  now += 10_001
  assert.equal(tickets.redeem(ticket), false)
})

test('the store keeps only a bounded number of open tickets', () => {
  const tickets = createTicketStore({ max: 3 })
  const issued = [tickets.issue(), tickets.issue(), tickets.issue(), tickets.issue()]
  assert.equal(tickets.redeem(issued[0]), false)
  assert.equal(tickets.redeem(issued[3]), true)
})

test('the profile keeps everything allowed except the privilege gateways', () => {
  const profile = buildProfile()
  assert.match(profile, /^\(version 1\)\(allow default\)/)
  for (const binary of PRIVILEGE_BINARIES) assert.ok(profile.includes(`(literal "${binary}")`), binary)
  for (const name of ['sudo', 'su', 'login', 'osascript', 'launchctl', 'open']) assert.ok(PRIVILEGE_BINARIES.some((b) => b.endsWith(`/${name}`)), name)
})

test('the profile keeps the shell from asking launchd, LaunchServices or Apple Events to act outside the sandbox', () => {
  const profile = buildProfile()
  assert.match(profile, /\(deny mach-lookup [^)]*\(global-name "com\.apple\.coreservices\.launchservicesd"\)/)
  assert.match(profile, /\(global-name "com\.apple\.coreservices\.appleevents"\)/)
})

test('the profile lets the shell read but not change the startup files, the launch folders and authorized_keys of the home folder', () => {
  const profile = buildProfile({ home: '/Users/someone' })
  const writeRule = profile.match(/\(deny file-write\* ([^]*?)\)(?=\(deny|$)/)?.[1] ?? ''
  for (const file of ['.zshrc', '.zprofile', '.zshenv', '.zlogin', '.bashrc', '.bash_profile', '.profile', '.ssh/authorized_keys']) assert.ok(writeRule.includes(`(literal "/Users/someone/${file}")`), file)
  for (const folder of ['/Users/someone/Library/LaunchAgents', '/Library/LaunchAgents', '/Library/LaunchDaemons']) assert.ok(writeRule.includes(`(subpath "${folder}")`), folder)
  assert.doesNotMatch(profile, /file-read\*/, 'no read is blocked without a repository')
})

test('with a repository the shell can neither read nor change its .env files; example files stay readable', () => {
  const profile = buildProfile({ home: '/h', repoRoot: '/repo' })
  assert.ok(profile.includes('(deny file-read* file-write* (literal "/repo/.env") (literal "/repo/.env.bak"))'))
  assert.equal(profile.includes('.env.example'), false)
})

test('a path with a quote or a backslash cannot break out of the profile', () => {
  const profile = buildProfile({ home: '/Users/a"b\\c' })
  assert.ok(profile.includes('(literal "/Users/a\\"b\\\\c/.zshrc")'), profile.slice(-400))
})

test('the shell command is wrapped by sandbox-exec with the profile', () => {
  const command = sandboxedCommand('/bin/zsh', ['-l'], { repoRoot: '/repo' })
  assert.equal(command.file, '/usr/bin/sandbox-exec')
  assert.deepEqual(command.args.slice(0, 1), ['-p'])
  assert.equal(command.args[1], buildProfile({ repoRoot: '/repo' }))
  assert.deepEqual(command.args.slice(2), ['/bin/zsh', '-l'])
})

const result = (code: number, stdout = '', stderr = '') => ({ code, stdout, stderr })

function fakeRun(overrides: Partial<Record<'echo' | 'startup' | 'secret' | 'sandboxSudo' | 'plainSudo' | 'sudoList', ReturnType<typeof result>>> = {}): Run {
  return async (file, args) => {
    if (file === '/usr/bin/sandbox-exec' && args.includes('/bin/echo')) return overrides.echo ?? result(0, 'ok\n')
    if (file === '/usr/bin/sandbox-exec' && args.includes('/bin/sh')) return overrides.startup ?? result(1, '', 'sh: /h/.zshrc: Operation not permitted')
    if (file === '/usr/bin/sandbox-exec' && args.includes('/bin/cat')) return overrides.secret ?? result(1, '', 'cat: /repo/.env: Operation not permitted')
    if (file === '/usr/bin/sandbox-exec') return overrides.sandboxSudo ?? result(71, '', "sandbox-exec: execvp() of '/usr/bin/sudo' failed: Operation not permitted")
    if (args.includes('-l')) return overrides.sudoList ?? result(1, '', 'sudo: a password is required')
    return overrides.plainSudo ?? result(1, '', 'sudo: a password is required')
  }
}

test('the self test passes when the sandbox blocks sudo and sudo needs a password', async () => {
  assert.deepEqual(await selfTest({ run: fakeRun(), platform: 'darwin' }), { ok: true })
})

test('the self test fails closed in every other case', async () => {
  const cases: [string, Parameters<typeof selfTest>[0], RegExp][] = [
    ['not macOS', { run: fakeRun(), platform: 'linux' }, /macOS/],
    ['sandbox cannot run commands', { run: fakeRun({ echo: result(1, '', 'sandbox_apply: Operation not permitted') }), platform: 'darwin' }, /sandbox/i],
    ['sandbox lets sudo through', { run: fakeRun({ sandboxSudo: result(1, '', 'sudo: a password is required') }), platform: 'darwin' }, /does not block/i],
    ['sandbox lets a startup file be changed', { run: fakeRun({ startup: result(0) }), platform: 'darwin', home: '/h' }, /startup files/i],
    ['sandbox lets the .env be read', { run: fakeRun({ secret: result(0, 'AGENT_API_TOKEN=x') }), platform: 'darwin', home: '/h', repoRoot: path.resolve(import.meta.dirname, '../..') }, /\.env/],
    ['passwordless sudo', { run: fakeRun({ plainSudo: result(0) }), platform: 'darwin' }, /without a password/i],
    ['passwordless sudo for some commands', { run: fakeRun({ sudoList: result(0, '(root) NOPASSWD: /usr/bin/make\n') }), platform: 'darwin' }, /without a password/i],
    ['sandbox-exec missing', { run: async () => { throw new Error('ENOENT') }, platform: 'darwin' }, /sandbox/i],
  ]
  for (const [label, options, reason] of cases) {
    const outcome = await selfTest(options)
    assert.equal(outcome.ok, false, label)
    assert.match((outcome as { reason: string }).reason, reason, label)
  }
})

test('the real self test passes on this machine (macOS only), with the repository named', { skip: process.platform !== 'darwin' }, async () => {
  assert.deepEqual(await selfTest({ repoRoot: path.resolve(import.meta.dirname, '../..') }), { ok: true })
})

import { createSessionManager, shellEnvironment, type PtyProcess, type Sink } from '../src/manage/terminal/sessions.ts'

function fakePty() {
  const state = { paused: 0, resumed: 0, written: [] as string[], emit: (_data: string) => {}, exit: (_code: number) => {} }
  const pty: PtyProcess = {
    pid: 2_000_000_000,
    write: (data) => void state.written.push(data),
    resize: () => {},
    pause: () => void (state.paused += 1),
    resume: () => void (state.resumed += 1),
    kill: () => {},
    onData: (listener) => void (state.emit = listener),
    onExit: (listener) => void (state.exit = listener),
  }
  return { state, pty }
}

function manager(pty: PtyProcess, overrides: { maxSessions?: number } = {}) {
  return createSessionManager({ spawn: () => pty, command: { file: '/bin/zsh', args: [] }, cwd: '/', env: {}, log: () => {}, ...overrides })
}

test('a slow browser pauses the shell and the shell resumes when it catches up', async () => {
  const { state, pty } = fakePty()
  let backlog = 0
  const sink: Sink = { send: () => {}, backlog: () => backlog, close: () => {} }
  manager(pty).open(sink)
  backlog = 2 * 1024 * 1024
  state.emit('lots of output')
  assert.equal(state.paused, 1)
  state.emit('more output while paused')
  assert.equal(state.paused, 1, 'paused only once')
  backlog = 0
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(state.resumed, 1)
})

test('input is validated before it reaches the shell', () => {
  const { state, pty } = fakePty()
  const handle = manager(pty).open({ send: () => {}, backlog: () => 0, close: () => {} })!
  handle.input('ls\r')
  for (const bad of [5, null, undefined, '', 'x'.repeat(70_000), { a: 1 }]) handle.input(bad)
  assert.deepEqual(state.written, ['ls\r'])
})

test('the manager refuses to open more sessions than allowed and frees the slot when one ends', () => {
  const { state, pty } = fakePty()
  const sessions = manager(pty, { maxSessions: 1 })
  const sink: Sink = { send: () => {}, backlog: () => 0, close: () => {} }
  assert.ok(sessions.open(sink))
  assert.equal(sessions.open(sink), undefined)
  state.exit(0)
  assert.equal(sessions.count(), 0)
  assert.ok(sessions.open(sink))
})

test('the shell environment drops the panel secrets, anything that looks like a secret, and npm variables, and sets the terminal type', () => {
  const env = shellEnvironment({ PATH: '/bin', HOME: '/h', AGENT_API_TOKEN: 'secret', MANAGE_PORT: '1', npm_config_x: 'y', INIT_CWD: '/x', NODE_OPTIONS: '--x', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', GITHUB_TOKEN: 't', AWS_SECRET_ACCESS_KEY: 's', DB_PASSWORD: 'p', MY_API_KEY: 'k', KEYBOARD: 'us', TOKENIZER_MODE: 'x', SSH_AUTH_SOCK: '/s', EMPTY: undefined })
  assert.deepEqual(Object.keys(env).sort(), ['COLORTERM', 'HOME', 'KEYBOARD', 'LANG', 'PATH', 'SSH_AUTH_SOCK', 'TERM', 'TOKENIZER_MODE'])
  assert.equal(env.TERM, 'xterm-256color')
})
