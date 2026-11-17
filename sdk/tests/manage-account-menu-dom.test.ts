import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { closePages, openPage, query, until } from './helpers/page.ts'

let fixture: Fixture
before(async () => {
  fixture = await startConsole()
})
after(() => fixture.close())
afterEach(() => closePages())

interface Prefs {
  sanitize: (value: unknown) => Record<string, string>
  update: (current: Record<string, string>, change: Record<string, string>) => Record<string, string>
  DEFAULTS: Record<string, string>
}

const trigger = (dom: JSDOM) => query<HTMLButtonElement>(dom, '.account-btn') as HTMLButtonElement
const open = async (signedIn: 'user' | 'superuser' = 'superuser'): Promise<JSDOM> => {
  const dom = await openPage(fixture.base, keys(), { signedIn })
  await until(() => query(dom, '.account-btn') !== null, 'account button')
  return dom
}
const buttons = (dom: JSDOM, selector: string) => [...dom.window.document.querySelectorAll<HTMLButtonElement>(selector)]
const choice = (dom: JSDOM, label: string) => buttons(dom, '.account-pop .choice').find((b) => b.textContent === label) as HTMLButtonElement
const footButton = (dom: JSDOM, label: string) => buttons(dom, '.account-foot button').find((b) => b.textContent === label)
const stored = (dom: JSDOM) => JSON.parse(dom.window.localStorage.getItem('panel-prefs') ?? '{}')
const hidden = (dom: JSDOM) => query(dom, '.account-pop')?.hasAttribute('hidden')

test('the account button shows the role and opens and closes the menu', async () => {
  const dom = await open('user')
  assert.match(trigger(dom).textContent ?? '', /Kullanıcı/)
  assert.equal(hidden(dom), true)
  trigger(dom).click()
  assert.equal(hidden(dom), false)
  assert.equal(trigger(dom).getAttribute('aria-expanded'), 'true')
  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
  assert.equal(hidden(dom), true)
  trigger(dom).click()
  dom.window.document.body.click()
  assert.equal(hidden(dom), true)
})

test('choices are applied to the page, remembered, and can be reset', async () => {
  const dom = await open()
  trigger(dom).click()
  choice(dom, 'Yeşil').click()
  choice(dom, 'Sıkı').click()
  choice(dom, 'Büyük').click()
  const root = dom.window.document.documentElement
  assert.deepEqual([root.dataset.accent, root.dataset.density, root.dataset.font], ['green', 'compact', 'large'])
  assert.deepEqual(stored(dom), { accent: 'green', density: 'compact', font: 'large' })
  assert.equal(choice(dom, 'Yeşil').getAttribute('aria-pressed'), 'true')

  footButton(dom, 'Varsayılana dön')?.click()
  assert.deepEqual(stored(dom), { accent: 'blue', density: 'comfortable', font: 'normal' })
  assert.equal(root.dataset.accent, 'blue')
})

test('the theme chosen in the menu is stored like the top bar button does', async () => {
  const dom = await open()
  trigger(dom).click()
  choice(dom, 'Koyu').click()
  assert.equal(dom.window.document.documentElement.dataset.theme, 'dark')
  assert.equal(dom.window.localStorage.getItem('panel-theme'), 'dark')
})

test('unknown values fall back to the defaults and updating never changes the old object', async () => {
  const dom = await open()
  const prefs = (dom.window as unknown as { Panel: { prefs: Prefs } }).Panel.prefs
  // The page runs in its own realm, so compare plain JSON.
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(plain(prefs.sanitize({ accent: 'pink', density: 'compact', font: 7 })), { accent: 'blue', density: 'compact', font: 'normal' })
  assert.deepEqual(plain(prefs.sanitize(null)), plain(prefs.DEFAULTS))
  const before = { accent: 'blue', density: 'comfortable', font: 'normal' }
  const next = prefs.update(before, { accent: 'purple' })
  assert.equal(before.accent, 'blue')
  assert.equal(next.accent, 'purple')
})

test('the menu links to the settings and offers the sign-out', async () => {
  const dom = await open()
  trigger(dom).click()
  assert.equal(query<HTMLAnchorElement>(dom, '.account-foot a')?.getAttribute('href'), '#/ayarlar')
  assert.ok(footButton(dom, 'Çıkış'))
})

test('the Kişiselleştirme settings tab changes the same preferences, without the administrator key', async () => {
  const dom = await openPage(fixture.base, keys(), { signedIn: 'user' })
  await until(() => query(dom, '.account-btn') !== null, 'account button')
  dom.window.location.hash = '#/ayarlar/kisisellestirme'
  await until(() => query(dom, '.pref-page .choice') !== null, 'tab page')
  buttons(dom, '.pref-page .choice').find((b) => b.textContent === 'Mor')?.click()
  assert.equal(dom.window.document.documentElement.dataset.accent, 'purple')
  assert.equal(stored(dom).accent, 'purple')
  assert.equal(buttons(dom, '.pref-page .choice').find((b) => b.textContent === 'Mor')?.getAttribute('aria-pressed'), 'true')
})

test('destroy removes the two document listeners of the menu', async () => {
  const dom = await open()
  const root = query<HTMLElement & { destroy(): void }>(dom, '.account') as HTMLElement & { destroy(): void }
  trigger(dom).click()
  root.destroy()
  dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
  dom.window.document.body.click()
  assert.equal(query(dom, '.account-pop')?.hasAttribute('hidden'), false, 'the menu no longer reacts to the document')
})
