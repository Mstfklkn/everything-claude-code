import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { click, closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

let plain: Fixture
let withAi: Fixture
let replies: string[]
const prompts: string[] = []

before(async () => {
  plain = await startConsole()
  withAi = await startConsole({ ai: async (prompt) => (prompts.push(prompt), replies.shift() ?? '{}') })
})
after(() => [plain, withAi].forEach((f) => f.close()))
afterEach(() => closePages())

const all = <T extends Element = HTMLElement>(dom: JSDOM, selector: string): T[] => [...dom.window.document.querySelectorAll<T>(selector)]
async function page(hash: string, fixture: Fixture): Promise<JSDOM> {
  const dom = await openPage(fixture.base, keys())
  await ready(dom)
  dom.window.location.hash = hash
  await new Promise((resolve) => setTimeout(resolve, 50))
  return dom
}
const field = (dom: JSDOM, name: string) => query<HTMLInputElement>(dom, `[name="${name}"]`) as HTMLInputElement

const DESC = 'Reviews SQL migrations for locking problems. Use PROACTIVELY when a migration file changes.'

test('typing in the create form shows a live preview with the file text and problems', async () => {
  const dom = await page('#/ajanlar/yeni', plain)
  await until(() => field(dom, 'name') !== null, 'form')
  typeInto(dom, field(dom, 'name'), 'Bad Name')
  typeInto(dom, field(dom, 'description'), DESC)
  typeInto(dom, field(dom, 'role'), 'a migration reviewer')
  await until(() => /kebab-case|lowercase/i.test(text(dom)), 'error preview')

  typeInto(dom, field(dom, 'name'), 'sql-reviewer')
  await until(() => /Kaydedilecek dosya: sql-reviewer/.test(text(dom)), 'preview')
  assert.match(text(dom), /tools: Read, Grep, Glob/)
  assert.equal(fs.existsSync(path.join(plain.root, 'agents', 'sql-reviewer.md')), false, 'a preview writes nothing')
})

test('the create form can make an orchestrator by ticking delegates', async () => {
  const dom = await page('#/ajanlar/yeni', plain)
  await until(() => field(dom, 'name') !== null, 'form')
  typeInto(dom, field(dom, 'name'), 'lead-agent')
  typeInto(dom, field(dom, 'description'), DESC)
  typeInto(dom, field(dom, 'role'), 'a coordinator')
  const box = query<HTMLInputElement>(dom, '[data-list="delegates"] input[value="planner"]') as HTMLInputElement
  box.checked = true
  box.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  await until(() => /delegates: planner/.test(text(dom)), 'preview with delegates')
})

test('without --allow-ai the AI card only explains how to turn it on', async () => {
  const dom = await page('#/ajanlar/yeni', plain)
  await until(() => /Yapay zekâ ile taslak/.test(text(dom)), 'card')
  assert.match(text(dom), /start-panel\.sh --ai/)
  assert.equal(query(dom, '[name="ai-request"]'), null)
})

test('with --allow-ai a draft fills the form after the spend is acknowledged, and is not saved', async () => {
  replies = [JSON.stringify({ name: 'sql-reviewer', description: DESC, role: 'a migration reviewer', process: ['Read the migration', 'Check locks'] })]
  const dom = await page('#/ajanlar/yeni', withAi)
  await until(() => query(dom, '[name="ai-request"]') !== null, 'ai card')
  typeInto(dom, query<HTMLTextAreaElement>(dom, '[name="ai-request"]') as HTMLTextAreaElement, 'review sql migrations')

  click(dom, 'Taslak oluştur')
  await until(() => /harcama onay kutusunu/.test(text(dom)), 'needs acknowledgement')
  assert.equal(prompts.length, 0, 'nothing is sent before the acknowledgement')

  const confirm = query<HTMLInputElement>(dom, '[name="ai-confirm"]') as HTMLInputElement
  confirm.checked = true
  click(dom, 'Taslak oluştur')
  await until(() => /Taslak forma yerleşti/.test(text(dom)), 'draft')
  assert.equal(field(dom, 'name').value, 'sql-reviewer')
  assert.equal(query<HTMLTextAreaElement>(dom, '[name="process"]')?.value, 'Read the migration\nCheck locks')
  await until(() => /Kaydedilecek dosya: sql-reviewer/.test(text(dom)), 'preview of the draft')
  assert.equal(fs.existsSync(path.join(withAi.root, 'agents', 'sql-reviewer.md')), false)
})

test('an AI failure is shown and the form stays usable', async () => {
  replies = ['not json', 'still not json']
  const dom = await page('#/ajanlar/yeni', withAi)
  await until(() => query(dom, '[name="ai-request"]') !== null, 'ai card')
  typeInto(dom, query<HTMLTextAreaElement>(dom, '[name="ai-request"]') as HTMLTextAreaElement, 'anything')
  ;(query<HTMLInputElement>(dom, '[name="ai-confirm"]') as HTMLInputElement).checked = true
  click(dom, 'Taslak oluştur')
  await until(() => query(dom, '.banner.error') !== null, 'error banner')
  assert.equal((all(dom, 'button').find((b) => b.textContent === 'Taslak oluştur') as HTMLButtonElement).disabled, false)
})

test('the improve tab shows a diff and applying it saves body and description only', async () => {
  replies = [JSON.stringify({ description: 'Plans things very carefully. Use PROACTIVELY when a plan is needed.', body: 'You are a careful planner.' })]
  const dom = await page('#/ajanlar/planner?sekme=ai', withAi)
  await until(() => query(dom, '[name="ai-request"]') !== null, 'improve tab')
  typeInto(dom, query<HTMLTextAreaElement>(dom, '[name="ai-request"]') as HTMLTextAreaElement, 'be careful')
  ;(query<HTMLInputElement>(dom, '[name="ai-confirm"]') as HTMLInputElement).checked = true
  click(dom, 'Öneri iste')
  await until(() => /Öneriyi uygula/.test(text(dom)), 'diff')
  assert.match(text(dom), /\+You are a careful planner\./)
  const file = path.join(withAi.root, 'agents', 'planner.md')
  assert.match(fs.readFileSync(file, 'utf8'), /You are a planner\./, 'not saved yet')

  click(dom, 'Öneriyi uygula')
  await until(() => /You are a careful planner\./.test(fs.readFileSync(file, 'utf8')), 'saved')
  assert.match(fs.readFileSync(file, 'utf8'), /tools: Read, Grep, Glob/)
})

test('the improve tab explains that AI is off when it is', async () => {
  const dom = await page('#/ajanlar/planner?sekme=ai', plain)
  await until(() => /start-panel\.sh --ai/.test(text(dom)), 'notice')
  assert.equal(query(dom, '[name="ai-request"]'), null)
})

test('copy: the item page leads to the create page with the source selected, and the copy is made', async () => {
  const dom = await page('#/ajanlar/planner', plain)
  await until(() => all(dom, 'button').some((b) => b.textContent === 'Kopyala'), 'copy button')
  click(dom, 'Kopyala')
  await until(() => query(dom, '[data-testid="clone-card"]') !== null, 'clone card')
  assert.equal((query<HTMLSelectElement>(dom, '[name="clone-from"]') as HTMLSelectElement).value, 'planner')
  typeInto(dom, field(dom, 'clone-name'), 'planner-copy')
  click(dom, 'Kopyala', '[data-testid="clone-card"] button')
  await until(() => fs.existsSync(path.join(plain.root, 'agents', 'planner-copy.md')), 'copy written')
})
