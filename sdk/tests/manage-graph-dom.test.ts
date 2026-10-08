import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { JSDOM } from 'jsdom'

import { createItemStore } from '../src/manage/items.ts'
import { createManageServer } from '../src/manage/server.ts'
import { createRegistry } from '../src/registry/agents.ts'
import { closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

const TOKEN = 'graph-dom-token-0123456789abcdef0123'
const agent = (name: string, extra = '', tools = 'Read, Grep') => `---\nname: ${name}\ndescription: ${name} does its job.\ntools: ${tools}\nmodel: sonnet\n${extra}---\n\nYou are ${name}.\n`

let root: string
let server: Server
let base: string

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-dom-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  fs.writeFileSync(path.join(root, 'agents/board.md'), agent('board', 'delegates: architect, reviewer\n'))
  fs.writeFileSync(path.join(root, 'agents/architect.md'), agent('architect'))
  fs.writeFileSync(path.join(root, 'agents/reviewer.md'), agent('reviewer', '', 'Read, Write'))
  fs.writeFileSync(path.join(root, 'agents/planner.md'), agent('planner'))
  fs.writeFileSync(path.join(root, 'commands/plan.md'), '---\ndescription: Make a plan.\n---\n\nInvokes the **planner** agent.\n')
  server = createManageServer({ store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }), registry: createRegistry(), token: TOKEN, log: () => {} })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})
afterEach(() => closePages())

const all = (dom: JSDOM, selector: string): Element[] => [...dom.window.document.querySelectorAll(selector)]
const graphPage = async (hash = '#/graf'): Promise<JSDOM> => {
  const dom = await openPage(base, `#token=${TOKEN}`)
  await ready(dom)
  dom.window.location.hash = hash
  await until(() => query(dom, '.g-svg') !== null, 'graph')
  return dom
}
const node = (dom: JSDOM, name: string): Element => {
  const found = all(dom, '.g-node').find((n) => n.getAttribute('aria-label')?.startsWith(`${name},`))
  assert.ok(found, `node ${name}`)
  return found
}

test('the menu has an agent graph entry that opens the graph page', async () => {
  const dom = await openPage(base, `#token=${TOKEN}`)
  await ready(dom)
  assert.ok(all(dom, '#nav a.nav-item').some((a) => a.getAttribute('href') === '#/graf' && /Ajan Grafı/.test(a.textContent ?? '')))
})

test('every agent is a node and every delegation is an edge', async () => {
  const dom = await graphPage()
  assert.equal(all(dom, '.g-node').length, 4)
  assert.equal(all(dom, '.g-edge').length, 2)
  assert.ok(node(dom, 'board').classList.contains('orchestrator'))
  assert.ok(node(dom, 'architect').classList.contains('subagent'))
  assert.ok(node(dom, 'planner').classList.contains('agent'))
  assert.match(text(dom), /Bağımsız ajanlar/)
})

test('only the agent with write access carries the risk dot', async () => {
  const dom = await graphPage()
  assert.equal(all(dom, '.g-risk').length, 1)
  assert.ok(node(dom, 'reviewer').querySelector('.g-risk'))
})

test('selecting a node shows its details and links to related agents', async () => {
  const dom = await graphPage()
  node(dom, 'board').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await until(() => /board does its job/.test(text(dom)), 'details')
  assert.ok(node(dom, 'board').classList.contains('selected'))
  assert.ok(node(dom, 'planner').classList.contains('dim'), 'unrelated agents are dimmed')
  assert.ok(!node(dom, 'architect').classList.contains('dim'))
  const links = all(dom, '.graph-link-row button').map((b) => b.textContent)
  assert.deepEqual(links, ['architect', 'reviewer'])
})

test('hovering traces the connections and leaving clears them', async () => {
  const dom = await graphPage()
  node(dom, 'architect').dispatchEvent(new dom.window.MouseEvent('mouseenter'))
  assert.equal(all(dom, '.g-edge.active').length, 1)
  assert.ok(node(dom, 'reviewer').classList.contains('dim'))
  node(dom, 'architect').dispatchEvent(new dom.window.MouseEvent('mouseleave'))
  assert.equal(all(dom, '.g-edge.active').length, 0)
})

test('the role filter and the search fade the agents that do not match', async () => {
  const dom = await graphPage()
  const filter = all(dom, '.graph-filters button').find((b) => b.textContent === 'Orkestratör') as HTMLElement
  filter.click()
  assert.deepEqual(all(dom, '.g-node:not(.filtered)').map((n) => n.getAttribute('aria-label')?.split(',')[0]), ['board'])
  ;(all(dom, '.graph-filters button').find((b) => b.textContent === 'Hepsi') as HTMLElement).click()
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-toolbar input') as HTMLInputElement, 'plan')
  assert.deepEqual(all(dom, '.g-node:not(.filtered)').map((n) => n.getAttribute('aria-label')?.split(',')[0]), ['planner'])
})

test('zooming changes the view box and fitting restores it', async () => {
  const dom = await graphPage()
  const svg = query(dom, '.g-svg') as Element
  const original = svg.getAttribute('viewBox')
  ;(query(dom, 'button[aria-label="Yakınlaştır"]') as HTMLElement).click()
  assert.notEqual(svg.getAttribute('viewBox'), original)
  ;(all(dom, '.graph-toolbar button').find((b) => b.textContent === 'Sığdır') as HTMLElement).click()
  assert.equal(svg.getAttribute('viewBox'), original)
})

test('the open button goes to the agent file page', async () => {
  const dom = await graphPage()
  node(dom, 'planner').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await until(() => all(dom, '.graph-detail .btn').some((b) => b.textContent === 'Dosyayı aç'), 'open button')
  ;(all(dom, '.graph-detail .btn').find((b) => b.textContent === 'Dosyayı aç') as HTMLElement).click()
  assert.equal(dom.window.location.hash, '#/ajanlar/planner')
})

test('commands are hidden until the toggle is on, then show as nodes linked to their agents', async () => {
  const dom = await graphPage()
  assert.equal(all(dom, '.g-node').length, 4)
  const toggle = query<HTMLInputElement>(dom, '.graph-toolbar input[type="checkbox"]') as HTMLInputElement
  assert.equal(toggle.checked, false)
  toggle.click()
  await until(() => all(dom, '.g-node').length === 5, 'command node')
  assert.equal(dom.window.location.hash, '#/graf?komutlar=1')
  assert.ok(node(dom, '/plan').classList.contains('command'))
  assert.equal(all(dom, '.g-edge').length, 3)
  assert.ok(node(dom, 'planner').classList.contains('subagent'))
  assert.equal((query<HTMLInputElement>(dom, '.graph-toolbar input[type="checkbox"]') as HTMLInputElement).checked, true)
})

test('a command opens its own file page', async () => {
  const dom = await graphPage('#/graf?komutlar=1')
  node(dom, '/plan').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await until(() => all(dom, '.graph-detail .btn').some((b) => b.textContent === 'Dosyayı aç'), 'open button')
  assert.doesNotMatch(text(dom), /Tüm araçlar \(belirtilmemiş\)/)
  ;(all(dom, '.graph-detail .btn').find((b) => b.textContent === 'Dosyayı aç') as HTMLElement).click()
  assert.equal(dom.window.location.hash, '#/komutlar/plan')
})

test('the role filter can pick commands', async () => {
  const dom = await graphPage('#/graf?komutlar=1')
  ;(all(dom, '.graph-filters button').find((b) => b.textContent === 'Komut') as HTMLElement).click()
  assert.deepEqual(all(dom, '.g-node:not(.filtered)').map((n) => n.getAttribute('aria-label')?.split(',')[0]), ['/plan'])
})
