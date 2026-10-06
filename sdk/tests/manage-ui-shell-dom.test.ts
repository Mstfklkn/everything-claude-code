import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { JSDOM } from 'jsdom'

import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'
import { createTicketStore } from '../src/manage/terminal/tickets.ts'
import type { SessionManager } from '../src/manage/terminal/sessions.ts'

const TOKEN = 'shell-dom-token-0123456789abcdef0123'
const KEY = 'shell-dom-key-0123456789abcdef012345'
const idleManager: SessionManager = { open: () => undefined, count: () => 0, closeAll: () => {} }

let root: string
let servers: { plain: Server; shell: Server }
let bases: { plain: string; shell: string }

const listen = async (shell: boolean) => {
  const server = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }),
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    token: TOKEN,
    log: () => {},
    ...(shell && { shell: { key: KEY, tickets: createTicketStore(), manager: idleManager } }),
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-shell-dom-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), '---\nname: planner\ndescription: Plans.\ntools: Read\n---\n\nbody\n')
  const [plain, shell] = [await listen(false), await listen(true)]
  servers = { plain: plain.server, shell: shell.server }
  bases = { plain: plain.base, shell: shell.base }
})
after(() => {
  for (const server of Object.values(servers)) {
    server.closeAllConnections()
    server.close()
  }
  fs.rmSync(root, { recursive: true, force: true })
})

class FakeSocket {
  static all: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
    setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0)
  }
  send(data: string) { this.sent.push(data) }
  close() { this.readyState = 3; this.onclose?.() }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }) }
}

class FakeTerminal {
  static last: FakeTerminal
  cols = 90
  rows = 28
  written: string[] = []
  opened = false
  focused = false
  private dataListener?: (data: string) => void
  constructor() { FakeTerminal.last = this }
  loadAddon() {}
  open() { this.opened = true }
  focus() { this.focused = true }
  write(data: string) { this.written.push(data) }
  clear() { this.written = [] }
  getSelection() { return 'selected text' }
  onData(listener: (data: string) => void) { this.dataListener = listener }
  type(data: string) { this.dataListener?.(data) }
}

let observerCallback: (() => void) | undefined

async function openPage(which: 'plain' | 'shell', hash: string): Promise<JSDOM> {
  const base = bases[which]
  const html = await (await fetch(base + '/')).text()
  const dom = new JSDOM(html, { url: base + '/' + hash, runScripts: 'outside-only', pretendToBeVisual: true })
  const win = dom.window as unknown as Record<string, unknown>
  win.TextDecoder = TextDecoder
  win.fetch = (input: string, init?: RequestInit) => fetch(new URL(input, base), init)
  win.Terminal = FakeTerminal
  win.FitAddon = { FitAddon: class { fit() {} } }
  win.WebSocket = FakeSocket
  win.ResizeObserver = class { constructor(callback: () => void) { observerCallback = callback } observe() {} }
  dom.window.eval(await (await fetch(base + '/commands.js')).text())
  dom.window.eval(await (await fetch(base + '/app.js')).text())
  return dom
}

const until = async (check: () => boolean, label: string) => {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.fail(`timed out waiting for: ${label}`)
}
const byId = (dom: JSDOM, id: string) => dom.window.document.getElementById(id) as HTMLElement

async function openShellPane(dom: JSDOM): Promise<FakeSocket> {
  await until(() => (dom.window.document.body.textContent ?? '').includes('planner'), 'page')
  FakeSocket.all = []
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => FakeSocket.all.length === 1 && FakeSocket.all[0].readyState === 1, 'socket open')
  return FakeSocket.all[0]
}

test('without the shell option the Kabuk tab is not offered', async () => {
  const dom = await openPage('plain', `#token=${TOKEN}`)
  await until(() => (dom.window.document.body.textContent ?? '').includes('planner'), 'page')
  assert.equal(byId(dom, 'dock-tabs').hidden, true)
})

test('with the shell on, the tab is offered and opening it asks for a ticket and connects to the WebSocket', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=${KEY}`)
  await until(() => !byId(dom, 'dock-tabs').hidden, 'tabs')
  const socket = await openShellPane(dom)
  assert.match(socket.url, /^ws:\/\/127\.0\.0\.1:\d+\/api\/terminal\/ws\?ticket=[0-9a-f]{48}$/)
  assert.equal(FakeTerminal.last.opened, true)
  assert.equal(byId(dom, 'shell').hidden, false)
  assert.equal(byId(dom, 'term').hidden, true)
  assert.equal(dom.window.location.hash, '', 'neither key stays in the address bar')
})

test('typing goes to the shell as input and shell output is written to the screen', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=${KEY}`)
  const socket = await openShellPane(dom)
  FakeTerminal.last.type('ls\r')
  assert.deepEqual(socket.sent.map((s) => JSON.parse(s)).filter((m) => m.t === 'i'), [{ t: 'i', d: 'ls\r' }])
  socket.receive({ t: 'o', d: 'file-a  file-b\r\n' })
  assert.deepEqual(FakeTerminal.last.written, ['file-a  file-b\r\n'])
})

test('the size of the screen is sent to the shell, also when the window changes', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=${KEY}`)
  const socket = await openShellPane(dom)
  FakeTerminal.last.cols = 120
  FakeTerminal.last.rows = 40
  observerCallback?.()
  const resizes = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.t === 'r')
  assert.deepEqual(resizes[resizes.length - 1], { t: 'r', c: 120, r: 40 })
})

test('when the shell exits the exit code is shown and the page offers to reconnect', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=${KEY}`)
  const socket = await openShellPane(dom)
  assert.equal(byId(dom, 'dock-reconnect').hidden, true)
  socket.receive({ t: 'x', code: 3 })
  assert.match(FakeTerminal.last.written.join(''), /çıkış kodu 3/)
  socket.close()
  assert.equal(byId(dom, 'dock-reconnect').hidden, false)
  byId(dom, 'dock-reconnect').click()
  await until(() => FakeSocket.all.length === 2, 'second socket')
})

test('switching back to the output pane hides the shell', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=${KEY}`)
  await openShellPane(dom)
  byId(dom, 'dock-tab-out').click()
  assert.equal(byId(dom, 'shell').hidden, true)
  assert.equal(byId(dom, 'term').hidden, false)
})

test('without the shell key in the address the pane explains what to do and never connects', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}`)
  await until(() => !byId(dom, 'dock-tabs').hidden, 'tabs')
  FakeSocket.all = []
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => /Kabuk anahtarı yok/.test(byId(dom, 'shell').textContent ?? ''), 'explanation')
  assert.equal(FakeSocket.all.length, 0)
})

test('a refused ticket is reported in the pane', async () => {
  const dom = await openPage('shell', `#token=${TOKEN}&shell=wrong-key`)
  await until(() => !byId(dom, 'dock-tabs').hidden, 'tabs')
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => /Kabuk açılamadı: Forbidden/.test(byId(dom, 'shell').textContent ?? ''), 'refusal')
})
