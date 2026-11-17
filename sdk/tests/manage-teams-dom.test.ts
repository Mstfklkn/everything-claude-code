import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

let off: Fixture
let on: Fixture
before(async () => {
  off = await startConsole()
  on = await startConsole({ teams: true })
})
after(() => [off, on].forEach((f) => f.close()))
afterEach(() => closePages())

const all = <T extends Element = HTMLElement>(dom: JSDOM, selector: string): T[] => [...dom.window.document.querySelectorAll<T>(selector)]
async function page(hash: string, fixture: Fixture): Promise<JSDOM> {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  dom.window.location.hash = hash
  await new Promise((resolve) => setTimeout(resolve, 50))
  return dom
}
const button = (dom: JSDOM, label: string) => all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent?.trim() === label)

test('the menu has a Takımlar entry and the page lists the teams', async () => {
  const dom = await page('#/takimlar', off)
  await until(() => text(dom).includes('Core team'), 'team')
  assert.ok(all(dom, '#nav a').some((a) => a.textContent?.includes('Takımlar')))
  assert.match(text(dom), /--teams/, 'says how to switch planning on')
  assert.equal(button(dom, 'Planla')?.disabled, true)
})

test('planning asks for the goal and starts the command only after the dialog is accepted', async () => {
  const dom = await page('#/takimlar', on)
  await until(() => button(dom, 'Planla') !== undefined, 'plan button')
  assert.equal(button(dom, 'Planla')?.disabled, false)
  assert.match(text(dom), /ajan API'sinde çalıştırır/, 'says the agent API has to be running')
  button(dom, 'Planla')?.click()
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.equal(on.teamCommands.length, 0, 'nothing runs before the dialog is accepted')
  typeInto(dom, query<HTMLTextAreaElement>(dom, '.modal textarea') as HTMLTextAreaElement, 'review the code')
  query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()
  await until(() => on.teamCommands.length === 1, 'command')
  assert.deepEqual(on.teamCommands[0].slice(-3), ['plan', 'core', 'review the code'])
})

test('the security tab shows SECURITY.md read-only', async () => {
  const dom = await page('#/ayarlar/guvenlik', off)
  await until(() => text(dom).includes('Report privately.'), 'policy')
  assert.match(text(dom), /--teams/)
})
