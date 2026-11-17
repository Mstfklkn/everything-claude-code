import { test, before, after, afterEach, beforeEach } from 'node:test'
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
import { TEST_ACCOUNTS } from './helpers/console-fixture.ts'
import { closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

const TOKEN = 'graph-dom-token-0123456789abcdef0123'
const agent = (name: string, extra = '', tools = 'Read, Grep') => `---\nname: ${name}\ndescription: ${name} does its job.\ntools: ${tools}\nmodel: sonnet\n${extra}---\n\nYou are ${name}.\n`

let root: string
let server: Server
let base: string

const INITIAL_AGENTS: Record<string, string> = {
  board: agent('board', 'delegates: architect, reviewer\n'),
  architect: agent('architect'),
  reviewer: agent('reviewer', '', 'Read, Write'),
  planner: agent('planner'),
}
const SKILLS = ['tdd-flow', 'security-review']

/** Puts agents/ back to the starting files, so a test that edits cannot affect the next one. */
function resetAgents(): void {
  for (const file of fs.readdirSync(path.join(root, 'agents'))) fs.rmSync(path.join(root, 'agents', file))
  for (const [name, text] of Object.entries(INITIAL_AGENTS)) fs.writeFileSync(path.join(root, 'agents', `${name}.md`), text)
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-dom-'))
  for (const dir of ['agents', 'skills', 'commands']) fs.mkdirSync(path.join(root, dir))
  resetAgents()
  for (const name of SKILLS) {
    fs.mkdirSync(path.join(root, 'skills', name))
    fs.writeFileSync(path.join(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill. Use when relevant.\n---\n\n# ${name}\n`)
  }
  fs.writeFileSync(path.join(root, 'commands/plan.md'), '---\ndescription: Make a plan.\n---\n\nInvokes the **planner** agent.\n')
  server = createManageServer({ store: createItemStore({ root, git: { status: async () => 'clean', diff: async () => '' } }), registry: createRegistry(), token: TOKEN, accounts: TEST_ACCOUNTS, log: () => {} })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(root, { recursive: true, force: true })
})
beforeEach(() => resetAgents())
afterEach(() => closePages())

const all = (dom: JSDOM, selector: string): Element[] => [...dom.window.document.querySelectorAll(selector)]
const graphPage = async (hash = '#/graf'): Promise<JSDOM> => {
  const dom = await openPage(base, '')
  await ready(dom)
  dom.window.location.hash = hash
  await until(() => query(dom, '.g-svg') !== null, 'graph')
  return dom
}
const own = (dom: JSDOM): Element[] => all(dom, '.g-node:not(.kind-builtin):not(.kind-unavailable)')
const node = (dom: JSDOM, name: string): Element => {
  const found = all(dom, '.g-node').find((n) => n.getAttribute('aria-label')?.startsWith(`${name},`))
  assert.ok(found, `node ${name}`)
  return found
}

test('the menu has an agent graph entry that opens the graph page', async () => {
  const dom = await openPage(base, '')
  await ready(dom)
  assert.ok(all(dom, '#nav a.nav-item').some((a) => a.getAttribute('href') === '#/graf' && /Ajan Grafı/.test(a.textContent ?? '')))
})

test('every agent is a node and every delegation is an edge', async () => {
  const dom = await graphPage()
  assert.equal(own(dom).length, 4)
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
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-toolbar input') as HTMLInputElement, 'planner')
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
  assert.equal(own(dom).length, 4)
  const toggle = query<HTMLInputElement>(dom, '.graph-toolbar input[type="checkbox"]') as HTMLInputElement
  assert.equal(toggle.checked, false)
  toggle.click()
  await until(() => own(dom).length === 5, 'command node')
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

// ---- built-ins, skills and editing ---------------------------------------------------------

const file = (name: string): string => fs.readFileSync(path.join(root, 'agents', `${name}.md`), 'utf8')
const buttonNamed = (dom: JSDOM, label: string, scope = '.graph-detail'): HTMLElement => {
  const found = all(dom, `${scope} button`).find((b) => b.textContent?.trim() === label)
  assert.ok(found, `button ${label}`)
  return found as HTMLElement
}
const pick = (dom: JSDOM, name: string): void => {
  node(dom, name).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
}
const turnOnEditing = async (dom: JSDOM): Promise<void> => {
  ;(query<HTMLInputElement>(dom, '.graph-toolbar input[name="edit-mode"]') as HTMLInputElement).click()
  await until(() => query(dom, '.graph-toolbar [data-testid="add-agent"]') !== null, 'edit mode')
}
const choose = (dom: JSDOM, name: string, value: string): void => {
  const select = query<HTMLSelectElement>(dom, `.graph-detail select[name="${name}"]`) as HTMLSelectElement
  assert.ok([...select.options].some((o) => o.value === value), `${name} offers ${value}`)
  typeInto(dom, select, value)
}
const options = (dom: JSDOM, name: string): string[] => [...(query<HTMLSelectElement>(dom, `.graph-detail select[name="${name}"]`)?.options ?? [])].map((o) => o.value).filter(Boolean)

test('every Claude Code built-in is in the graph; the ones that cannot run here are faded', async () => {
  const dom = await graphPage()
  for (const name of ['builtin-explore', 'builtin-general-purpose', 'builtin-plan']) assert.ok(node(dom, name).classList.contains('kind-builtin'), name)
  for (const name of ['web-fetch', 'claude-code-guide', 'statusline-setup']) assert.ok(node(dom, name).classList.contains('kind-unavailable'), name)
})

test('a built-in that an orchestrator calls is drawn as its subagent', async () => {
  fs.writeFileSync(path.join(root, 'agents/planner.md'), agent('planner', 'delegates: builtin-explore\n'))
  const dom = await graphPage()
  assert.ok(node(dom, 'planner').classList.contains('orchestrator'))
  assert.ok(node(dom, 'builtin-explore').classList.contains('subagent'))
  assert.equal(all(dom, '.g-edge').length, 3)
})

test('skills given to agents are drawn only when the toggle is on', async () => {
  fs.writeFileSync(path.join(root, 'agents/architect.md'), agent('architect', 'skills: tdd-flow\n'))
  const off = await graphPage()
  assert.ok(!all(off, '.g-node').some((n) => n.classList.contains('kind-skill')))
  const dom = await graphPage('#/graf?skiller=1')
  assert.ok(node(dom, 'skill:tdd-flow').classList.contains('kind-skill'))
  assert.equal(query<HTMLInputElement>(dom, '.graph-toolbar input[name="show-skills"]')?.checked, true)
})

test('nothing can be edited until editing is switched on', async () => {
  const dom = await graphPage()
  pick(dom, 'planner')
  await until(() => /planner does its job/.test(text(dom)), 'details')
  assert.equal(query(dom, '.graph-detail select[name="add-delegate"]'), null)
  assert.equal(query(dom, '.graph-toolbar [data-testid="add-agent"]'), null)
})

test('editing offers only valid subagents and gives a built-in to an agent', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'planner')
  await until(() => query(dom, '.graph-detail select[name="add-delegate"]') !== null, 'editor')
  const offered = options(dom, 'add-delegate')
  assert.ok(offered.includes('builtin-explore') && offered.includes('architect'))
  assert.ok(!offered.includes('board') && !offered.includes('planner'), 'no orchestrator and not itself')
  choose(dom, 'add-delegate', 'builtin-explore')
  buttonNamed(dom, 'Alt ajan ekle').click()
  await until(() => /delegates: builtin-explore/.test(file('planner')), 'file saved')
  await until(() => node(dom, 'planner').classList.contains('orchestrator'), 'redrawn')
  assert.ok(node(dom, 'builtin-explore').classList.contains('subagent'))
  assert.ok(node(dom, 'planner').classList.contains('selected'), 'the selection survives the redraw')
})

test('a subagent that is called by an orchestrator explains why it cannot gain subagents', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'architect')
  await until(() => /board/.test(query(dom, '.graph-detail')?.textContent ?? '') && /tek seviye/.test(text(dom)), 'reason')
  assert.equal(query(dom, '.graph-detail select[name="add-delegate"]'), null)
})

test('removing a subagent rewrites the orchestrator file', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'board')
  await until(() => query(dom, '.graph-detail [data-testid="remove-delegate-architect"]') !== null, 'editor')
  ;(query(dom, '.graph-detail [data-testid="remove-delegate-architect"]') as HTMLElement).click()
  await until(() => /delegates: reviewer\n/.test(file('board')), 'file saved')
  await until(() => all(dom, '.g-edge').length === 1, 'redrawn')
})

test('a skill can be given to an agent and taken away again', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'architect')
  await until(() => query(dom, '.graph-detail select[name="add-skill"]') !== null, 'editor')
  assert.deepEqual(options(dom, 'add-skill').sort(), ['security-review', 'tdd-flow'])
  choose(dom, 'add-skill', 'tdd-flow')
  buttonNamed(dom, 'Skill ata').click()
  await until(() => /skills: tdd-flow/.test(file('architect')), 'skill saved')
  await until(() => query(dom, '.graph-detail [data-testid="remove-skill-tdd-flow"]') !== null, 'redrawn with the skill')
  ;(query(dom, '.graph-detail [data-testid="remove-skill-tdd-flow"]') as HTMLElement).click()
  await until(() => !/skills:/.test(file('architect')), 'skill removed')
})

test('a new agent can be created from the graph and attached to an orchestrator', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  ;(query(dom, '.graph-toolbar [data-testid="add-agent"]') as HTMLElement).click()
  await until(() => query(dom, '.graph-detail input[name="new-name"]') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-name"]') as HTMLInputElement, 'sql-checker')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-description"]') as HTMLInputElement, 'Checks SQL for mistakes. Use when queries change.')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-role"]') as HTMLInputElement, 'a careful SQL reviewer')
  choose(dom, 'new-parent', 'board')
  buttonNamed(dom, 'Oluştur').click()
  await until(() => fs.existsSync(path.join(root, 'agents/sql-checker.md')), 'agent file')
  await until(() => /delegates: architect, reviewer, sql-checker/.test(file('board')), 'attached to board')
  await until(() => all(dom, '.g-node').some((n) => n.getAttribute('aria-label')?.startsWith('sql-checker,')), 'drawn')
})

test('an invalid new agent shows the error and writes nothing', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  ;(query(dom, '.graph-toolbar [data-testid="add-agent"]') as HTMLElement).click()
  await until(() => query(dom, '.graph-detail input[name="new-name"]') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-name"]') as HTMLInputElement, 'Bad Name!')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-description"]') as HTMLInputElement, 'x')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-role"]') as HTMLInputElement, 'x')
  buttonNamed(dom, 'Oluştur').click()
  await until(() => query(dom, '.graph-detail .banner.error') !== null, 'error')
  assert.ok(!fs.existsSync(path.join(root, 'agents/Bad Name!.md')))
  assert.equal(fs.readdirSync(path.join(root, 'agents')).length, 4)
})

test('removing the last subagent leaves a valid plain agent', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'board')
  for (const name of ['architect', 'reviewer']) {
    await until(() => query(dom, `.graph-detail [data-testid="remove-delegate-${name}"]`) !== null, `remove ${name}`)
    ;(query(dom, `.graph-detail [data-testid="remove-delegate-${name}"]`) as HTMLElement).click()
    await until(() => !new RegExp(`delegates:[^\\n]*${name}`).test(file('board')), `${name} gone`)
    await until(() => query(dom, `.graph-detail [data-testid="remove-delegate-${name}"]`) === null, 'redrawn')
  }
  assert.doesNotMatch(file('board'), /delegates:\s*\S/)
  await until(() => node(dom, 'board').classList.contains('agent'), 'board is plain again')
  assert.equal(all(dom, '.g-edge').length, 0)
})

test('removing a subagent keeps delegates the graph could not resolve', async () => {
  fs.writeFileSync(path.join(root, 'agents/lead.md'), agent('lead', 'delegates: architect, ghost-agent\n'))
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'lead')
  await until(() => query(dom, '.graph-detail [data-testid="remove-delegate-architect"]') !== null, 'editor')
  ;(query(dom, '.graph-detail [data-testid="remove-delegate-architect"]') as HTMLElement).click()
  await until(() => !/delegates:[^\n]*architect/.test(file('lead')), 'architect removed')
  assert.match(file('lead'), /delegates: ghost-agent\n/, 'the unknown delegate is not silently dropped')
})

test('an edit is applied to the file as it is now, not as the page saw it', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'board')
  await until(() => query(dom, '.graph-detail select[name="add-delegate"]') !== null, 'editor')
  // Someone else (another tab, the CLI) adds a delegate after this page loaded.
  fs.writeFileSync(path.join(root, 'agents/board.md'), agent('board', 'delegates: architect, reviewer, planner\n'))
  choose(dom, 'add-delegate', 'builtin-explore')
  buttonNamed(dom, 'Alt ajan ekle').click()
  await until(() => /builtin-explore/.test(file('board')), 'saved')
  assert.match(file('board'), /delegates: architect, reviewer, planner, builtin-explore\n/)
})

test('giving a skill keeps skills added elsewhere in the meantime', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  pick(dom, 'planner')
  await until(() => query(dom, '.graph-detail select[name="add-skill"]') !== null, 'editor')
  fs.writeFileSync(path.join(root, 'agents/planner.md'), agent('planner', 'skills: security-review\n'))
  choose(dom, 'add-skill', 'tdd-flow')
  buttonNamed(dom, 'Skill ata').click()
  await until(() => /tdd-flow/.test(file('planner')), 'saved')
  assert.match(file('planner'), /skills: security-review, tdd-flow\n/)
})

test('hovering an agent keeps its own skills lit', async () => {
  fs.writeFileSync(path.join(root, 'agents/architect.md'), agent('architect', 'skills: tdd-flow\n'))
  const dom = await graphPage('#/graf?skiller=1')
  node(dom, 'architect').dispatchEvent(new dom.window.MouseEvent('mouseenter'))
  assert.ok(!node(dom, 'skill:tdd-flow').classList.contains('dim'))
  assert.ok(node(dom, 'planner').classList.contains('dim'))
})

test('with no agent files the page says so and the built-ins are not counted as agents', async () => {
  for (const f of fs.readdirSync(path.join(root, 'agents'))) fs.rmSync(path.join(root, 'agents', f))
  const dom = await openPage(base, '')
  await ready(dom)
  dom.window.location.hash = '#/graf'
  await until(() => /Ajan yok/.test(text(dom)), 'empty state')
  assert.equal(query(dom, '.g-svg'), null)
})

test('the detail summary counts only agent files, built-ins are listed apart', async () => {
  const dom = await graphPage()
  const summary = query(dom, '.graph-detail')?.textContent ?? ''
  assert.match(summary, /Bağımsız1(?!\d)/)
  assert.match(summary, /Yerleşik3(?!\d)/)
})

test('when attaching a new agent fails, only the error is reported', async () => {
  const dom = await graphPage()
  await turnOnEditing(dom)
  ;(query(dom, '.graph-toolbar [data-testid="add-agent"]') as HTMLElement).click()
  await until(() => query(dom, '.graph-detail input[name="new-name"]') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-name"]') as HTMLInputElement, 'sql-checker')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-description"]') as HTMLInputElement, 'Checks SQL for mistakes. Use when queries change.')
  typeInto(dom, query<HTMLInputElement>(dom, '.graph-detail input[name="new-role"]') as HTMLInputElement, 'a careful SQL reviewer')
  choose(dom, 'new-parent', 'planner')
  // After the page loaded, architect started calling planner, so planner may no longer become an orchestrator.
  fs.writeFileSync(path.join(root, 'agents/architect.md'), agent('architect', 'delegates: planner\n'))
  buttonNamed(dom, 'Oluştur').click()
  await until(() => query(dom, '#toasts .toast') !== null, 'toast')
  await until(() => fs.existsSync(path.join(root, 'agents/sql-checker.md')), 'agent created')
  const toasts = all(dom, '#toasts .toast').map((t) => t.textContent ?? '')
  assert.equal(toasts.length, 1, toasts.join(' | '))
  assert.match(toasts[0], /bağlanamadı/)
})
