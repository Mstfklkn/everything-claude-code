import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { closePages, openPage, query, ready, until } from './helpers/page.ts'

let fixture: Fixture
before(async () => {
  fixture = await startConsole({ graphify: true, installEnabled: true, teams: true })
})
after(() => fixture.close())
afterEach(() => closePages())

// A null passed to a node's append() is printed as the word "null"; this catches that on every page.
test('no page prints the words "null" or "undefined" as text', async () => {
  const hashes = ['#/genel', '#/ajanlar', '#/skiller', '#/komutlar', '#/graf', '#/graphify', '#/calismalar', '#/takimlar', '#/baglantilar', '#/bagimliliklar', '#/ayarlar', '#/ayarlar/limitler', '#/ayarlar/guvenlik', '#/ayarlar/kisisellestirme', '#/ayarlar/kurallar', '#/ayarlar/kancalar', '#/ayarlar/mcp']
  for (const hash of hashes) {
    const dom = await openPage(fixture.base, keys())
    await ready(dom)
    dom.window.location.hash = hash
    await until(() => (query(dom, '#content')?.textContent ?? '').length > 20, `content of ${hash}`)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.doesNotMatch(query(dom, '#content')?.textContent ?? '', /\bnull\b|\bundefined\b|NaN/, hash)
    closePages()
  }
})

test('append, prepend and replaceChildren skip null, undefined and false instead of printing them', async () => {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  const doc = dom.window.document
  // The page's own calls pass nulls; the DOM types do not allow it, so the element is typed loosely.
  const box = doc.createElement('div') as unknown as { append(...c: unknown[]): void; prepend(...c: unknown[]): void; replaceChildren(...c: unknown[]): void; textContent: string }
  box.append('a', null, undefined, false, [null, 'b'], doc.createElement('i'))
  box.prepend(null, 'z')
  assert.equal(box.textContent, 'zab')
  box.replaceChildren(false, 'only')
  assert.equal(box.textContent, 'only')
  closePages()
})
