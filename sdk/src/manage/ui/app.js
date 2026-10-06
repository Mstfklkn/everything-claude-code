'use strict'

// All dynamic text goes through textContent and text nodes; no markup is ever built from strings.
const KINDS = [['agent', 'Ajanlar'], ['skill', 'Skiller'], ['command', 'Komutlar']]
const TERMINAL = ['succeeded', 'failed', 'cancelled']
const PLUGIN_NOTE = 'Kaydedildi. Değişiklik diğer Claude Code oturumlarında eklenti güncellenene kadar görünmez.'

const state = { token: '', shellKey: '', meta: null, items: [], tab: 'agent', search: '' }
const MAX_TERM_LINES = 2000

function remember(name, fromUrl) {
  try {
    if (fromUrl) sessionStorage.setItem(name, fromUrl)
    return fromUrl || sessionStorage.getItem(name) || ''
  } catch {
    return fromUrl || ''
  }
}

function loadToken() {
  const params = new URLSearchParams(location.hash.slice(1))
  state.token = remember('manage-token', params.get('token'))
  state.shellKey = remember('manage-shell-key', params.get('shell'))
  if (params.get('token') || params.get('shell')) history.replaceState(null, '', location.pathname)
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

function renderTabs() {
  const tabs = document.getElementById('tabs')
  clear(tabs)
  const all = [...KINDS, ['run', 'Çalıştır']]
  for (const [key, label] of all) {
    tabs.append(el('button', { className: state.tab === key ? 'active' : '', textContent: label, onclick: () => selectTab(key) }))
  }
  tabs.append(el('button', { textContent: 'Terminal', onclick: () => openTerminal() }))
}

async function selectTab(key) {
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
  const agent = agentSelect(meta)
  const agentNote = el('p', { className: 'group-note' })
  const showNote = () => { agentNote.textContent = (meta.agents.find((a) => a.name === agent.value) || {}).note || '' }
  agent.onchange = showNote
  showNote()
  const task = el('textarea', { className: 'short', placeholder: 'Görev (ajan yalnızca bu deponun dosyalarını görür; gereken her şeyi buraya yazın)' })
  const out = el('div')
  const run = el('button', { className: 'primary', textContent: 'Çalıştır', disabled: !meta.runsEnabled, onclick: () => startRun(agent.value, task.value, out) })
  root.append(el('section', { className: 'card' }, el('h2', { textContent: 'Ajan çalıştır' }), meta.runsEnabled ? note('warn', 'Her çalıştırma model kullanımı harcar. Yerel ajan API\'sinin (npm run sdk:serve) açık olması gerekir. Ayrıntılar aşağıdaki terminalde akar.') : note('bad', 'Çalıştırma kapalı: .env içinde AGENT_API_TOKEN yok.'), el('label', { textContent: 'Ajan' }), agent, agentNote, unavailableNote(meta), el('label', { textContent: 'Görev' }), task, el('div', { className: 'row' }, run), out))
}

function agentSelect(meta) {
  const groups = [['repo', 'Depo ajanları (agents/)'], ['builtin', 'Claude yerleşik ajanları']]
  return el('select', {}, groups.map(([group, label]) => el('optgroup', { label }, meta.agents.filter((a) => (a.group || 'repo') === group).map((a) => el('option', { value: a.name, textContent: `${a.name}: ${a.description}` })))))
}

function unavailableNote(meta) {
  const list = meta.unavailableAgents || []
  if (list.length === 0) return ''
  return el('p', { className: 'group-note', textContent: `Burada çalışmayan yerleşik ajanlar: ${list.map((u) => `${u.name} (${u.reason})`).join(' ')}` })
}

async function startRun(agent, task, out) {
  clear(out)
  try {
    const run = await api('POST', '/api/runs', { agent, task })
    openDock(run)
  } catch (error) {
    out.append(note('bad', error.message))
  }
}

// ---- terminal dock: live, read-only output of one run ----

const dock = { id: '', abort: null, timer: null, startedAt: 0, stick: true, done: false }
const $ = (id) => document.getElementById(id)

function setStatus(status) {
  const badge = $('dock-status')
  badge.textContent = status
  badge.className = `badge ${status}`
  $('dock-cancel').disabled = TERMINAL.includes(status)
}

function termClass(line) {
  if (line.startsWith('[tool]')) return 't-tool'
  if (line.startsWith('[error]') || line.includes('failed')) return 't-error'
  return line.startsWith('[status]') ? 't-status' : ''
}

function appendLine(line, className = termClass(line)) {
  const term = $('term')
  term.append(el('span', { className, textContent: `${line}\n` }))
  while (term.childElementCount > MAX_TERM_LINES) term.firstElementChild.remove()
  if (dock.stick) term.scrollTop = term.scrollHeight
}

function updateElapsed() {
  $('dock-time').textContent = `${Math.floor((Date.now() - dock.startedAt) / 1000)} sn`
}

function showDock() {
  if (shell.pane === 'shell') showPane('out')
  $('dock').hidden = false
  $('dock').classList.remove('collapsed')
  $('dock-toggle').textContent = 'Daralt'
  document.body.classList.add('has-dock')
  document.body.classList.remove('dock-collapsed')
}

function openTerminal() {
  showDock()
  if ($('term').childElementCount === 0) {
    $('dock-title').textContent = 'Terminal'
    for (const line of ['Terminal hazır. Komutlar için "help" yazın.', 'Burası bir kabuk değildir: yalnızca listelenen komutlar çalışır.']) appendLine(line, 't-status')
  }
  $('dock-input').focus()
}

function openDock(run, keep = false) {
  closeStream()
  Object.assign(dock, { id: run.id, startedAt: Date.now(), stick: true, done: false })
  showDock()
  $('dock-title').textContent = `${run.agent} · ${run.id.slice(0, 8)}`
  if (!keep) clear($('term'))
  appendLine(`[run] ${run.id}`, 't-status')
  setStatus(run.status)
  updateElapsed()
  dock.timer = setInterval(updateElapsed, 1000)
  streamRun(run.id)
}

function closeStream() {
  if (dock.abort) dock.abort.abort()
  if (dock.timer) clearInterval(dock.timer)
  Object.assign(dock, { abort: null, timer: null })
}

function parseBlock(block) {
  const data = block.split('\n').find((l) => l.startsWith('data: '))
  if (!data) return null
  try {
    return JSON.parse(data.slice(6))
  } catch {
    return null
  }
}

async function streamRun(id) {
  const abort = new AbortController()
  dock.abort = abort
  try {
    const res = await fetch(`/api/runs/${id}/events`, { headers: { authorization: `Bearer ${state.token}` }, signal: abort.signal })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    await readEvents(res, id)
  } catch (error) {
    if (abort.signal.aborted) return
    appendLine(`[bağlantı koptu] ${error.message}; durum sorgulanıyor…`, 't-error')
  }
  if (!abort.signal.aborted && dock.id === id && !dock.done) pollRun(id)
}

async function readEvents(res, id) {
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop()
    for (const block of blocks) handleEvent(parseBlock(block), id)
  }
}

function handleEvent(event, id) {
  if (!event || dock.id !== id) return
  appendLine(event.line)
  if (event.status) {
    setStatus(event.status)
    if (TERMINAL.includes(event.status)) finishRun(id)
  }
}

async function pollRun(id) {
  while (dock.id === id && !dock.done) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    if (dock.id !== id || dock.done) return
    try {
      const run = await api('GET', `/api/runs/${id}`)
      setStatus(run.status)
      if (TERMINAL.includes(run.status)) return finishRun(id)
    } catch (error) {
      appendLine(`[error] ${error.message}`, 't-error')
      return
    }
  }
}

async function finishRun(id) {
  if (dock.done || dock.id !== id) return
  dock.done = true
  if (dock.timer) clearInterval(dock.timer)
  try {
    const run = await api('GET', `/api/runs/${id}`)
    setStatus(run.status)
    appendLine('--- result ---', 't-result')
    appendLine(run.status === 'succeeded' ? run.result || '(boş)' : run.error || `Çalışma ${run.status}`, run.status === 'succeeded' ? '' : 't-error')
  } catch (error) {
    appendLine(`[error] ${error.message}`, 't-error')
  }
}

// ---- terminal input: a small command language, never a shell ----

const typed = { lines: [], at: 0 }

const COMMANDS = {
  help: () => TerminalCommands.HELP.forEach((line) => appendLine(line, 't-status')),
  clear: () => clear($('term')),
  error: (cmd) => appendLine(`[error] ${cmd.message}`, 't-error'),
  agents: () => {
    for (const a of state.meta.agents) appendLine(`  ${a.name} (${a.group || 'repo'}) - ${a.description}${a.note ? `\n      ! ${a.note}` : ''}`)
    for (const u of state.meta.unavailableAgents || []) appendLine(`  ${u.name} (kullanılamaz) - ${u.reason}`, 't-status')
  },
  cancel: async () => {
    if (!dock.id || dock.done) return appendLine('İptal edilecek çalışma yok.', 't-status')
    await api('DELETE', `/api/runs/${dock.id}`)
    appendLine('İptal istendi.', 't-status')
  },
  run: async (cmd) => {
    if (!state.meta.runsEnabled) return appendLine('[error] Çalıştırma kapalı: .env içinde AGENT_API_TOKEN yok.', 't-error')
    if (!state.meta.agents.some((a) => a.name === cmd.agent)) return appendLine(`[error] Bilinmeyen ajan: ${cmd.agent}. "agents" yazın.`, 't-error')
    openDock(await api('POST', '/api/runs', { agent: cmd.agent, task: cmd.task }), true)
  },
  list: async (cmd) => {
    await refreshItems()
    const items = state.items.filter((i) => !cmd.kind || i.kind === cmd.kind)
    for (const i of items) appendLine(`  ${i.kind} ${i.name} - ${i.description}`)
    appendLine(`${items.length} öğe`, 't-status')
  },
  show: async (cmd) => {
    const item = await api('GET', `/api/items/${cmd.kind}/${cmd.name}`)
    appendLine(`${item.kind}/${item.name}  [${stateLabel(item.state)}]`, 't-result')
    for (const [key, value] of Object.entries(item.fields)) appendLine(`  ${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
    for (const e of item.lint.errors) appendLine(`  hata: ${e}`, 't-error')
    for (const w of item.lint.warnings) appendLine(`  uyarı: ${w}`, 't-status')
    const body = item.body.split('\n')
    appendLine('')
    for (const line of body.slice(0, 60)) appendLine(line)
    if (body.length > 60) appendLine(`… ${body.length - 60} satır daha`, 't-status')
  },
}

async function runCommand(line) {
  const cmd = TerminalCommands.parse(line)
  if (cmd.type === 'empty') return
  if (cmd.type !== 'clear') appendLine(`$ ${line}`, 't-cmd')
  try {
    await COMMANDS[cmd.type](cmd)
  } catch (error) {
    appendLine(`[error] ${error.message}`, 't-error')
  }
}

function tabComplete(input) {
  const options = TerminalCommands.complete(input.value, { agents: state.meta.agents.map((a) => a.name), items: state.items })
  if (options.length === 1) input.value = `${options[0]} `
  else if (options.length > 1) appendLine(options.map((o) => o.split(' ').pop()).join('  '), 't-status')
}

function wireInput() {
  const input = $('dock-input')
  $('dock-form').onsubmit = (event) => {
    event.preventDefault()
    const line = input.value
    input.value = ''
    if (line.trim()) typed.lines.push(line)
    typed.at = typed.lines.length
    runCommand(line)
  }
  input.onkeydown = (event) => {
    if (event.key === 'Tab') {
      event.preventDefault()
      tabComplete(input)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      typed.at = Math.min(Math.max(typed.at + (event.key === 'ArrowUp' ? -1 : 1), 0), typed.lines.length)
      input.value = typed.lines[typed.at] || ''
    }
  }
}

// ---- real shell: xterm.js on a WebSocket to a sandboxed zsh (only when the server started with --allow-shell) ----

const shell = { term: null, fit: null, ws: null, observer: null, pane: 'out' }

function loadScript(src) {
  return new Promise((resolve, reject) => {
    document.head.append(el('script', { src, onload: resolve, onerror: () => reject(new Error(`${src} yüklenemedi`)) }))
  })
}

async function loadXterm() {
  if (globalThis.Terminal && globalThis.FitAddon) return
  document.head.append(el('link', { rel: 'stylesheet', href: '/vendor/xterm.css' }))
  await loadScript('/vendor/xterm.js')
  await loadScript('/vendor/addon-fit.js')
}

function shellSend(message) {
  if (shell.ws && shell.ws.readyState === 1) shell.ws.send(JSON.stringify(message))
}

function fitShell() {
  if (!shell.fit || $('shell').hidden) return
  shell.fit.fit()
  shellSend({ t: 'r', c: shell.term.cols, r: shell.term.rows })
}

function showPane(pane) {
  shell.pane = pane
  const isShell = pane === 'shell'
  $('term').hidden = isShell
  $('dock-form').hidden = isShell
  $('shell').hidden = !isShell
  $('dock-jump').hidden = true
  $('dock-cancel').hidden = isShell
  $('dock-time').hidden = isShell
  $('dock-tab-out').classList.toggle('active', !isShell)
  $('dock-tab-shell').classList.toggle('active', isShell)
  $('dock-reconnect').hidden = !isShell || (shell.ws !== null && shell.ws.readyState <= 1)
  if (isShell) openShell()
}

function createTerminal() {
  shell.term = new globalThis.Terminal({ cursorBlink: true, fontFamily: 'Menlo, Monaco, monospace', fontSize: 13, scrollback: 5000, theme: { background: '#0f141b', foreground: '#e6e9ef' } })
  shell.fit = new globalThis.FitAddon.FitAddon()
  shell.term.loadAddon(shell.fit)
  shell.term.open($('shell'))
  shell.term.onData((data) => shellSend({ t: 'i', d: data }))
  shell.observer = new ResizeObserver(fitShell)
  shell.observer.observe($('shell'))
}

async function openShell() {
  if (!state.shellKey) {
    $('shell').replaceChildren(note('bad', 'Kabuk anahtarı yok. Sunucuyu --allow-shell ile başlatın ve terminalde yazılan adresin tamamını (…&shell=…) açın.'))
    return
  }
  try {
    await loadXterm()
    if (!shell.term) {
      clear($('shell'))
      createTerminal()
    }
    fitShell()
    if (!shell.ws || shell.ws.readyState > 1) await connectShell()
    shell.term.focus()
  } catch (error) {
    $('shell').replaceChildren(note('bad', `Kabuk açılamadı: ${error.message}`))
  }
}

async function connectShell() {
  $('dock-reconnect').hidden = true
  const res = await fetch('/api/terminal/ticket', {
    method: 'POST',
    headers: { authorization: `Bearer ${state.token}`, 'x-shell-key': state.shellKey, 'content-type': 'application/json' },
    body: '{}',
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`)
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const ws = new WebSocket(`${scheme}://${location.host}/api/terminal/ws?ticket=${payload.data.ticket}`)
  shell.ws = ws
  ws.onopen = () => fitShell()
  ws.onmessage = (event) => onShellMessage(JSON.parse(event.data))
  ws.onclose = () => {
    if (shell.ws === ws) $('dock-reconnect').hidden = shell.pane !== 'shell'
  }
}

function onShellMessage(message) {
  if (message.t === 'o') shell.term.write(message.d)
  else if (message.t === 'x') shell.term.write(`\r\n\x1b[2m[kabuk kapandı, çıkış kodu ${message.code}]\x1b[0m\r\n`)
}

function wireDock() {
  wireInput()
  $('dock-tab-out').onclick = () => showPane('out')
  $('dock-tab-shell').onclick = () => showPane('shell')
  $('dock-reconnect').onclick = () => openShell()
  $('dock-cancel').onclick = () => dock.id && api('DELETE', `/api/runs/${dock.id}`).catch((e) => appendLine(`[error] ${e.message}`, 't-error'))
  $('dock-clear').onclick = () => (shell.pane === 'shell' && shell.term ? shell.term.clear() : clear($('term')))
  $('dock-copy').onclick = () => navigator.clipboard?.writeText(shell.pane === 'shell' && shell.term ? shell.term.getSelection() : $('term').textContent).catch(() => {})
  $('dock-toggle').onclick = () => {
    const collapsed = $('dock').classList.toggle('collapsed')
    document.body.classList.toggle('dock-collapsed', collapsed)
    $('dock-toggle').textContent = collapsed ? 'Aç' : 'Daralt'
  }
  $('dock-jump').onclick = () => {
    dock.stick = true
    $('term').scrollTop = $('term').scrollHeight
    $('dock-jump').hidden = true
  }
  $('term').onscroll = () => {
    const term = $('term')
    dock.stick = term.scrollTop + term.clientHeight >= term.scrollHeight - 8
    $('dock-jump').hidden = dock.stick
  }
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
  wireDock()
  $('dock-tabs').hidden = !state.meta.shellEnabled
  renderTabs()
  await selectTab('agent')
}

start()
