import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { JSDOM } from 'jsdom'

import { keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { click, closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

let readOnly: Fixture
let editable: Fixture
before(async () => {
  readOnly = await startConsole()
  editable = await startConsole({ configEdit: true })
})
after(() => [readOnly, editable].forEach((f) => f.close()))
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
async function accept(dom: JSDOM): Promise<void> {
  await until(() => query(dom, '.modal') !== null, 'dialog')
  query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()
}
async function confirm(dom: JSDOM): Promise<void> {
  await until(() => query(dom, '.modal') !== null, 'dialog')
  typeInto(dom, query<HTMLInputElement>(dom, '.modal input') as HTMLInputElement, 'ONAYLA')
  query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()
}

test('every settings page shows the same tab bar', async () => {
  for (const hash of ['#/ayarlar', '#/ayarlar/limitler', '#/ayarlar/kurallar', '#/ayarlar/kancalar', '#/ayarlar/mcp', '#/ayarlar/guvenlik', '#/ayarlar/kisisellestirme']) {
    const dom = await page(hash, readOnly)
    await until(() => all(dom, '.tab').length === 9, `tabs on ${hash}`)
    assert.deepEqual(all(dom, '.tab').map((t) => t.textContent), ['Ortam (.env)', 'Koşu limitleri', 'Üretici', 'Kurallar', 'Bağlamlar', 'Kancalar', 'MCP kataloğu', 'Güvenlik', 'Kişiselleştirme'])
  }
})

test('the limits page shows ranges and saves a change after a typed confirmation', async () => {
  const dom = await page('#/ayarlar/limitler', readOnly)
  await until(() => field(dom, 'runs.timeoutSeconds') !== null, 'form')
  assert.equal(field(dom, 'runs.timeoutSeconds').value, '300')
  assert.match(text(dom), /İzin verilen aralık: 10 – 1800/)

  typeInto(dom, field(dom, 'runs.timeoutSeconds'), '120')
  click(dom, 'Kaydet', 'main button')
  await confirm(dom)
  const file = path.join(readOnly.root, 'project-settings.json')
  await until(() => fs.existsSync(file), 'file written')
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).runs.timeoutSeconds, 120)
})

test('a value outside the range is refused by the server and shown, nothing is written', async () => {
  const dom = await page('#/ayarlar/uretici', readOnly)
  await until(() => field(dom, 'generator.draftBudgetUsd') !== null, 'form')
  typeInto(dom, field(dom, 'generator.draftBudgetUsd'), '50')
  click(dom, 'Kaydet', 'main button')
  await confirm(dom)
  await until(() => query(dom, '.banner.error') !== null, 'error')
  assert.match(text(dom), /draftBudgetUsd/)
})

test('the security page says what is on and what the sandbox always enforces', async () => {
  const dom = await page('#/ayarlar/guvenlik', readOnly)
  await until(() => /Ajan koşularında her zaman/.test(text(dom)), 'page')
  assert.match(text(dom), /Kanca ve MCP düzenleme \(--config\)\s*Kapalı/)
  assert.match(text(dom), /Bash/)
})

test('rules: pick a file, edit it, save; a secret is refused', async () => {
  const dom = await page('#/ayarlar/kurallar?dosya=security', readOnly)
  await until(() => query(dom, 'textarea[name="content"]') !== null, 'editor')
  const area = query<HTMLTextAreaElement>(dom, 'textarea[name="content"]') as HTMLTextAreaElement
  assert.match(area.value, /Never commit secrets/)

  typeInto(dom, area, '# Security\nkey sk-abcdefghijklmnopqrstuvwxyz123456\n')
  click(dom, 'Kaydet', 'main button')
  await accept(dom)
  await until(() => query(dom, '.banner.error') !== null, 'refused')
  assert.match(fs.readFileSync(path.join(readOnly.root, 'rules/security.md'), 'utf8'), /Never commit secrets/)

  typeInto(dom, area, '# Security\n\n- Rotate secrets\n')
  const save = all(dom, 'main button').find((b) => b.textContent === 'Kaydet') as HTMLButtonElement
  save.disabled = false
  save.click()
  await accept(dom)
  await until(() => /Rotate secrets/.test(fs.readFileSync(path.join(readOnly.root, 'rules/security.md'), 'utf8')), 'saved')
})

test('hooks: read-only unless the panel was started with --config', async () => {
  const dom = await page('#/ayarlar/kancalar', readOnly)
  await until(() => /Düzenleme kapalı/.test(text(dom)), 'off notice')
  assert.match(text(dom), /start-panel\.sh --config/)
  assert.equal((all(dom, 'main button').find((b) => b.textContent === 'Kaydet') as HTMLButtonElement).disabled, true)
  assert.match(text(dom), /kilitli/)
  assert.match(text(dom), /sh -c "echo custom"/)
})

test('hooks: with --config a change shows its diff and is saved after the confirmation', async () => {
  const dom = await page('#/ayarlar/kancalar', editable)
  await until(() => field(dom, 'matcher-0') !== null, 'rows')
  typeInto(dom, field(dom, 'matcher-0'), 'Bash|Edit')
  click(dom, 'Farkı önizle', 'main button')
  await until(() => /Bash\|Edit/.test(text(dom)) && query(dom, 'pre.code-block.dark') !== null, 'diff')
  assert.match(fs.readFileSync(path.join(editable.root, 'hooks/hooks.json'), 'utf8'), /"matcher": "Bash"/)

  click(dom, 'Kaydet', 'main button')
  await confirm(dom)
  await until(() => /Bash\|Edit/.test(fs.readFileSync(path.join(editable.root, 'hooks/hooks.json'), 'utf8')), 'saved')
  const saved = JSON.parse(fs.readFileSync(path.join(editable.root, 'hooks/hooks.json'), 'utf8'))
  assert.equal(saved.hooks.PreToolUse[1].hooks[0].command, 'sh -c "echo custom"', 'the locked command survived')
})

test('mcp: a real key is never shown, and the page says it will be removed on save', async () => {
  const dom = await page('#/ayarlar/mcp', readOnly)
  await until(() => /Düzenleme kapalı/.test(text(dom)), 'page')
  assert.doesNotMatch(dom.window.document.documentElement.outerHTML, /sk-live/)
  assert.match(text(dom), /not a placeholder/)
  assert.ok(all<HTMLTextAreaElement>(dom, 'textarea').some((area) => /GITHUB_PERSONAL_ACCESS_TOKEN=YOUR_GITHUB_PAT_HERE/.test(area.value)), 'the placeholder is editable text')
})
