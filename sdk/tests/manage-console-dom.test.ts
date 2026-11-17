import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { JSDOM } from 'jsdom'

import { ADMIN, SECRET, TOKEN, keys, startConsole, type Fixture } from './helpers/console-fixture.ts'
import { byId, click, closePages, openPage, query, ready, text, type as typeInto, until } from './helpers/page.ts'

let fixture: Fixture
let withDeps: Fixture
let noAdmin: Fixture

before(async () => {
  fixture = await startConsole()
  withDeps = await startConsole({ installEnabled: true })
  noAdmin = await startConsole({ admin: false })
})
after(() => [fixture, withDeps, noAdmin].forEach((f) => f.close()))
afterEach(() => closePages())

const all = <T extends Element = HTMLElement>(dom: JSDOM, selector: string): T[] => [...dom.window.document.querySelectorAll<T>(selector)]
const page = async (hash: string, which: Fixture = fixture, withKeys = true): Promise<JSDOM> => {
  const dom = await openPage(which.base, withKeys ? keys() : hash)
  await ready(dom)
  if (withKeys && hash) {
    dom.window.location.hash = hash
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return dom
}
const confirmDialog = async (dom: JSDOM, word?: string): Promise<void> => {
  await until(() => query(dom, '.modal') !== null, 'dialog')
  if (word) typeInto(dom, query<HTMLInputElement>(dom, '.modal input') as HTMLInputElement, word)
  query<HTMLButtonElement>(dom, '.modal-foot .btn.primary')?.click()
}

test('without a session the page shows the sign-in and loads nothing else', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: null })
  await until(() => query(dom, 'form.login') !== null, 'sign-in')
  assert.equal(query(dom, '#nav a'), null)
})

test('nothing secret is kept in the page: no key and no role in the storage, and a key in the address is ignored', async () => {
  const dom = await openPage(fixture.base, '#token=' + TOKEN + '&admin=' + ADMIN)
  await ready(dom)
  assert.equal(dom.window.sessionStorage.length, 0)
  assert.equal(dom.window.localStorage.getItem('panel-token'), null)
})

test('a session the server does not know any more leads back to the sign-in instead of a wall of errors', async () => {
  const dom = await openPage(fixture.base, '')
  await ready(dom)
  const panel = (dom.window as unknown as { Panel: { api(m: string, p: string, b?: unknown): Promise<unknown>; login: { expired(): Promise<never> } } }).Panel
  let sentBack = 0
  panel.login.expired = () => (sentBack += 1, new Promise<never>(() => {}))
  await panel.api('POST', '/api/logout', {}) // the session ends at the server (the panel restarted, or the time ran out)
  void panel.api('GET', '/api/items')
  // The page's other requests in flight (status, repository) meet the same 401, so more than one call is fine.
  await until(() => sentBack >= 1, 'sent back to the sign-in')
})

test('navigation lists every area with the counts of resources', async () => {
  const dom = await page('#/genel')
  const nav = all(dom, '#nav a.nav-item').map((a) => a.textContent ?? '')
  for (const label of ['Genel Bakış', 'Ajanlar', 'Skiller', 'Komutlar', 'Çalışmalar', 'Bağlantılar', 'Bağımlılıklar', 'Ayarlar']) assert.ok(nav.some((n) => n.startsWith(label)), label)
  assert.ok(nav.some((n) => /^Ajanlar1$/.test(n)))
  assert.equal(query(dom, '#nav a.active')?.textContent?.startsWith('Genel Bakış'), true)
})

test('navigation links to OmniRoute on the panel\'s own host in a new tab without leaking the opener', async () => {
  const dom = await page('#/genel')
  // OmniRoute is bound to 127.0.0.1 (OMNIROUTE_SERVER_HOST); the link follows the host the panel was opened on.
  const link = query(dom, `#nav a[href="http://${new URL(fixture.base).hostname}:20128"]`)
  assert.ok(link, 'OmniRoute link')
  assert.equal(link.getAttribute('target'), '_blank')
  assert.equal(link.getAttribute('rel'), 'noopener noreferrer')
  assert.equal(link.classList.contains('active'), false)
})

test('overview shows counts, services, git, alerts and recent runs', async () => {
  const dom = await page('#/genel')
  await until(() => /Son çalışmalar/.test(text(dom)) && /Depo/.test(text(dom)), 'overview')
  const body = text(dom)
  assert.match(body, /Ajanlar1/)
  assert.match(body, /Çalışıyor/)
  assert.match(body, /abc123def456/)
  assert.match(body, /eklenti kopyası bu depodan eski/i)
  assert.match(body, /run-0001/)
})

test('the agent list filters as you type and opens a detail page', async () => {
  const dom = await page('#/ajanlar')
  await until(() => all(dom, 'table.data tbody tr').length === 1, 'table')
  typeInto(dom, query<HTMLInputElement>(dom, '.filter input') as HTMLInputElement, 'nothing-matches')
  assert.match(text(dom), /Eşleşen kayıt yok/)
  typeInto(dom, query<HTMLInputElement>(dom, '.filter input') as HTMLInputElement, 'plan')
  click(dom, /^planner/, 'table.data tbody tr')
  await until(() => query(dom, '.tab') !== null, 'detail')
  assert.match(text(dom), /Plans things carefully/)
  assert.deepEqual(all(dom, '.tab').map((t) => t.textContent), ['Genel', 'Düzenle', 'AI ile geliştir', 'Git farkı'])
})

test('the edit tab saves the changed description and body to the file', async () => {
  const dom = await page('#/ajanlar/planner?sekme=duzenle')
  await until(() => query(dom, 'form.form') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="description"]') as HTMLInputElement, 'Plans very carefully.')
  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="body"]') as HTMLTextAreaElement, 'New body text.')
  click(dom, 'Kaydet')
  await until(() => /description: Plans very carefully\./.test(fs.readFileSync(path.join(fixture.root, 'agents/planner.md'), 'utf8')), 'file written')
  assert.match(fs.readFileSync(path.join(fixture.root, 'agents/planner.md'), 'utf8'), /New body text\./)
})

test('granting a risky tool asks for understanding first, and the server refusal is shown', async () => {
  const dom = await page('#/ajanlar/planner?sekme=duzenle')
  await until(() => query(dom, '[data-list="tools"]') !== null, 'tools')
  const bash = all<HTMLInputElement>(dom, '[data-list="tools"] input').find((i) => i.value === 'Bash') as HTMLInputElement
  bash.checked = true
  bash.dispatchEvent(new dom.window.Event('change'))
  await until(() => /Riskli yetki/.test(text(dom)), 'risk banner')
  click(dom, 'Kaydet')
  await until(() => /confirmation|onay/i.test(query(dom, '.banner.error')?.textContent ?? ''), 'server refusal')
  assert.doesNotMatch(fs.readFileSync(path.join(fixture.root, 'agents/planner.md'), 'utf8'), /Bash/)
})

test('the diff tab shows the git difference', async () => {
  const dom = await page('#/ajanlar/planner?sekme=fark')
  await until(() => /\+ added line/.test(text(dom)), 'diff')
})

test('creating an agent writes the file and opens its page', async () => {
  const dom = await page('#/ajanlar/yeni')
  await until(() => query(dom, 'input[name="name"]') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="name"]') as HTMLInputElement, 'sql-reviewer')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="description"]') as HTMLInputElement, 'Reviews SQL migrations. Use PROACTIVELY when a migration file changes.')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="role"]') as HTMLInputElement, 'a migration reviewer')
  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="process"]') as HTMLTextAreaElement, 'Read it\nCheck locks')
  click(dom, 'Oluştur')
  await until(() => dom.window.location.hash === '#/ajanlar/sql-reviewer', 'navigation')
  assert.match(fs.readFileSync(path.join(fixture.root, 'agents/sql-reviewer.md'), 'utf8'), /2\. Check locks/)
  fs.rmSync(path.join(fixture.root, 'agents/sql-reviewer.md'))
})

test('an error from the server stays on the form', async () => {
  const dom = await page('#/ajanlar/yeni')
  await until(() => query(dom, 'input[name="name"]') !== null, 'form')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="name"]') as HTMLInputElement, '../evil')
  click(dom, 'Oluştur')
  await until(() => query(dom, '.banner.error') !== null, 'error banner')
  assert.equal(dom.window.location.hash, '#/ajanlar/yeni')
})

test('starting a run opens the terminal drawer, streams the output and shows the result as text', async () => {
  const dom = await page('#/calismalar/yeni')
  await until(() => query(dom, 'textarea[name="task"]') !== null, 'form')
  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="task"]') as HTMLTextAreaElement, 'plan it')
  assert.equal(byId(dom, 'dock').hidden, true)
  click(dom, 'Çalıştır', 'main button')
  await until(() => !byId(dom, 'dock').hidden, 'dock')
  await until(() => /--- result ---/.test(byId(dom, 'term').textContent ?? ''), 'result')
  const term = byId(dom, 'term')
  assert.match(term.textContent ?? '', /\[tool\] Read/)
  assert.match(term.textContent ?? '', /Working on <i>it<\/i>/)
  assert.equal(term.querySelector('i, b'), null, 'terminal text is never markup')
  assert.ok(fixture.calls.includes('startRun planner'))
  assert.match(byId(dom, 'dock-status').textContent ?? '', /Başarılı/)
  assert.equal(dom.window.location.hash.startsWith('#/calismalar/run-0002'), true)
})

test('the run list and a run page come from the agent API, and results are not markup', async () => {
  const dom = await page('#/calismalar')
  await until(() => /plan it/.test(text(dom)), 'run list')
  click(dom, /run-0001/, 'table.data tbody tr')
  await until(() => /Sonuç/.test(text(dom)), 'run page')
  assert.ok(all(dom, '.code-block').some((block) => /the <b>plan<\/b>/.test(block.textContent ?? '')), 'the result is shown literally')
  assert.equal(query(dom, '.code-block b'), null)
})

test('terminal commands work and anything else is refused', async () => {
  const dom = await page('#/genel')
  click(dom, 'Terminali aç', 'button')
  const run = async (line: string) => {
    typeInto(dom, byId(dom, 'dock-input') as HTMLInputElement, line)
    byId(dom, 'dock-form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
  }
  await until(() => /Terminal hazır/.test(byId(dom, 'term').textContent ?? ''), 'welcome')
  await run('help')
  await until(() => /run <ajan> <görev>/.test(byId(dom, 'term').textContent ?? ''), 'help')
  await run('rm -rf /')
  await until(() => /Bilinmeyen komut: rm/.test(byId(dom, 'term').textContent ?? ''), 'refusal')
  await run('agents')
  await until(() => /builtin-explore \(builtin\)/.test(byId(dom, 'term').textContent ?? ''), 'agents')
})

test('settings are locked for the user role', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'user' })
  await ready(dom)
  dom.window.location.hash = '#/ayarlar'
  await until(() => /Ayarlar kilitli/.test(text(dom)), 'locked')
})

test('settings never show a secret, and a change needs a typed confirmation before it is written', async () => {
  const dom = await page('#/ayarlar')
  await until(() => all(dom, '.row-card').length === 9, 'rows')
  assert.doesNotMatch(dom.window.document.documentElement.outerHTML, new RegExp(SECRET))
  const port = query<HTMLInputElement>(dom, 'input[data-key="AGENT_API_PORT"]') as HTMLInputElement
  assert.equal(port.value, '8787')
  typeInto(dom, port, '9100')
  await until(() => query(dom, '.save-bar') !== null && !(query(dom, '.save-bar') as HTMLElement).hidden, 'save bar')
  click(dom, 'Kaydet', '.save-bar button')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  const confirm = query<HTMLButtonElement>(dom, '.modal-foot .btn.primary') as HTMLButtonElement
  assert.equal(confirm.disabled, true)
  typeInto(dom, query<HTMLInputElement>(dom, '.modal input') as HTMLInputElement, 'yanlış')
  assert.equal(confirm.disabled, true)
  assert.match(fs.readFileSync(path.join(fixture.root, '.env'), 'utf8'), /AGENT_API_PORT=8787/)
  await confirmDialog(dom, 'ONAYLA')
  await until(() => /AGENT_API_PORT=9100/.test(fs.readFileSync(path.join(fixture.root, '.env'), 'utf8')), 'file written')
  await until(() => /Yeniden başlatma gerekir/.test(text(dom)), 'restart notice')
  assert.match(fs.readFileSync(path.join(fixture.root, '.env'), 'utf8'), new RegExp(`AGENT_API_TOKEN=${SECRET}`))
  typeInto(dom, query<HTMLInputElement>(dom, 'input[data-key="AGENT_API_PORT"]') as HTMLInputElement, '8787')
  click(dom, 'Kaydet', '.save-bar button')
  await confirmDialog(dom, 'ONAYLA')
  await until(() => /AGENT_API_PORT=8787/.test(fs.readFileSync(path.join(fixture.root, '.env'), 'utf8')), 'restored')
})

test('a secret is replaced without ever being shown, and generating one keeps the value on the server', async () => {
  const dom = await page('#/ayarlar')
  await until(() => all(dom, '.row-card').length === 9, 'rows')
  const tokenRow = all(dom, '.row-card')[0]
  ;[...tokenRow.querySelectorAll('button')].find((b) => b.textContent === 'Üret')?.click()
  await until(() => /yeni rastgele anahtar üretilecek/.test(text(dom)), 'pending')
  click(dom, 'Kaydet', '.save-bar button')
  await confirmDialog(dom, 'ONAYLA')
  await until(() => /AGENT_API_TOKEN=G{48}/.test(fs.readFileSync(path.join(fixture.root, '.env'), 'utf8')), 'generated')
  assert.doesNotMatch(dom.window.document.documentElement.outerHTML, /G{48}/)
  fs.writeFileSync(path.join(fixture.root, '.env'), `AGENT_API_TOKEN=${SECRET}\nAGENT_API_PORT=8787\n`, { mode: 0o600 })
})

test('connections show the API, MCP, plugin and git, and the API actions need a confirmation', async () => {
  const dom = await page('#/baglantilar')
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'mcp loaded')
  const body = text(dom)
  assert.match(body, /4242/)
  assert.match(body, /Claude Code eklentisi/)
  assert.match(body, /abc123def456/)
  assert.equal(all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent === 'Başlat')?.disabled, true, 'already running')
  fixture.calls.length = 0
  click(dom, 'Durdur')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.deepEqual(fixture.calls, [], 'nothing happens before the dialog is confirmed')
  await confirmDialog(dom)
  await until(() => fixture.calls.includes('api stop'), 'stop called')
})

test('cancelling a dialog does nothing', async () => {
  const dom = await page('#/baglantilar')
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'mcp loaded')
  fixture.calls.length = 0
  click(dom, 'Yeniden kaydet')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  click(dom, 'Vazgeç', '.modal button')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.deepEqual(fixture.calls, [])
  assert.equal(query(dom, '.modal'), null)
})

test('actions are disabled and explained for the user role', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'user' })
  await ready(dom)
  dom.window.location.hash = '#/baglantilar'
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'loaded')
  assert.equal(all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent === 'Yeniden kaydet')?.disabled, true)
  assert.match(text(dom), /süper kullanıcı gerektirir/)
})

test('dependencies list the packages, check for updates, and keep updating off unless allowed', async () => {
  const dom = await page('#/bagimliliklar')
  await until(() => all(dom, 'table.data tbody tr').length === 2, 'table')
  assert.match(text(dom), /--allow-install/)
  click(dom, 'Güncellemeleri denetle')
  await until(() => /aralıkta: 4\.6\.6/.test(text(dom)), 'check result')
  assert.equal(all(dom, 'button').find((b) => b.textContent === 'Güncelle'), undefined, 'no update button when updates are off')
  assert.equal(all(dom, 'button').find((b) => /Tip denetimi/.test(b.textContent ?? '')), undefined)
})

test('with updates allowed, updating a package asks first and starts a job', async () => {
  const dom = await page('#/bagimliliklar', withDeps)
  await until(() => all(dom, 'table.data tbody tr').length === 2, 'table')
  click(dom, 'Güncellemeleri denetle')
  await until(() => all(dom, 'button').some((b) => b.textContent === 'Güncelle'), 'update button')
  withDeps.calls.length = 0
  click(dom, 'Güncelle')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.deepEqual(withDeps.calls, [])
  await confirmDialog(dom)
  await until(() => withDeps.calls.includes('job npm update zod'), 'job started')
})

test('search finds a resource and opens it', async () => {
  const dom = await page('#/genel')
  const input = query<HTMLInputElement>(dom, '.search input') as HTMLInputElement
  typeInto(dom, input, 'tdd')
  await until(() => /tdd-flow/.test(query(dom, '.search-results')?.textContent ?? ''), 'results')
  query<HTMLButtonElement>(dom, '.search-item')?.click()
  await until(() => dom.window.location.hash === '#/skiller/tdd-flow', 'navigation')
})

test('the theme button switches the colour scheme and remembers it', async () => {
  const dom = await page('#/genel')
  const button = query<HTMLButtonElement>(dom, 'button[aria-label="Tema"]') as HTMLButtonElement
  button.click()
  assert.equal(dom.window.document.documentElement.dataset.theme, 'light')
  button.click()
  assert.equal(dom.window.document.documentElement.dataset.theme, 'dark')
  assert.equal(dom.window.localStorage.getItem('panel-theme'), 'dark')
})

test('an unknown page says so and offers a way back', async () => {
  const dom = await page('#/yok-boyle-bir-sayfa')
  await until(() => /Sayfa bulunamadı/.test(text(dom)), 'not found')
})

test('without the administrator features the console still works for viewing', async () => {
  const dom = await openPage(noAdmin.base, keys())
  await ready(dom)
  dom.window.location.hash = '#/ajanlar'
  await until(() => all(dom, 'table.data tbody tr').length === 1, 'list')
})

test('the new-run page offers parallel runs; the batch page shows each agent and its result as text', async () => {
  const dom = await page('#/calismalar/yeni')
  await until(() => all(dom, 'input[name="parallel-agent"]').length >= 2, 'agent boxes')
  const start = all(dom, 'main button').find((b) => /paralel/.test(b.textContent ?? '')) as HTMLButtonElement
  assert.equal(start.disabled, true, 'needs at least two agents')

  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="task"]') as HTMLTextAreaElement, 'plan it')
  const boxes = all(dom, 'input[name="parallel-agent"]') as HTMLInputElement[]
  for (const box of boxes.slice(0, 2)) {
    box.checked = true
    box.dispatchEvent(new dom.window.Event('change'))
  }
  assert.equal(start.disabled, false)
  start.click()

  await until(() => dom.window.location.hash === '#/toplu/batch-0001' || /toplu\/batch-0001/.test(dom.window.location.hash), 'batch page')
  await until(() => /Kısmen|Başarılı|Başarısız/.test(text(dom)) && /broke/.test(text(dom)), 'items')
  assert.ok(fixture.calls.some((c) => c.startsWith('startBatch ')))
  assert.equal(dom.window.document.querySelector('main i, main b'), null, 'results and errors are never markup')
  assert.ok(!/null/.test(dom.window.document.querySelector('main')?.textContent ?? ''), 'no stray "null" text for a batch without board or changes')
})

test('parallel runs can talk and write; the batch page then shows the board and the changed files as text', async () => {
  const dom = await page('#/calismalar/yeni')
  await until(() => all(dom, 'input[name="parallel-agent"]').length >= 2, 'agent boxes')
  const talk = query<HTMLInputElement>(dom, 'input[name="parallel-talk"]') as HTMLInputElement
  const write = query<HTMLInputElement>(dom, 'input[name="parallel-write"]') as HTMLInputElement
  assert.equal(write.disabled, true, 'writing needs talking')
  talk.checked = true
  talk.dispatchEvent(new dom.window.Event('change'))
  assert.equal(write.disabled, false)
  write.checked = true
  write.dispatchEvent(new dom.window.Event('change'))

  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="task"]') as HTMLTextAreaElement, 'plan it')
  const boxes = all(dom, 'input[name="parallel-agent"]') as HTMLInputElement[]
  for (const box of boxes.slice(0, 2)) {
    box.checked = true
    box.dispatchEvent(new dom.window.Event('change'))
  }
  const start = all(dom, 'main button').find((b) => /paralel/.test(b.textContent ?? '')) as HTMLButtonElement
  assert.equal(start.disabled, false)
  start.click()

  await until(() => /toplu\/batch-0001/.test(dom.window.location.hash), 'batch page')
  await until(() => /Pano/.test(text(dom)) && /api is <b>v2<\/b>/.test(text(dom)), 'board shown as text')
  await until(() => /Değişen dosyalar/.test(text(dom)) && /src\/a\.ts/.test(text(dom)), 'changes')
  assert.ok(fixture.calls.some((c) => c === 'startBatch planner,architect talk write' || /startBatch .* talk write/.test(c)))
  assert.equal(dom.window.document.querySelector('main b'), null, 'notes are never markup')
})

test('a merging agent can be chosen; the batch page shows its report as text', async () => {
  const dom = await page('#/calismalar/yeni')
  await until(() => all(dom, 'input[name="parallel-agent"]').length >= 2, 'agent boxes')
  const merge = query<HTMLSelectElement>(dom, 'select[name="parallel-merge"]') as HTMLSelectElement
  assert.equal(merge.value, '', 'no merge by default')
  merge.value = 'planner'
  typeInto(dom, query<HTMLTextAreaElement>(dom, 'textarea[name="task"]') as HTMLTextAreaElement, 'plan it')
  for (const box of (all(dom, 'input[name="parallel-agent"]') as HTMLInputElement[]).slice(0, 2)) {
    box.checked = true
    box.dispatchEvent(new dom.window.Event('change'))
  }
  ;(all(dom, 'main button').find((b) => /paralel/.test(b.textContent ?? '')) as HTMLButtonElement).click()
  await until(() => /toplu\/batch-0001/.test(dom.window.location.hash), 'batch page')
  await until(() => /Birleştirilmiş rapor/.test(text(dom)) && /ONE <i>REPORT<\/i>/.test(text(dom)), 'summary as text')
  assert.ok(fixture.calls.some((c) => /startBatch .* merge:planner/.test(c)))
  assert.equal(dom.window.document.querySelector('main i'), null)
})

test('talking is limited to five agents in the form', async () => {
  const dom = await page('#/calismalar/yeni')
  await until(() => all(dom, 'input[name="parallel-agent"]').length >= 2, 'agent boxes')
  const talk = query<HTMLInputElement>(dom, 'input[name="parallel-talk"]') as HTMLInputElement
  assert.match(text(dom), /en çok 5/)
  assert.ok(talk)
})

test('the main menu has an MCP bridge page with state, tools, the command for other projects and the graphs', async () => {
  const dom = await page('#/mcp')
  assert.ok(all(dom, '#nav a.nav-item').some((a) => (a.textContent ?? '').startsWith('MCP Köprüsü')))
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'mcp loaded')
  await until(() => /graphify_report/.test(text(dom)), 'tools loaded')
  const body = text(dom)
  for (const name of ['list_agents', 'run_agent', 'run_agents', 'graphify_list', 'graphify_search', 'graphify_node', 'graphify_path', 'graphify_report']) assert.match(body, new RegExp(name), name)
  assert.match(body, /claude mcp add --scope user local-agents -- npm --prefix \/repo run --silent sdk:mcp/)
  assert.equal(query(dom, '#nav a.active')?.textContent?.startsWith('MCP Köprüsü'), true)
})

test('the MCP page registers through the same confirmation as the connections page', async () => {
  const dom = await page('#/mcp')
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'mcp loaded')
  fixture.calls.length = 0
  click(dom, 'Yeniden kaydet')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.deepEqual(fixture.calls, [], 'nothing happens before the dialog is confirmed')
  await confirmDialog(dom)
  await until(() => fixture.calls.some((call) => /mcp/.test(call)), 'register called')
})

test('the MCP page disables the actions for the user role and says why', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'user' })
  await ready(dom)
  dom.window.location.hash = '#/mcp'
  await until(() => /Kayıtlı ve bağlı/.test(text(dom)), 'loaded')
  assert.equal(all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent === 'Yeniden kaydet')?.disabled, true)
  assert.match(text(dom), /süper kullanıcı gerektirir/)
})

test('the MCP page lists the models and adds and removes one, always after a confirmation', async () => {
  const dom = await page('#/mcp')
  await until(() => /Yeni model ekle/.test(text(dom)), 'models loaded')
  for (const id of ['sonnet', 'opus', 'haiku', 'fable']) assert.match(text(dom), new RegExp(id))
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="model-id"]') as HTMLInputElement, 'claude-test-7')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="model-label"]') as HTMLInputElement, 'Test Seven')
  click(dom, 'Modeli ekle')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.equal(fs.existsSync(path.join(fixture.root, 'model-catalog.json')), false, 'nothing is saved before the dialog is confirmed')
  await confirmDialog(dom)
  await until(() => fs.existsSync(path.join(fixture.root, 'model-catalog.json')), 'saved')
  await until(() => /claude-test-7/.test(text(dom)) && /Test Seven/.test(text(dom)), 'listed')
  click(dom, 'Çıkar')
  await confirmDialog(dom)
  await until(() => !/claude-test-7/.test(text(dom)), 'removed')
})

test('a model id that is not a claude id is refused with the reason on screen', async () => {
  const dom = await page('#/mcp')
  await until(() => /Yeni model ekle/.test(text(dom)), 'models loaded')
  typeInto(dom, query<HTMLInputElement>(dom, 'input[name="model-id"]') as HTMLInputElement, 'gpt-5')
  click(dom, 'Modeli ekle')
  await confirmDialog(dom)
  await new Promise((resolve) => setTimeout(resolve, 150))
  assert.doesNotMatch(text(dom), /gpt-5\s*Test/)
  assert.ok(!(fs.existsSync(path.join(fixture.root, 'model-catalog.json')) && /gpt-5/.test(fs.readFileSync(path.join(fixture.root, 'model-catalog.json'), 'utf8'))))
})

test('without the flag the page says how to ask Anthropic for models, with it the suggestions can be added one by one', async () => {
  const off = await page('#/mcp')
  await until(() => /Yeni modelleri bul/.test(text(off)), 'loaded')
  assert.match(text(off), /--models-sync/)
  assert.equal(all<HTMLButtonElement>(off, 'button').some((b) => (b.textContent ?? '').includes("Anthropic'ten sorgula")), false)

  const withSync = await startConsole({ modelsSync: true })
  try {
    const dom = await page('#/mcp', withSync)
    await until(() => /Yeni modelleri bul/.test(text(dom)), 'loaded')
    click(dom, "Anthropic'ten sorgula")
    await confirmDialog(dom)
    await until(() => /claude-new-9/.test(text(dom)), 'suggested')
    assert.equal(fs.existsSync(path.join(withSync.root, 'model-catalog.json')), false, 'a suggestion is not added by itself')
    assert.deepEqual(withSync.syncRequests, ['api.anthropic.com/v1/models?limit=100'])
  } finally {
    withSync.close()
  }
})

test('the MCP page shows the outside services off, and turning one on needs a confirmation', async () => {
  const dom = await page('#/mcp')
  await until(() => /api\.perplexity\.ai/.test(text(dom)), 'connectors loaded')
  assert.match(text(dom), /kapalı/)
  assert.match(text(dom), /anahtar yok/)
  assert.match(text(dom), /PERPLEXITY_API_KEY/)
  assert.doesNotMatch(text(dom), /pplx-/)
  const stateFile = path.join(fixture.root, 'connector-settings.json')
  click(dom, 'Aç')
  await until(() => query(dom, '.modal') !== null, 'dialog')
  assert.equal(fs.existsSync(stateFile), false, 'nothing is switched on before the dialog is confirmed')
  await confirmDialog(dom)
  await until(() => fs.existsSync(stateFile) && /perplexity/.test(fs.readFileSync(stateFile, 'utf8')), 'switched on')
  await until(() => all<HTMLButtonElement>(dom, 'button').some((b) => b.textContent === 'Kapat'), 'shown as on')
  click(dom, 'Kapat')
  await confirmDialog(dom)
  await until(() => !/perplexity/.test(fs.readFileSync(stateFile, 'utf8')), 'switched off again')
})

test('the outside services cannot be switched by the user role', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'user' })
  await ready(dom)
  dom.window.location.hash = '#/mcp'
  await until(() => /api\.perplexity\.ai/.test(text(dom)), 'loaded')
  assert.equal(all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent === 'Aç')?.disabled, true)
  assert.equal(all<HTMLButtonElement>(dom, 'button').find((b) => b.textContent === 'Modeli ekle')?.disabled, true)
})

test('the MCP page has a place to add a service: it checks the definition, explains problems and saves nothing until confirmed', async () => {
  const f = await startConsole()
  try {
    const dom = await page('#/mcp', f)
    await until(() => /Yeni dış servis ekle/.test(text(dom)), 'form loaded')
    const area = query<HTMLTextAreaElement>(dom, 'textarea[name="connector-json"]') as HTMLTextAreaElement
    typeInto(dom, area, '{not json')
    click(dom, 'Doğrula')
    await until(() => /Geçerli bir JSON değil/.test(text(dom)), 'json problem')
    const definition = { name: 'second', description: 'A second search service.', host: 'api.second.example.com', method: 'POST', path: '/search', keyEnv: 'SECOND_API_KEY', input: { query: { maxLength: 500 } }, request: { body: { q: '{{query}}' } }, response: { text: 'answer' } }
    typeInto(dom, area, JSON.stringify({ ...definition, host: 'localhost' }))
    click(dom, 'Doğrula')
    await until(() => /host/.test(dom.window.document.querySelector('.banner.error')?.textContent ?? ''), 'host problem')
    typeInto(dom, area, JSON.stringify(definition))
    click(dom, 'Doğrula')
    await until(() => /Geçerli: second/.test(text(dom)), 'valid')
    click(dom, 'Servisi ekle')
    await until(() => query(dom, '.modal') !== null, 'dialog')
    assert.match(text(dom), /api\.second\.example\.com/)
    assert.equal(fs.existsSync(path.join(f.root, 'connectors/second.json')), false, 'nothing is saved before the dialog is confirmed')
    await confirmDialog(dom)
    await until(() => fs.existsSync(path.join(f.root, 'connectors/second.json')), 'saved')
    await until(() => /SECOND_API_KEY/.test(text(dom)), 'listed')
    const removeButtons = all<HTMLButtonElement>(dom, 'button').filter((b) => b.textContent === 'Sil')
    removeButtons[removeButtons.length - 1].click()
    await confirmDialog(dom)
    await until(() => !fs.existsSync(path.join(f.root, 'connectors/second.json')), 'removed')
  } finally {
    f.close()
  }
})
