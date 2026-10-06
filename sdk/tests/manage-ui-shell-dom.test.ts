import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { SHELL_KEY, TOKEN, ADMIN, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { byId, closePages, openPage, query, ready, type, until } from './helpers/page.ts'

let plain: Fixture
let withShell: Fixture

before(async () => {
  plain = await startConsole()
  withShell = await startConsole({ shell: true })
})
after(() => [plain, withShell].forEach((f) => f.close()))
afterEach(() => closePages())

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

const open = async (which: Fixture, hash: string) => {
  FakeSocket.all = []
  const dom = await openPage(which.base, hash, {
    extra: (win) => {
      win.Terminal = FakeTerminal
      win.FitAddon = { FitAddon: class { fit() {} } }
      win.WebSocket = FakeSocket
      win.ResizeObserver = class { constructor(callback: () => void) { observerCallback = callback } observe() {} disconnect() {} }
    },
  })
  await ready(dom)
  return dom
}
const openShellPane = async (dom: Awaited<ReturnType<typeof open>>) => {
  byId(dom, 'dock-tab-shell').click === undefined || (dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => FakeSocket.all.length === 1 && FakeSocket.all[0].readyState === 1, 'socket open')
  return FakeSocket.all[0]
}
const keys = (shell: string) => `#token=${TOKEN}&admin=${ADMIN}${shell ? `&shell=${shell}` : ''}`

const openTerminal = (dom: Awaited<ReturnType<typeof open>>) =>
  (dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()

const submit = (dom: Awaited<ReturnType<typeof open>>, line: string) => {
  type(dom, byId(dom, 'dock-input') as HTMLInputElement, line)
  byId(dom, 'dock-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
}

test('without the shell option the Kabuk tab is still there and says how to turn the shell on', async () => {
  const dom = await open(plain, keys(''))
  assert.equal(byId(dom, 'dock-tab-shell').hidden, false)
  openTerminal(dom)
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => /--allow-shell/.test(byId(dom, 'shell').textContent ?? ''), 'explanation')
  assert.match(byId(dom, 'shell').textContent ?? '', /npm run sdk:manage -- --allow-shell/)
  assert.equal(FakeSocket.all.length, 0, 'nothing is opened')
  assert.equal(byId(dom, 'dock-reconnect').hidden, true, 'there is nothing to reconnect to')
})

const textAfter = (dom: Awaited<ReturnType<typeof open>>, marker: string) => (byId(dom, 'term').textContent ?? '').split(marker)[1] ?? ''

test('a real command typed into the output pane points to the shell, or to how to enable it', async () => {
  const off = await open(plain, keys(''))
  openTerminal(off)
  submit(off, 'ls')
  await until(() => /Bilinmeyen komut: ls/.test(byId(off, 'term').textContent ?? ''), 'refusal')
  assert.match(textAfter(off, '$ ls'), /Kabuk kapalı.*--allow-shell/)

  const on = await open(withShell, keys(SHELL_KEY))
  openTerminal(on)
  submit(on, 'git status')
  await until(() => /Bilinmeyen komut: git/.test(byId(on, 'term').textContent ?? ''), 'refusal')
  assert.match(textAfter(on, '$ git status'), /Kabuk sekmesine geçin/)

  const noKey = await open(withShell, keys(''))
  openTerminal(noKey)
  submit(noKey, 'pwd')
  await until(() => /Bilinmeyen komut: pwd/.test(byId(noKey, 'term').textContent ?? ''), 'refusal')
  assert.match(textAfter(noKey, '$ pwd'), /&shell=/)
})

test('a typo in a real command name still gets the plain help hint, not a shell hint', async () => {
  const dom = await open(plain, keys(''))
  openTerminal(dom)
  submit(dom, 'run')
  await until(() => /Kullanım: run/.test(byId(dom, 'term').textContent ?? ''), 'usage')
  assert.doesNotMatch(textAfter(dom, '$ run'), /Kabuk kapalı/)
})

test('going back to the output pane puts the cursor in the command line', async () => {
  const dom = await open(withShell, keys(SHELL_KEY))
  await openShellPane(dom)
  byId(dom, 'dock-tab-out').focus() // a real click leaves the focus on the tab button
  byId(dom, 'dock-tab-out').click()
  assert.equal(dom.window.document.activeElement, byId(dom, 'dock-input'))
})

test('with the shell on, opening the tab asks for a ticket and connects to the WebSocket', async () => {
  const dom = await open(withShell, keys(SHELL_KEY))
  assert.equal(byId(dom, 'dock-tab-shell').hidden, false)
  const socket = await openShellPane(dom)
  assert.match(socket.url, /^ws:\/\/127\.0\.0\.1:\d+\/api\/terminal\/ws\?ticket=[0-9a-f]{48}$/)
  assert.equal(FakeTerminal.last.opened, true)
  assert.equal(byId(dom, 'shell').hidden, false)
  assert.equal(byId(dom, 'term').hidden, true)
  assert.equal(dom.window.location.hash, '', 'none of the keys stays in the address bar')
})

test('typing goes to the shell as input and shell output is written to the screen', async () => {
  const dom = await open(withShell, keys(SHELL_KEY))
  const socket = await openShellPane(dom)
  FakeTerminal.last.type('ls\r')
  assert.deepEqual(socket.sent.map((s) => JSON.parse(s)).filter((m) => m.t === 'i'), [{ t: 'i', d: 'ls\r' }])
  socket.receive({ t: 'o', d: 'file-a  file-b\r\n' })
  assert.deepEqual(FakeTerminal.last.written, ['file-a  file-b\r\n'])
})

test('the size of the screen is sent to the shell, also when the window changes', async () => {
  const dom = await open(withShell, keys(SHELL_KEY))
  const socket = await openShellPane(dom)
  FakeTerminal.last.cols = 120
  FakeTerminal.last.rows = 40
  observerCallback?.()
  const resizes = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.t === 'r')
  assert.deepEqual(resizes[resizes.length - 1], { t: 'r', c: 120, r: 40 })
})

test('when the shell exits the exit code is shown and the page offers to reconnect', async () => {
  const dom = await open(withShell, keys(SHELL_KEY))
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
  const dom = await open(withShell, keys(SHELL_KEY))
  await openShellPane(dom)
  byId(dom, 'dock-tab-out').click()
  assert.equal(byId(dom, 'shell').hidden, true)
  assert.equal(byId(dom, 'term').hidden, false)
})

test('without the shell key in the address the pane explains what to do and never connects', async () => {
  const dom = await open(withShell, keys(''))
  ;(dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  FakeSocket.all = []
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => /Kabuk anahtarı yok/.test(byId(dom, 'shell').textContent ?? ''), 'explanation')
  assert.equal(FakeSocket.all.length, 0)
})

test('a refused ticket is reported in the pane', async () => {
  const dom = await open(withShell, keys('wrong-key'))
  ;(dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  ;(byId(dom, 'dock-tab-shell') as HTMLButtonElement).click()
  await until(() => /Kabuk açılamadı: Forbidden/.test(byId(dom, 'shell').textContent ?? ''), 'refusal')
  assert.equal(query(dom, '.banner.error') !== null, true)
})
