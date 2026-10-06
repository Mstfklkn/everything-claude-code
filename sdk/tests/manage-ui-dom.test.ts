import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { JSDOM } from 'jsdom'

import type { AgentClient } from '../src/client/client.ts'
import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createDiskRegistry } from '../src/registry/disk-registry.ts'

const TOKEN = 'dom-test-token-0123456789abcdef012345'
const AGENT = '---\nname: planner\ndescription: Plans things.\ntools: Read, Grep, Glob\nmodel: opus\n---\n\nYou are a planner.\n'

let root: string
let server: Server
let base: string

let breakStream = false
let manyEvents = false
let polls = 0

const client: AgentClient = {
  listAgents: async () => [],
  startRun: async () => ({ id: 'r1', agent: 'planner', task: 't', status: 'running', createdAt: 1 }),
  getRun: async (id) => {
    polls += 1
    return { id, agent: 'planner', task: 't', status: 'succeeded', result: 'the <b>plan</b>', createdAt: 1 }
  },
  cancelRun: async (id) => ({ id, agent: 'planner', task: 't', status: 'cancelled', createdAt: 1 }),
  streamEvents: async function* () {
    if (breakStream) throw new Error('stream down')
    if (manyEvents) {
      for (let i = 1; i <= 2100; i += 1) yield { seq: i, type: 'message', data: { kind: 'tool', name: `Tool${i}` } }
      yield { seq: 2101, type: 'status', data: { status: 'succeeded' } }
      return
    }
    yield { seq: 1, type: 'status', data: { status: 'running' } }
    yield { seq: 2, type: 'message', data: { kind: 'tool', name: 'Read' } }
    yield { seq: 3, type: 'message', data: { kind: 'text', text: 'Working on <i>it</i>' } }
    yield { seq: 4, type: 'status', data: { status: 'succeeded' } }
  },
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-dom-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), AGENT)
  server = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'modified', diff: async () => '+ added line' } }),
    registry: createDiskRegistry({ agentsDir: path.join(root, 'agents') }),
    client,
    token: TOKEN,
    log: () => {},
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function openPage(hash = `#token=${TOKEN}`): Promise<JSDOM> {
  const html = await (await fetch(base + '/')).text()
  const dom = new JSDOM(html, {
    url: base + '/' + hash,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const win = dom.window as unknown as Record<string, unknown>
  win.TextDecoder = TextDecoder
  win.fetch = (input: string, init?: RequestInit & { signal?: AbortSignal }) => {
    // jsdom's AbortSignal is not Node's, so bridge it.
    const bridge = new AbortController()
    init?.signal?.addEventListener('abort', () => bridge.abort())
    return fetch(new URL(input, base), { ...init, signal: bridge.signal })
  }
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

const text = (dom: JSDOM) => dom.window.document.body.textContent ?? ''
const click = (dom: JSDOM, match: (el: Element) => boolean) => {
  const target = [...dom.window.document.querySelectorAll('button')].find(match)
  assert.ok(target, 'button not found')
  ;(target as HTMLElement).click()
}

test('without a token it explains how to get one', async () => {
  const dom = await openPage('')
  await until(() => /Oturum anahtarı yok/.test(text(dom)), 'auth help')
})

test('the token is removed from the address bar after loading', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  assert.equal(dom.window.location.hash, '')
})

test('lists agents, opens one and shows its fields', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent?.startsWith('planner') === true)
  await until(() => text(dom).includes('İçerik (talimat metni)'), 'editor')
  const doc = dom.window.document
  assert.equal((doc.querySelector('textarea[name="body"]') as HTMLTextAreaElement).value, 'You are a planner.')
  assert.equal((doc.querySelector('select[name="model"]') as HTMLSelectElement).value, 'opus')
  assert.match(text(dom), /değişmiş \(git\)/)
})

test('saving writes the edited description to disk', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent?.startsWith('planner') === true)
  await until(() => dom.window.document.querySelector('input[name="description"]') !== null, 'editor')
  ;(dom.window.document.querySelector('input[name="description"]') as HTMLInputElement).value = 'Plans carefully.'
  click(dom, (b) => b.textContent === 'Kaydet')
  await until(() => /Kaydedildi/.test(text(dom)), 'save message')
  assert.match(fs.readFileSync(path.join(root, 'agents/planner.md'), 'utf8'), /^description: Plans carefully\.$/m)
})

test('granting a risky tool asks for confirmation and a refusal is shown, not hidden', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent?.startsWith('planner') === true)
  await until(() => dom.window.document.querySelector('[data-list="tools"]') !== null, 'tool list')
  const bash = [...dom.window.document.querySelectorAll('[data-list="tools"] input')].find((i) => (i as HTMLInputElement).value === 'Bash') as HTMLInputElement
  bash.checked = true
  bash.dispatchEvent(new dom.window.Event('change'))
  await until(() => /şunları veriyor: Bash/.test(text(dom)), 'confirmation row')
  click(dom, (b) => b.textContent === 'Kaydet')
  await until(() => /confirmation/.test(text(dom)), 'server refusal')
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'agents/planner.md'), 'utf8'), /Bash/)
})

test('creating an agent through the form', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent === '+ Yeni')
  const doc = dom.window.document
  const set = (name: string, value: string) => ((doc.querySelector(`[name="${name}"]`) as HTMLInputElement).value = value)
  set('name', 'sql-reviewer')
  set('description', 'Reviews SQL migrations. Use PROACTIVELY when a migration file changes.')
  set('role', 'a migration reviewer')
  set('steps', 'Read the migration\nCheck locks')
  click(dom, (b) => b.textContent === 'Oluştur')
  await until(() => /Oluşturuldu/.test(text(dom)), 'created message')
  assert.match(fs.readFileSync(path.join(root, 'agents/sql-reviewer.md'), 'utf8'), /2\. Check locks/)
})

async function startRunFromTab(dom: JSDOM): Promise<void> {
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent === 'Çalıştır')
  await until(() => dom.window.document.querySelector('textarea') !== null, 'run tab')
  ;(dom.window.document.querySelector('textarea') as HTMLTextAreaElement).value = 'plan it'
  click(dom, (b) => b.textContent === 'Çalıştır' && b.classList.contains('primary'))
}

const term = (dom: JSDOM) => dom.window.document.getElementById('term') as HTMLElement

test('running opens the terminal dock and streams the details live', async () => {
  breakStream = false
  const dom = await openPage()
  const dock = dom.window.document.getElementById('dock') as HTMLElement
  assert.equal(dock.hidden, true)
  await startRunFromTab(dom)
  await until(() => !dock.hidden, 'dock visible')
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  const output = term(dom).textContent ?? ''
  assert.match(output, /\[run\] /)
  assert.match(output, /\[status\] running/)
  assert.match(output, /\[tool\] Read/)
  assert.match(output, /Working on <i>it<\/i>/)
  assert.ok(output.indexOf('[tool] Read') < output.indexOf('--- result ---'))
  assert.equal(dom.window.document.getElementById('dock-status')?.textContent, 'succeeded')
  assert.equal((dom.window.document.getElementById('dock-cancel') as HTMLButtonElement).disabled, true)
})

test('terminal text is never interpreted as markup', async () => {
  breakStream = false
  const dom = await openPage()
  await startRunFromTab(dom)
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  assert.match(term(dom).textContent ?? '', /the <b>plan<\/b>/)
  assert.equal(term(dom).querySelector('b, i'), null)
})

test('the terminal stays open when you switch tabs', async () => {
  breakStream = false
  const dom = await openPage()
  await startRunFromTab(dom)
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  click(dom, (b) => b.textContent === 'Ajanlar')
  await until(() => dom.window.document.querySelector('.list') !== null, 'agents tab')
  assert.equal((dom.window.document.getElementById('dock') as HTMLElement).hidden, false)
  assert.match(term(dom).textContent ?? '', /--- result ---/)
})

test('if the stream breaks it falls back to polling and still shows the result', async () => {
  breakStream = true
  polls = 0
  const dom = await openPage()
  await startRunFromTab(dom)
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result after fallback')
  assert.match(term(dom).textContent ?? '', /\[error\]/)
  assert.ok(polls >= 1)
  breakStream = false
})

test('clear and collapse buttons work', async () => {
  breakStream = false
  const dom = await openPage()
  await startRunFromTab(dom)
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  click(dom, (b) => b.textContent === 'Daralt')
  assert.ok(dom.window.document.getElementById('dock')?.classList.contains('collapsed'))
  assert.ok(dom.window.document.body.classList.contains('dock-collapsed'))
  click(dom, (b) => b.textContent === 'Aç')
  assert.ok(!dom.window.document.getElementById('dock')?.classList.contains('collapsed'))
  click(dom, (b) => b.textContent === 'Temizle')
  assert.equal(term(dom).textContent, '')
})

test('the terminal keeps at most 2000 lines and drops the oldest', async () => {
  manyEvents = true
  const dom = await openPage()
  await startRunFromTab(dom)
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  manyEvents = false
  assert.ok(term(dom).childElementCount <= 2000)
  const output = term(dom).textContent ?? ''
  assert.doesNotMatch(output, /\[tool\] Tool1\n/)
  assert.match(output, /\[tool\] Tool2100\n/)
})

const type = async (dom: JSDOM, line: string) => {
  const input = dom.window.document.getElementById('dock-input') as HTMLInputElement
  input.value = line
  dom.window.document.getElementById('dock-form')?.dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
}
const key = (dom: JSDOM, name: string) =>
  (dom.window.document.getElementById('dock-input') as HTMLElement).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, cancelable: true }))

async function openTerminalTab(): Promise<JSDOM> {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent === 'Terminal')
  await until(() => /Terminal hazır/.test(term(dom).textContent ?? ''), 'welcome')
  return dom
}

test('the Terminal button opens the dock with an input line', async () => {
  const dom = await openTerminalTab()
  assert.equal((dom.window.document.getElementById('dock') as HTMLElement).hidden, false)
  assert.equal(dom.window.document.activeElement?.id, 'dock-input')
  assert.match(term(dom).textContent ?? '', /kabuk değildir/)
})

test('typed commands run and print their output; help and agents work', async () => {
  const dom = await openTerminalTab()
  await type(dom, 'help')
  await until(() => /run <ajan> <görev>/.test(term(dom).textContent ?? ''), 'help')
  await type(dom, 'agents')
  await until(() => /builtin-explore \(builtin\)/.test(term(dom).textContent ?? ''), 'agents')
  assert.match(term(dom).textContent ?? '', /planner \(repo\)/)
  assert.match(term(dom).textContent ?? '', /web-fetch \(kullanılamaz\)/)
})

test('anything that is not a terminal command is refused, never executed', async () => {
  const dom = await openTerminalTab()
  await type(dom, 'rm -rf /')
  await until(() => /Bilinmeyen komut: rm/.test(term(dom).textContent ?? ''), 'refusal')
})

test('run from the terminal streams the result into the same terminal', async () => {
  breakStream = false
  const dom = await openTerminalTab()
  await type(dom, 'run planner plan it')
  await until(() => /--- result ---/.test(term(dom).textContent ?? ''), 'result')
  const output = term(dom).textContent ?? ''
  assert.match(output, /\$ run planner plan it/)
  assert.match(output, /\[tool\] Read/)
  assert.match(output, /Terminal hazır/, 'earlier output is kept')
})

test('run with an unknown agent is refused before any request', async () => {
  const dom = await openTerminalTab()
  await type(dom, 'run nobody do things')
  await until(() => /Bilinmeyen ajan: nobody/.test(term(dom).textContent ?? ''), 'unknown agent')
})

test('cancel says so when nothing is running; list and show print repository data', async () => {
  const dom = await openTerminalTab()
  await type(dom, 'cancel')
  await until(() => /İptal edilecek çalışma yok/.test(term(dom).textContent ?? ''), 'cancel')
  await type(dom, 'list agent')
  await until(() => /agent planner - /.test(term(dom).textContent ?? ''), 'list')
  await type(dom, 'show agent planner')
  await until(() => /agent\/planner/.test(term(dom).textContent ?? ''), 'show')
  assert.match(term(dom).textContent ?? '', /model: opus/)
  assert.match(term(dom).textContent ?? '', /You are a planner\./)
})

test('arrow keys walk through the history and Tab completes', async () => {
  const dom = await openTerminalTab()
  const input = dom.window.document.getElementById('dock-input') as HTMLInputElement
  await type(dom, 'help')
  await type(dom, 'agents')
  key(dom, 'ArrowUp')
  assert.equal(input.value, 'agents')
  key(dom, 'ArrowUp')
  assert.equal(input.value, 'help')
  key(dom, 'ArrowDown')
  assert.equal(input.value, 'agents')
  input.value = 'he'
  key(dom, 'Tab')
  assert.equal(input.value, 'help ')
})

test('the Run tab groups repository agents and Claude built-ins and shows notes', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent === 'Çalıştır')
  await until(() => dom.window.document.querySelector('optgroup') !== null, 'run tab')
  const groups = [...dom.window.document.querySelectorAll('optgroup')].map((g) => g.label)
  assert.deepEqual(groups, ['Depo ajanları (agents/)', 'Claude yerleşik ajanları'])
  const options = [...dom.window.document.querySelectorAll('optgroup:last-of-type option')].map((o) => (o as HTMLOptionElement).value)
  assert.deepEqual(options, ['builtin-explore', 'builtin-general-purpose', 'builtin-plan'])
  assert.match(text(dom), /Burada çalışmayan yerleşik ajanlar: web-fetch/)
})
