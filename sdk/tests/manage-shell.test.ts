import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'

import { createItemStore } from '../src/manage/items.ts'
import { createManageServer, type ManageServerOptions } from '../src/manage/server.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import { sandboxedCommand } from '../src/manage/terminal/sandbox.ts'
import { createSessionManager, shellEnvironment, type SessionManager } from '../src/manage/terminal/sessions.ts'
import { createTicketStore } from '../src/manage/terminal/tickets.ts'
import { loadNodePty } from '../src/manage/terminal/pty.ts'

const skip = process.platform !== 'darwin' ? 'needs macOS (sandbox-exec, node-pty prebuilds)' : false
const TOKEN = 'shell-test-token-0123456789abcdef0123'
const KEY = 'shell-key-0123456789abcdef0123456789'

let root: string
let home: string
let started: { server: Server; base: string; manager: SessionManager }[] = []

async function start(extra: { idleMs?: number; maxSessions?: number; shell?: boolean } = {}) {
  const { shell = true } = extra
  const spawn = await loadNodePty()
  const manager = createSessionManager({
    spawn,
    command: sandboxedCommand('/bin/zsh', ['-f']),
    cwd: home,
    env: shellEnvironment({ ...process.env, HOME: home, AGENT_API_TOKEN: 'must-not-leak', npm_config_x: 'y' }),
    maxSessions: extra.maxSessions ?? 2,
    idleMs: extra.idleMs ?? 60_000,
    log: () => {},
  })
  const options: ManageServerOptions = {
    store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }),
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    token: TOKEN,
    log: () => {},
    ...(shell && { shell: { key: KEY, tickets: createTicketStore(), manager } }),
  }
  const server = createManageServer(options)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const entry = { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, manager }
  started = [...started, entry]
  return entry
}

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-shell-root-'))
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-shell-home-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
})
after(() => {
  for (const { server, manager } of started) {
    manager.closeAll()
    server.closeAllConnections()
    server.close()
  }
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
})

const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'x-shell-key': KEY }
const getTicket = async (base: string, extra: Record<string, string> = {}) =>
  fetch(base + '/api/terminal/ticket', { method: 'POST', headers: { ...headers, ...extra }, body: '{}' })

interface Terminal {
  ws: WebSocket
  output(): string
  exit(): { code: number } | undefined
  type(text: string): void
  waitFor(pattern: RegExp, ms?: number): Promise<void>
}

async function open(base: string, ticket?: string, wsHeaders: Record<string, string> = {}): Promise<Terminal> {
  const value = ticket ?? ((await (await getTicket(base)).json()) as { data: { ticket: string } }).data.ticket
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/terminal/ws?ticket=${value}`, { headers: { origin: base, ...wsHeaders } })
  let output = ''
  let exit: { code: number } | undefined
  ws.on('message', (raw) => {
    const message = JSON.parse(String(raw)) as { t: string; d?: string; code?: number }
    if (message.t === 'o') output += message.d
    if (message.t === 'x') exit = { code: message.code ?? -1 }
  })
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); ws.once('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`))) })
  const plain = () => output.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\r/g, '')
  return {
    ws,
    output: plain,
    exit: () => exit,
    type: (text) => ws.send(JSON.stringify({ t: 'i', d: text })),
    waitFor: async (pattern, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 25) {
        if (pattern.test(plain())) return
        await new Promise((r) => setTimeout(r, 25))
      }
      assert.fail(`timed out waiting for ${pattern}; got: ${JSON.stringify(plain().slice(-300))}`)
    },
  }
}

const rejected = (base: string, ticket: string, wsHeaders: Record<string, string> = {}) =>
  open(base, ticket, wsHeaders).then(
    () => 'connected',
    (error: Error) => error.message,
  )

test('the ticket route needs the panel token and the shell key', { skip }, async () => {
  const { base } = await start()
  assert.equal((await fetch(base + '/api/terminal/ticket', { method: 'POST', headers: { 'content-type': 'application/json', 'x-shell-key': KEY }, body: '{}' })).status, 401)
  assert.equal((await getTicket(base, { 'x-shell-key': 'wrong' })).status, 403)
  assert.equal((await fetch(base + '/api/terminal/ticket', { method: 'POST', headers: { authorization: headers.authorization, 'content-type': 'application/json' }, body: '{}' })).status, 403)
  assert.equal((await getTicket(base)).status, 200)
})

test('commands run in a real shell', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.type('echo hello-$((6*7))\r')
  await term.waitFor(/hello-42/)
  term.type('pwd\r')
  await term.waitFor(new RegExp(`${path.basename(home)}\\n`))
  term.ws.close()
})

test('the shell cannot become root: sudo, su, login and osascript are refused', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.type('echo uid=$(id -u)\r')
  await term.waitFor(new RegExp(`uid=${process.getuid?.()}`))
  assert.doesNotMatch(term.output(), /uid=0\b/)
  for (const command of ['sudo -n true', 'su -c id', 'login -h x', 'osascript -e "return 1"', '/usr/bin/sudo -n true', 'env sudo -n true']) {
    term.type(`${command}; echo done-${command.split(' ')[0].replace(/\W/g, '')}\r`)
    await term.waitFor(new RegExp(`done-${command.split(' ')[0].replace(/\W/g, '')}`))
  }
  const text = term.output()
  assert.ok((text.match(/not permitted/gi) ?? []).length >= 6, text.slice(-600))
  assert.doesNotMatch(text, /uid=0\b|password:/i)
  term.ws.close()
})

test('resizing reaches the shell', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.ws.send(JSON.stringify({ t: 'r', c: 100, r: 30 }))
  await new Promise((r) => setTimeout(r, 150))
  term.type('stty size\r')
  await term.waitFor(/\b30 100\b/)
  term.ws.close()
})

test('Ctrl+C interrupts a running command', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.type('sleep 1000\r')
  await new Promise((r) => setTimeout(r, 300))
  term.type('\x03')
  term.type('echo back-$((1+1))\r')
  await term.waitFor(/back-2/, 4000)
  term.ws.close()
})

test('when the shell exits the client gets the exit code and the connection closes', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.type('exit 3\r')
  await new Promise<void>((resolve) => term.ws.once('close', () => resolve()))
  assert.deepEqual(term.exit(), { code: 3 })
})

test('closing the connection ends the shell and its background jobs', { skip }, async () => {
  const { base, manager } = await start()
  const term = await open(base)
  term.type('sleep 7654321 & echo started-$((1+1))\r')
  await term.waitFor(/started-2/)
  assert.equal(manager.count(), 1)
  term.ws.close()
  const running = () => { try { return execFileSync('/usr/bin/pgrep', ['-f', 'sleep 7654321'], { encoding: 'utf8' }).trim() !== '' } catch { return false } }
  for (let i = 0; i < 100 && running(); i += 1) await new Promise((r) => setTimeout(r, 100))
  assert.equal(running(), false, 'the background job survived')
  assert.equal(manager.count(), 0)
})

test('the shell does not inherit the tokens or npm variables of the panel', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.type('echo "tok=${AGENT_API_TOKEN:-unset} npm=${npm_config_x:-unset} term=$TERM"\r')
  await term.waitFor(/tok=unset npm=unset term=xterm-256color/)
  term.ws.close()
})

test('a ticket cannot be used twice, and a bad ticket is refused', { skip }, async () => {
  const { base } = await start()
  const { data } = (await (await getTicket(base)).json()) as { data: { ticket: string } }
  const first = await open(base, data.ticket)
  first.ws.close()
  assert.match(await rejected(base, data.ticket), /40[13]/)
  assert.match(await rejected(base, 'f'.repeat(48)), /40[13]/)
  assert.match(await rejected(base, ''), /40[013]/)
})

test('connections from another origin or host are refused', { skip }, async () => {
  const { base } = await start()
  const ticket = async () => ((await (await getTicket(base)).json()) as { data: { ticket: string } }).data.ticket
  assert.match(await rejected(base, await ticket(), { origin: 'http://evil.example' }), /403/)
  assert.match(await rejected(base, await ticket(), { host: 'evil.example' }), /403/)
})

test('only a limited number of sessions can be open', { skip }, async () => {
  const { base } = await start({ maxSessions: 2 })
  const a = await open(base)
  const b = await open(base)
  assert.equal((await getTicket(base)).status, 429)
  a.ws.close()
  b.ws.close()
})

test('an idle session is closed', { skip }, async () => {
  const { base, manager } = await start({ idleMs: 400 })
  const term = await open(base)
  await new Promise<void>((resolve) => term.ws.once('close', () => resolve()))
  assert.equal(manager.count(), 0)
})

test('oversized or malformed messages do not run anything and do not crash the server', { skip }, async () => {
  const { base } = await start()
  const term = await open(base)
  term.ws.send('not json')
  term.ws.send(JSON.stringify({ t: 'i', d: 5 }))
  term.ws.send(JSON.stringify({ t: 'zzz' }))
  term.type('echo still-$((2+3))\r')
  await term.waitFor(/still-5/)
  term.ws.send('x'.repeat(300_000))
  await new Promise<void>((resolve) => term.ws.once('close', () => resolve()))
})

test('without the shell option there is no ticket route and no WebSocket', { skip }, async () => {
  const { base } = await start({ shell: false })
  assert.equal((await getTicket(base)).status, 404)
  assert.match(await rejected(base, 'a'.repeat(48)), /40[0-9]|socket hang up|ECONNRESET/)
  const meta = (await (await fetch(base + '/api/meta', { headers: { authorization: headers.authorization } })).json()) as { data: { shellEnabled: boolean } }
  assert.equal(meta.data.shellEnabled, false)
})

test('meta says when the shell is on and the page policy allows styles for the terminal only then', { skip }, async () => {
  const on = await start()
  const meta = (await (await fetch(on.base + '/api/meta', { headers: { authorization: headers.authorization } })).json()) as { data: { shellEnabled: boolean } }
  assert.equal(meta.data.shellEnabled, true)
  const csp = (await fetch(on.base + '/')).headers.get('content-security-policy') ?? ''
  assert.match(csp, /style-src 'self' 'unsafe-inline'/)
  assert.equal(csp.split('; ').find((d) => d.startsWith('script-src ')), "script-src 'self'")
  const off = await start({ shell: false })
  assert.doesNotMatch((await fetch(off.base + '/')).headers.get('content-security-policy') ?? '', /unsafe-inline/)
})

// The real sandbox on a made-up home folder and repository, so no file of the person is touched.
test('the real sandbox refuses to change startup files and launch folders, and to read the repository .env, but allows ordinary work', { skip }, async () => {
  const { execFileSync } = await import('node:child_process')
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-real-')))
  const home = path.join(root, 'home')
  const repo = path.join(root, 'repo')
  fs.mkdirSync(path.join(home, 'Library', 'LaunchAgents'), { recursive: true })
  fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
  fs.mkdirSync(repo)
  fs.writeFileSync(path.join(home, '.zshrc'), 'export A=1\n')
  fs.writeFileSync(path.join(repo, '.env'), 'AGENT_API_TOKEN=secret\n')
  fs.writeFileSync(path.join(repo, '.env.example'), '# example\n')
  const sh = (script: string, ...args: string[]): { code: number; out: string } => {
    const command = sandboxedCommand('/bin/sh', ['-c', script, 'sh', ...args], { home, repoRoot: repo })
    try {
      return { code: 0, out: execFileSync(command.file, [...command.args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
    } catch (error) {
      const failure = error as { status?: number; stderr?: string }
      return { code: failure.status ?? 1, out: String(failure.stderr ?? '') }
    }
  }
  try {
    for (const file of ['.zshrc', '.zprofile', '.ssh/authorized_keys', 'Library/LaunchAgents/evil.plist']) {
      const outcome = sh('echo x >> "$1"', path.join(home, file))
      assert.notEqual(outcome.code, 0, `${file} was changed`)
      assert.match(outcome.out, /not permitted/i, file)
    }
    assert.equal(fs.readFileSync(path.join(home, '.zshrc'), 'utf8'), 'export A=1\n', 'the startup file is as it was')
    assert.equal(fs.existsSync(path.join(home, 'Library', 'LaunchAgents', 'evil.plist')), false)

    assert.equal(sh('cat "$1"', path.join(home, '.zshrc')).out, 'export A=1\n', 'a startup file can be read')
    assert.notEqual(sh('cat "$1"', path.join(repo, '.env')).code, 0, 'the repository .env cannot be read')
    assert.match(sh('echo x >> "$1"', path.join(repo, '.env')).out, /not permitted/i, 'nor changed')
    assert.equal(sh('cat "$1"', path.join(repo, '.env.example')).out, '# example\n', 'the example file can be read')

    const ordinary = sh('echo done > "$1" && cat "$1"', path.join(home, '.zsh_history'))
    assert.deepEqual([ordinary.code, ordinary.out], [0, 'done\n'], 'other files of the home folder can be written')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
