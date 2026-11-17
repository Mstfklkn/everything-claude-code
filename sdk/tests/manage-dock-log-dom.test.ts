import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { byId, closePages, openPage, query, ready, type as typeInto, until } from './helpers/page.ts'

let fixture: Fixture
before(async () => {
  fixture = await startConsole()
})
after(() => fixture.close())
afterEach(() => closePages())

const all = (dom: JSDOM, selector: string) => [...dom.window.document.querySelectorAll<HTMLElement>(selector)]
type Panel = { dock: { print(line: string, className?: string): void; openTerminal(): void }; logFilter: (e: unknown[], h: string[], n: string) => unknown[] }
const panel = (dom: JSDOM) => (dom.window as unknown as { Panel: Panel }).Panel
const open = async (): Promise<JSDOM> => {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  panel(dom).dock.openTerminal()
  return dom
}
const rows = (dom: JSDOM) => all(dom, '#term .log-row')
const chip = (dom: JSDOM, label: RegExp) => all(dom, '.log-chip').find((c) => label.test(c.textContent ?? '')) as HTMLElement

test('every line is a row with a time, a level label and the text', async () => {
  const dom = await open()
  panel(dom).dock.print('[error] bir şey bozuldu', 't-error')
  const row = rows(dom).find((r) => /bir şey bozuldu/.test(r.textContent ?? '')) as HTMLElement
  assert.equal(row.dataset.level, 'error')
  assert.match(row.querySelector('time')?.textContent ?? '', /^\d\d:\d\d:\d\d$/)
  assert.equal(row.querySelector('.log-level')?.textContent, 'Hata')
  assert.ok(row.classList.contains('t-error'))
})

test('a text of several lines becomes several rows', async () => {
  const dom = await open()
  const before = rows(dom).length
  panel(dom).dock.print('bir\niki\nüç')
  assert.equal(rows(dom).length, before + 3)
})

test('level chips count the entries and hide or show them again', async () => {
  const dom = await open()
  panel(dom).dock.print('[error] x', 't-error')
  panel(dom).dock.print('[error] y', 't-error')
  assert.match(chip(dom, /^Hata/).textContent ?? '', /Hata 2/)
  chip(dom, /^Hata/).click()
  assert.equal(rows(dom).some((r) => r.dataset.level === 'error'), false)
  assert.equal(chip(dom, /^Hata/).getAttribute('aria-pressed'), 'false')
  assert.match(byId(dom, 'dock-filter').textContent ?? '', /satır/)
  chip(dom, /^Hata/).click()
  assert.equal(rows(dom).filter((r) => r.dataset.level === 'error').length, 2)
})

test('search narrows the rows, ignores case, and an empty search shows everything again', async () => {
  const dom = await open()
  panel(dom).dock.print('Merhaba Dünya')
  panel(dom).dock.print('başka bir satır')
  const search = query<HTMLInputElement>(dom, '.log-search') as HTMLInputElement
  typeInto(dom, search, 'dünya')
  assert.deepEqual(rows(dom).map((r) => r.querySelector('.log-text')?.textContent), ['Merhaba Dünya'])
  typeInto(dom, search, '')
  assert.ok(rows(dom).length >= 2)
})

test('clear empties the log, copy gives the visible rows as text, and lines added while filtered respect the filter', async () => {
  const dom = await open()
  const copied: string[] = []
  Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText: async (t: string) => copied.push(t) }, configurable: true })
  panel(dom).dock.print('görünen satır')
  panel(dom).dock.print('[error] gizli hata', 't-error')
  chip(dom, /^Hata/).click()
  panel(dom).dock.print('[error] sonradan gelen hata', 't-error')
  assert.equal(rows(dom).some((r) => /sonradan/.test(r.textContent ?? '')), false)
  byId(dom, 'dock-copy').click()
  await until(() => copied.length === 1, 'copy')
  assert.match(copied[0], /\[out\] görünen satır/)
  assert.doesNotMatch(copied[0], /hata/)
  byId(dom, 'dock-clear').click()
  assert.equal(rows(dom).length, 0)
})

test('the log keeps at most 2000 rows', async () => {
  const dom = await open()
  for (let i = 0; i < 2100; i++) panel(dom).dock.print(`satır ${i}`)
  assert.equal(rows(dom).length, 2000)
  assert.match(rows(dom)[1999].textContent ?? '', /satır 2099/)
})

test('the filter bar is hidden on the shell pane and the tab is called Günlük', async () => {
  const dom = await open()
  assert.equal(byId(dom, 'dock-tab-out').textContent, 'Günlük')
  assert.equal(byId(dom, 'dock-filter').hidden, false)
  byId(dom, 'dock-tab-shell').click()
  assert.equal(byId(dom, 'dock-filter').hidden, true)
})
