import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

let off: Fixture
let on: Fixture
before(async () => {
  off = await startConsole()
  on = await startConsole({ graphify: true })
})
after(() => [off, on].forEach((f) => f.close()))
afterEach(() => closePages())

const all = <T extends Element = HTMLElement>(dom: JSDOM, selector: string): T[] => [...dom.window.document.querySelectorAll<T>(selector)]
type Mount = (root: HTMLElement, options: { api: { summary(): Promise<{ nodeCount: number }>; path(from: string, to: string): Promise<unknown>; report(): Promise<string> } }) => Promise<{ destroy(): void }>
const mounted: string[] = []
// jsdom cannot import ES modules, so the page's loader is replaced by one that mounts a stand-in view.
// The stand-in uses the same api object the real view gets, so the page's adapter is tested against the real server.
const standIn: Mount = async (root, { api }) => {
  const summary = await api.summary()
  const report = await api.report().catch(() => 'yok')
  const missing = await api.path('a', 'zzz').catch((error: { status?: number }) => `status ${error.status}`)
  root.textContent = `graph-web yüklendi: ${summary.nodeCount} düğüm; rapor: ${report.trim()}; yol: ${String(missing)}`
  mounted.push(root.className)
  return { destroy() {} }
}

async function page(hash: string, fixture: Fixture): Promise<JSDOM> {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  ;(dom.window as unknown as { Panel: { importModule: unknown } }).Panel.importModule = async () => ({ mount: standIn })
  dom.window.location.hash = hash
  await new Promise((resolve) => setTimeout(resolve, 50))
  return dom
}
const button = (dom: JSDOM, label: string) => all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent?.trim() === label)

test('the menu has a Graphify entry and the page loads the embedded view for the first graph', async () => {
  const dom = await page('#/graphify', off)
  await until(() => text(dom).includes('graph-web yüklendi'), 'embedded view')
  assert.match(text(dom), /3 düğüm; rapor: # Demo raporu; yol: status 404/, 'the adapter reaches summary, report and path')
  assert.ok(all(dom, '#nav a').some((a) => a.textContent?.includes('Graphify')))
  assert.ok(all(dom, 'link[href="/graphify-web/css/app.css"]').length === 1, 'the view stylesheet is added once')
  assert.match(text(dom), /--graphify/, 'says how to switch generating on')
  assert.equal(button(dom, 'Grafik üret')?.disabled, true)
})

test('the graph picker lists the graphs and changes the route', async () => {
  const dom = await page('#/graphify', off)
  await until(() => query(dom, '.graphify-pick select') !== null, 'picker')
  const select = query<HTMLSelectElement>(dom, '.graphify-pick select') as HTMLSelectElement
  assert.deepEqual([...select.options].map((o) => o.value), ['out-demo'])
  assert.match(select.options[0].textContent ?? '', /üretilmiş/)
})

test('generating asks for the folder and the name and starts the command only after the dialog is accepted', async () => {
  const dom = await page('#/graphify', on)
  await until(() => button(dom, 'Grafik üret') !== undefined, 'generate button')
  assert.equal(button(dom, 'Grafik üret')?.disabled, false)
  button(dom, 'Grafik üret')?.click()
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.equal(on.graphifyCommands.length, 0, 'nothing runs before the dialog is accepted')
  const inputs = all<HTMLInputElement>(dom, '.modal input')
  typeInto(dom, inputs[0], 'src/app')
  typeInto(dom, inputs[1], 'uygulama')
  query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()
  await until(() => on.graphifyCommands.length === 1, 'command')
  assert.equal(on.graphifyCommands[0][0], 'update')
  assert.ok(on.graphifyCommands[0][1].endsWith('src/app'))
})

const picker = (dom: JSDOM) => query(dom, '.modal .picker')
const rows = (dom: JSDOM) => all(dom, '.picker-row .picker-name').map((n) => n.textContent)
const rowBox = (dom: JSDOM, name: string) => all<HTMLElement>(dom, '.picker-row').find((r) => r.querySelector('.picker-name')?.textContent === name)?.querySelector('input') as HTMLInputElement
const openRow = (dom: JSDOM, name: string) => all<HTMLElement>(dom, '.picker-row').find((r) => r.querySelector('.picker-name')?.textContent === name)?.querySelector<HTMLButtonElement>('.picker-open')?.click()
const save = (dom: JSDOM) => query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()

test('the folders button opens a folder picker that starts at the repository and shows the allowed folders', async () => {
  const dom = await page('#/graphify', on)
  await until(() => button(dom, 'Klasörleri düzenle') !== undefined, 'folders button')
  assert.match(text(dom), /Erişilebilir klasörler/)
  assert.ok(all(dom, '.chip').some((chip) => chip.textContent === 'src'))
  assert.equal(button(dom, 'Klasörleri düzenle')?.disabled, false)
  button(dom, 'Klasörleri düzenle')?.click()
  await until(() => rows(dom).includes('src'), 'repository folders')
  assert.equal(picker(dom) !== null, true)
  assert.equal(query(dom, '.modal textarea'), null, 'the free-text list is gone')
  assert.equal(rowBox(dom, 'src').checked, true, 'allowed folders start checked')
  assert.deepEqual(all(dom, '.picker-chip').map((c) => c.firstChild?.textContent), ['src'])
  assert.equal(rows(dom).includes('node_modules'), false)
})

test('opening a folder, going back with the path bar, choosing and removing, then saving sends exactly the chosen list', async () => {
  const dom = await page('#/graphify', on)
  await until(() => button(dom, 'Klasörleri düzenle') !== undefined, 'folders button')
  button(dom, 'Klasörleri düzenle')?.click()
  await until(() => rows(dom).includes('src'), 'repository folders')
  openRow(dom, 'src')
  await until(() => rows(dom).includes('app'), 'src opened')
  assert.deepEqual(all(dom, '.picker-crumb').map((c) => c.textContent), ['Depo', 'src'])
  rowBox(dom, 'app').click()
  assert.deepEqual(all(dom, '.picker-chip').map((c) => c.firstChild?.textContent), ['src', 'src/app'])
  all<HTMLButtonElement>(dom, '.picker-chip .picker-x')[0].click()
  assert.deepEqual(all(dom, '.picker-chip').map((c) => c.firstChild?.textContent), ['src/app'])
  all<HTMLButtonElement>(dom, '.picker-crumb')[0].click()
  await until(() => rows(dom).includes('src'), 'back at the repository')
  save(dom)
  await until(() => all(dom, '.chip').some((chip) => chip.textContent === 'src/app') && !all(dom, '.chip').some((chip) => chip.textContent === 'src'), 'saved list shown')
})

test('cancelling the picker saves nothing, and a path can be typed too', async () => {
  const dom = await page('#/graphify', on)
  await until(() => button(dom, 'Klasörleri düzenle') !== undefined, 'folders button')
  const before = all(dom, '.chip').map((c) => c.textContent)
  button(dom, 'Klasörleri düzenle')?.click()
  await until(() => rows(dom).includes('src'), 'repository folders')
  const typed = query<HTMLInputElement>(dom, '.picker-typed input') as HTMLInputElement
  typeInto(dom, typed, 'src/app/')
  query<HTMLButtonElement>(dom, '.picker-typed .btn')?.click()
  assert.ok(all(dom, '.picker-chip').some((c) => c.firstChild?.textContent === 'src/app'))
  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await until(() => query(dom, '.modal') === null, 'dialog closed')
  assert.deepEqual(all(dom, '.chip').map((c) => c.textContent), before)
})

test('with generating switched off the folders button is disabled and says so', async () => {
  const dom = await page('#/graphify', off)
  await until(() => button(dom, 'Klasörleri düzenle') !== undefined, 'folders button')
  assert.equal(button(dom, 'Klasörleri düzenle')?.disabled, true)
})

test('the page never prints the word "null" and puts the graph choice and the actions in one toolbar', async () => {
  for (const fixture of [off, on]) {
    const dom = await page('#/graphify', fixture)
    await until(() => query(dom, '.graphify-toolbar') !== null, 'toolbar')
    assert.doesNotMatch(query(dom, '.content-inner')?.textContent ?? '', /null|undefined/)
    const toolbar = query(dom, '.graphify-toolbar') as HTMLElement
    assert.ok(toolbar.querySelector('select'), 'graph choice')
    assert.ok([...toolbar.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Grafik üret'), 'generate button')
    assert.match(toolbar.textContent ?? '', /Üretilmiş/)
  }
})
