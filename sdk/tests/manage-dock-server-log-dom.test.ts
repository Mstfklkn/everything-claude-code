import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { byId, closePages, openPage, query, ready, until } from './helpers/page.ts'

let dir = ''
let fixture: Fixture
const line = (timestamp: string, level: string, source: string, message: string, extra: object = {}) => `${JSON.stringify({ timestamp, level, source, message, ...extra })}\n`

before(async () => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dock-server-')), 'logs')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'panel-2026-06-11.jsonl'), line('2026-06-11T09:00:00Z', 'info', 'panel', 'panel started') + line('2026-06-11T09:01:00Z', 'error', 'panel', 'disk problem', { path: '/x' }))
  fs.writeFileSync(path.join(dir, 'api-2026-06-11.jsonl'), line('2026-06-11T09:02:00Z', 'warn', 'api', 'queue is full'))
  fixture = await startConsole({ logDir: dir })
})
after(() => {
  fixture.close()
  fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})
afterEach(() => closePages())

const all = (dom: JSDOM, selector: string) => [...dom.window.document.querySelectorAll<HTMLElement>(selector)]
const texts = (dom: JSDOM) => all(dom, '#term .log-text').map((n) => n.textContent ?? '')
const mode = (dom: JSDOM, label: string) => all(dom, '.log-mode').find((b) => b.textContent === label) as HTMLButtonElement
const open = async (): Promise<JSDOM> => {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  ;(dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  await until(() => query(dom, '.log-modes') !== null, 'switch')
  return dom
}

test('the Sunucu switch shows the server log files, newest last, with source and details', async () => {
  const dom = await open()
  mode(dom, 'Sunucu').click()
  await until(() => texts(dom).some((t) => /disk problem/.test(t)), 'server records')
  assert.deepEqual(texts(dom).filter((t) => /^\[/.test(t)), ['[panel] panel started', '[panel] disk problem  path=/x', '[api] queue is full'])
  assert.equal(mode(dom, 'Sunucu').getAttribute('aria-pressed'), 'true')
})

test('the source list narrows the records, the level chips and the search work on them, and Yerel returns to the local lines', async () => {
  const dom = await open()
  mode(dom, 'Sunucu').click()
  await until(() => texts(dom).some((t) => /queue is full/.test(t)), 'server records')
  const select = query<HTMLSelectElement>(dom, '.log-source') as HTMLSelectElement
  select.value = 'api'
  select.dispatchEvent(new dom.window.Event('change'))
  await until(() => texts(dom).every((t) => !/panel started/.test(t)) && texts(dom).some((t) => /queue is full/.test(t)), 'only api')
  select.value = ''
  select.dispatchEvent(new dom.window.Event('change'))
  await until(() => texts(dom).some((t) => /panel started/.test(t)), 'all again')
  all(dom, '.log-chip').find((c) => /^Hata/.test(c.textContent ?? ''))?.click()
  assert.equal(texts(dom).some((t) => /disk problem/.test(t)), false, 'the error chip hides the error')
  mode(dom, 'Yerel').click()
  assert.ok(texts(dom).some((t) => /Terminal hazır/.test(t)), 'local lines are back')
  assert.equal(texts(dom).some((t) => /queue is full/.test(t)), false)
  assert.ok(byId(dom, 'term'))
})

test('for the user role the switch says so and stays on the local lines', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'user' })
  await ready(dom)
  ;(dom.window.document.querySelector('button[aria-label="Terminali aç"]') as HTMLElement).click()
  await until(() => query(dom, '.log-modes') !== null, 'switch')
  mode(dom, 'Sunucu').click()
  assert.equal(mode(dom, 'Yerel').getAttribute('aria-pressed'), 'true')
  assert.match(byId(dom, 'toasts').textContent ?? '', /süper kullanıcı/)
})
