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
import { createRegistry } from '../src/registry/agents.ts'

const TOKEN = 'dom-test-token-0123456789abcdef012345'
const AGENT = '---\nname: planner\ndescription: Plans things.\ntools: Read, Grep, Glob\nmodel: opus\n---\n\nYou are a planner.\n'

let root: string
let server: Server
let base: string

const client: AgentClient = {
  listAgents: async () => [],
  startRun: async () => ({ id: 'r1', agent: 'planner', task: 't', status: 'running', createdAt: 1 }),
  getRun: async (id) => ({ id, agent: 'planner', task: 't', status: 'succeeded', result: 'the <b>plan</b>', createdAt: 1 }),
  cancelRun: async (id) => ({ id, agent: 'planner', task: 't', status: 'cancelled', createdAt: 1 }),
  streamEvents: async function* () {},
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manage-dom-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), AGENT)
  server = createManageServer({
    store: createItemStore({ root, git: { status: async () => 'modified', diff: async () => '+ added line' } }),
    registry: createRegistry(),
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
  win.fetch = (input: string, init?: RequestInit) => fetch(new URL(input, base), init)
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

test('a run result is shown as text, never as markup', async () => {
  const dom = await openPage()
  await until(() => text(dom).includes('planner'), 'item list')
  click(dom, (b) => b.textContent === 'Çalıştır')
  await until(() => dom.window.document.querySelector('textarea') !== null, 'run tab')
  ;(dom.window.document.querySelector('textarea') as HTMLTextAreaElement).value = 'plan it'
  click(dom, (b) => b.textContent === 'Çalıştır' && b.classList.contains('primary'))
  await until(() => dom.window.document.querySelector('pre') !== null, 'result')
  assert.equal(dom.window.document.querySelector('pre')?.textContent, 'the <b>plan</b>')
  assert.equal(dom.window.document.querySelector('pre b'), null)
})
