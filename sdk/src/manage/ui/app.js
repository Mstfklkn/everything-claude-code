'use strict'

// All dynamic text goes through textContent and text nodes; no markup is ever built from strings.
const KINDS = [['agent', 'Ajanlar'], ['skill', 'Skiller'], ['command', 'Komutlar']]
const TERMINAL = ['succeeded', 'failed', 'cancelled']
const PLUGIN_NOTE = 'Kaydedildi. Değişiklik diğer Claude Code oturumlarında eklenti güncellenene kadar görünmez.'

const state = { token: '', meta: null, items: [], tab: 'agent', search: '', poll: null }

function loadToken() {
  const fromUrl = new URLSearchParams(location.hash.slice(1)).get('token')
  try {
    if (fromUrl) sessionStorage.setItem('manage-token', fromUrl)
    state.token = fromUrl || sessionStorage.getItem('manage-token') || ''
  } catch {
    state.token = fromUrl || ''
  }
  if (fromUrl) history.replaceState(null, '', location.pathname)
}

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props
  const node = Object.assign(document.createElement(tag), rest)
  if (dataset) Object.assign(node.dataset, dataset)
  for (const child of children.flat()) node.append(child)
  return node
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${state.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`)
  return payload.data
}

const app = () => document.getElementById('app')
const clear = (node) => node.replaceChildren()
const note = (kind, text) => el('div', { className: `note ${kind}` }, text)

function stopPolling() {
  if (state.poll) clearInterval(state.poll)
  state.poll = null
}

function renderTabs() {
  const tabs = document.getElementById('tabs')
  clear(tabs)
  const all = [...KINDS, ['run', 'Çalıştır']]
  for (const [key, label] of all) {
    tabs.append(el('button', { className: state.tab === key ? 'active' : '', textContent: label, onclick: () => selectTab(key) }))
  }
}

async function selectTab(key) {
  stopPolling()
  state.tab = key
  state.search = ''
  renderTabs()
  if (key === 'run') return renderRun()
  await refreshItems()
  renderBrowser(null)
}

async function refreshItems() {
  state.items = await api('GET', '/api/items')
}

function renderBrowser(detail, message) {
  const root = app()
  root.className = ''
  clear(root)
  root.append(listCard(), detail ? editorCard(detail, message) : emptyCard(message))
}

function emptyCard(message) {
  return el('section', { className: 'card' }, el('p', { className: 'muted', textContent: 'Soldan bir öğe seçin ya da yeni bir tane oluşturun.' }), message ? note('good', message) : '')
}

function listCard() {
  const search = el('input', { type: 'text', placeholder: 'Ara…', value: state.search, oninput: (e) => { state.search = e.target.value; renderList(list) } })
  const list = el('div', { className: 'list' })
  renderList(list)
  return el('aside', { className: 'card' }, el('button', { className: 'primary', textContent: '+ Yeni', onclick: () => renderNew() }), el('div', { className: 'spacer' }), search, list)
}

function renderList(list) {
  const shown = state.items.filter((i) => i.kind === state.tab && `${i.name} ${i.description}`.toLowerCase().includes(state.search.toLowerCase()))
  clear(list)
  for (const item of shown) {
    list.append(el('button', { onclick: () => openItem(item.kind, item.name) }, item.name, el('span', { className: 'desc', textContent: item.description })))
  }
  if (shown.length === 0) list.append(el('p', { className: 'muted', textContent: 'Sonuç yok.' }))
}

async function openItem(kind, name, message) {
  try {
    renderBrowser(await api('GET', `/api/items/${kind}/${name}`), message)
  } catch (error) {
    renderBrowser(null, error.message)
  }
}

function riskyBase(tool) {
  return tool.split('(')[0]
}

function fieldControl(def, value, ctx) {
  if (def.type === 'bool') return el('input', { type: 'checkbox', checked: value === true, name: def.key })
  if (def.type === 'choice') {
    const select = el('select', { name: def.key }, el('option', { value: '', textContent: '(belirtilmemiş)' }), def.choices.map((c) => el('option', { value: c, textContent: c })))
    if (value && !def.choices.includes(value)) select.append(el('option', { value, textContent: value }))
    select.value = value || ''
    return select
  }
  if (def.type === 'list') return toolChecks(def, value, ctx)
  return el('input', { type: 'text', name: def.key, value: value || '' })
}

function toolChecks(def, value, ctx) {
  const names = [...new Set([...ctx.meta.tools, ...value])]
  const box = el('div', { className: 'checks', dataset: { list: def.key } })
  for (const tool of names) {
    const risky = ctx.meta.riskyTools.includes(riskyBase(tool))
    box.append(el('label', { className: risky ? 'risky' : '' }, el('input', { type: 'checkbox', value: tool, checked: value.includes(tool), onchange: ctx.onChange }), risky ? `⚠ ${tool}` : tool))
  }
  return box
}

function collect(form, schema) {
  const fields = {}
  for (const def of schema) {
    if (def.type === 'list') fields[def.key] = [...form.querySelectorAll(`[data-list="${def.key}"] input:checked`)].map((i) => i.value)
    else if (def.type === 'bool') fields[def.key] = form.elements[def.key].checked
    else fields[def.key] = form.elements[def.key].value
  }
  return fields
}

function grantedRisks(detail, fields) {
  const key = detail.kind === 'agent' ? 'tools' : 'allowed-tools'
  const now = fields[key] || []
  const had = detail.fields[key] || []
  const risky = now.filter((t) => state.meta.riskyTools.includes(riskyBase(t)) && !had.includes(t))
  const inheritsAll = detail.kind === 'agent' && now.length === 0 && had.length > 0
  return inheritsAll ? [...risky, 'tüm araçlar (hiçbiri seçili değil)'] : risky
}

function lintNotes(lint) {
  const parts = []
  if (lint.errors.length) parts.push(el('div', { className: 'note bad' }, 'Hatalar:', el('ul', {}, lint.errors.map((e) => el('li', { textContent: e })))))
  if (lint.warnings.length) parts.push(el('div', { className: 'note warn' }, 'Uyarılar:', el('ul', {}, lint.warnings.map((w) => el('li', { textContent: w })))))
  return parts
}

function editorCard(detail, message) {
  const schema = state.meta.schema[detail.kind]
  const status = el('div')
  const confirm = el('input', { type: 'checkbox' })
  const confirmText = el('span')
  const confirmRow = el('label', { hidden: true }, confirm, confirmText)
  const form = el('form', { onsubmit: (e) => e.preventDefault() })
  const onChange = () => {
    const granted = grantedRisks(detail, collect(form, schema))
    confirmRow.hidden = granted.length === 0
    confirmText.textContent = ` Bu değişiklik şunları veriyor: ${granted.join(', ')}. Onaylıyorum.`
    if (granted.length === 0) confirm.checked = false
  }
  for (const def of schema) {
    form.append(el('label', { textContent: def.label }), fieldControl(def, detail.fields[def.key], { meta: state.meta, onChange }))
  }
  const body = el('textarea', { name: 'body', value: detail.body, spellcheck: false })
  form.append(el('label', { textContent: 'İçerik (talimat metni)' }), body, confirmRow)

  const diffBox = el('div')
  const save = el('button', { className: 'primary', textContent: 'Kaydet', onclick: () => saveItem(detail, form, schema, body, confirm, status) })
  const diff = el('button', { textContent: 'Git farkını göster', onclick: () => showDiff(detail, diffBox) })
  const reload = el('button', { textContent: 'Yeniden yükle', onclick: () => openItem(detail.kind, detail.name) })
  const badge = el('span', { className: `badge ${detail.state}`, textContent: stateLabel(detail.state) })

  return el('section', { className: 'card' }, el('h2', {}, detail.name, ' ', badge), ...lintNotes(detail.lint), message ? note('good', message) : '', form, el('div', { className: 'row' }, save, diff, reload), status, diffBox)
}

const stateLabel = (s) => ({ clean: 'değişmemiş', modified: 'değişmiş (git)', untracked: 'yeni (git)', unknown: 'git durumu yok' })[s] || s

async function saveItem(detail, form, schema, body, confirm, status) {
  clear(status)
  try {
    await api('PUT', `/api/items/${detail.kind}/${detail.name}`, { etag: detail.etag, fields: collect(form, schema), body: body.value, confirmRisky: confirm.checked })
    await refreshItems()
    await openItem(detail.kind, detail.name, PLUGIN_NOTE)
  } catch (error) {
    status.append(note('bad', error.message))
  }
}

async function showDiff(detail, box) {
  clear(box)
  try {
    const { diff } = await api('GET', `/api/items/${detail.kind}/${detail.name}/diff`)
    box.append(diff ? el('pre', { textContent: diff }) : note('good', 'Git farkı yok (ya da git bilgisi alınamadı).'))
  } catch (error) {
    box.append(note('bad', error.message))
  }
}

function newFields(kind) {
  const common = [['name', 'Ad (kebab-case, örn. sql-reviewer)', 'text'], ['description', 'Açıklama (ne zaman kullanılır?)', 'text']]
  const extra = kind === 'agent' ? [['role', 'Rol (örn. a senior API reviewer)', 'text']] : [['purpose', 'Amaç', 'text']]
  return [...common, ...extra, ['steps', kind === 'agent' ? 'Süreç adımları (her satıra bir adım)' : 'Adımlar (her satıra bir adım)', 'area']]
}

function renderNew() {
  const kind = state.tab
  const root = app()
  clear(root)
  const form = el('form', { onsubmit: (e) => e.preventDefault() })
  for (const [key, label, type] of newFields(kind)) {
    form.append(el('label', { textContent: label }), type === 'area' ? el('textarea', { name: key, className: 'short' }) : el('input', { type: 'text', name: key }))
  }
  const status = el('div')
  const create = el('button', { className: 'primary', textContent: 'Oluştur', onclick: () => createItem(kind, form, status) })
  root.append(listCard(), el('section', { className: 'card' }, el('h2', { textContent: 'Yeni öğe' }), note('warn', kind === 'agent' ? 'Yeni ajanlar salt okunur araçlarla (Read, Grep, Glob) oluşur. Araçları sonra düzenleyebilirsiniz.' : 'Yeni öğe hiçbir aracı önceden onaylamaz. Sonra düzenleyebilirsiniz.'), form, el('div', { className: 'row' }, create), status))
}

async function createItem(kind, form, status) {
  clear(status)
  const spec = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]))
  const steps = (spec.steps || '').split('\n').map((s) => s.trim()).filter(Boolean)
  const { steps: _text, ...rest } = spec
  const payload = kind === 'agent' ? { ...rest, process: steps } : { ...rest, steps }
  try {
    const item = await api('POST', `/api/items/${kind}`, payload)
    await refreshItems()
    await openItem(kind, item.name, 'Oluşturuldu. ' + PLUGIN_NOTE.replace('Kaydedildi. ', ''))
  } catch (error) {
    status.append(note('bad', error.message))
  }
}

function renderRun() {
  const root = app()
  root.className = 'single'
  clear(root)
  const meta = state.meta
  const agent = el('select', {}, meta.agents.map((a) => el('option', { value: a.name, textContent: `${a.name}: ${a.description}` })))
  const task = el('textarea', { className: 'short', placeholder: 'Görev (ajan yalnızca bu deponun dosyalarını görür; gereken her şeyi buraya yazın)' })
  const out = el('div')
  const run = el('button', { className: 'primary', textContent: 'Çalıştır', disabled: !meta.runsEnabled, onclick: () => startRun(agent.value, task.value, out, run) })
  root.append(el('section', { className: 'card' }, el('h2', { textContent: 'Ajan çalıştır' }), meta.runsEnabled ? note('warn', 'Her çalıştırma model kullanımı harcar. Yerel ajan API\'sinin (npm run sdk:serve) açık olması gerekir.') : note('bad', 'Çalıştırma kapalı: .env içinde AGENT_API_TOKEN yok.'), el('label', { textContent: 'Ajan' }), agent, el('label', { textContent: 'Görev' }), task, el('div', { className: 'row' }, run), out))
}

async function startRun(agent, task, out, button) {
  clear(out)
  button.disabled = true
  try {
    const run = await api('POST', '/api/runs', { agent, task })
    watchRun(run.id, out, button)
  } catch (error) {
    out.append(note('bad', error.message))
    button.disabled = false
  }
}

function watchRun(id, out, button) {
  const cancel = el('button', { textContent: 'İptal et', onclick: () => api('DELETE', `/api/runs/${id}`).catch((e) => out.append(note('bad', e.message))) })
  const statusLine = el('p', { className: 'muted' })
  const result = el('div')
  clear(out)
  out.append(statusLine, el('div', { className: 'row' }, cancel), result)
  const tick = async () => {
    try {
      const run = await api('GET', `/api/runs/${id}`)
      statusLine.textContent = `Durum: ${run.status}`
      if (!TERMINAL.includes(run.status)) return
      stopPolling()
      cancel.disabled = true
      button.disabled = false
      clear(result)
      result.append(run.status === 'succeeded' ? el('pre', { textContent: run.result || '' }) : note('bad', run.error || `Çalışma ${run.status}`))
    } catch (error) {
      stopPolling()
      button.disabled = false
      result.append(note('bad', error.message))
    }
  }
  stopPolling()
  state.poll = setInterval(tick, 1500)
  tick()
}

function showAuthHelp() {
  clear(app())
  app().append(note('bad', 'Oturum anahtarı yok. Sunucuyu başlatan terminalde yazılan adresi (…/#token=…) açın.'))
}

async function start() {
  loadToken()
  if (!state.token) return showAuthHelp()
  try {
    state.meta = await api('GET', '/api/meta')
  } catch (error) {
    clear(app())
    return app().append(note('bad', `${error.message}. Terminalde yazılan adresi yeniden açın.`))
  }
  renderTabs()
  await selectTab('agent')
}

start()
