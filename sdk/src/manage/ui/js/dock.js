'use strict'

// The bottom drawer: live output of a run, a small command language, and (opt-in) a real shell.
;(() => {
  const P = globalThis.Panel
  const { el, clear, $ } = P
  const dock = (P.dock = {})

  const run = { id: '', abort: null, timer: null, startedAt: 0, stick: true, done: false }
  const shell = { term: null, fit: null, ws: null, observer: null, pane: 'out' }
  const typed = { lines: [], at: 0 }

  const SHELL_COMMAND = 'npm run sdk:manage -- --allow-shell'
  const shellUsable = () => P.state.meta.shellEnabled === true && P.isAdmin()

  /** What to tell someone who tried a real command (ls, git, npm...) in the output pane. */
  function shellHint() {
    if (!P.state.meta.shellEnabled) return `Kabuk kapalı: gerçek komutlar için paneli "${SHELL_COMMAND}" ile yeniden başlatın.`
    if (!P.isAdmin()) return 'Kabuk yalnızca süper kullanıcıya açıktır: `superuser` hesabıyla giriş yapın.'
    return 'Gerçek komutlar için Kabuk sekmesine geçin.'
  }

  const GIT_LABEL = { clean: 'değişmemiş', modified: 'değişmiş (git)', untracked: 'yeni (git)', unknown: 'git durumu yok' }

  // ---- output ----

  function lineClass(line) {
    if (line.startsWith('[tool]')) return 't-tool'
    if (line.startsWith('[error]') || line.includes('failed')) return 't-error'
    return line.startsWith('[status]') ? 't-status' : ''
  }

  let log = null
  const getLog = () => {
    if (log) return log
    log = P.createLog({ list: $('term'), bar: $('dock-filter'), follows: () => run.stick })
    P.attachServerLog({ log, bar: $('dock-filter') })
    return log
  }

  dock.print = (line, className = lineClass(line)) => {
    for (const part of String(line).split('\n')) getLog().add(part, className)
  }
  dock.clearLog = () => getLog().clear()

  function setStatus(status) {
    const [label, kind] = P.ui.runStatus(status)
    const badge = $('dock-status')
    badge.textContent = label
    badge.className = `chip ${kind === 'neutral' ? '' : kind}`.trim()
    badge.hidden = false
    $('dock-cancel').disabled = P.TERMINAL_STATUSES.includes(status)
  }

  function updateElapsed() {
    $('dock-time').textContent = P.format.duration(Date.now() - run.startedAt)
  }

  // ---- visibility ----

  function show() {
    if (shell.pane === 'shell') showPane('out')
    $('dock').hidden = false
    $('dock').classList.remove('minimized')
    $('dock-toggle').textContent = 'Daralt'
    document.body.classList.add('dock-open')
    document.body.classList.remove('dock-min')
  }

  dock.openTerminal = () => {
    show()
    if (getLog().size() === 0) {
      $('dock-title').textContent = 'Terminal'
      for (const line of ['Terminal hazır. Komutlar için "help" yazın.', 'Burası bir kabuk değildir: yalnızca listelenen komutlar çalışır.', shellHint()]) dock.print(line, 't-status')
    }
    $('dock-input').focus()
  }

  dock.openShell = () => {
    $('dock').hidden = false
    $('dock').classList.remove('minimized')
    document.body.classList.add('dock-open')
    showPane('shell')
  }

  function close() {
    closeStream()
    $('dock').hidden = true
    document.body.classList.remove('dock-open', 'dock-min')
  }

  // ---- watching a run ----

  /** Opens the drawer on a run and follows it live. `keep` keeps what is already on the screen. */
  dock.watchRun = (info, keep = false) => {
    closeStream()
    Object.assign(run, { id: info.id, startedAt: Date.now(), stick: true, done: false })
    P.logEvent('run-start', `${info.agent} ${info.id}`)
    show()
    $('dock-title').textContent = `${info.agent} · ${info.id.slice(0, 8)}`
    if (!keep) dock.clearLog()
    dock.print(`[run] ${info.id}`, 't-status')
    setStatus(info.status)
    updateElapsed()
    run.timer = setInterval(updateElapsed, 1000)
    stream(info.id)
  }

  function closeStream() {
    if (run.abort) run.abort.abort()
    if (run.timer) clearInterval(run.timer)
    Object.assign(run, { abort: null, timer: null })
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

  async function stream(id) {
    const abort = new AbortController()
    run.abort = abort
    try {
      const res = await fetch(`/api/runs/${id}/events`, { signal: abort.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await readEvents(res, id)
    } catch (error) {
      if (abort.signal.aborted) return
      dock.print(`[bağlantı koptu] ${error.message}; durum sorgulanıyor…`, 't-error')
    }
    if (!abort.signal.aborted && run.id === id && !run.done) poll(id)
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
    if (!event || run.id !== id) return
    dock.print(event.line)
    if (event.status) {
      setStatus(event.status)
      if (P.TERMINAL_STATUSES.includes(event.status)) finish(id)
    }
  }

  async function poll(id) {
    while (run.id === id && !run.done) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      if (run.id !== id || run.done) return
      try {
        const info = await P.api('GET', `/api/runs/${id}`)
        setStatus(info.status)
        if (P.TERMINAL_STATUSES.includes(info.status)) return finish(id)
      } catch (error) {
        dock.print(`[error] ${error.message}`, 't-error')
        return
      }
    }
  }

  async function finish(id) {
    if (run.done || run.id !== id) return
    run.done = true
    if (run.timer) clearInterval(run.timer)
    try {
      const info = await P.api('GET', `/api/runs/${id}`)
      setStatus(info.status)
      dock.print('--- result ---', 't-result')
      dock.print(info.status === 'succeeded' ? info.result || '(boş)' : info.error || `Çalışma ${info.status}`, info.status === 'succeeded' ? '' : 't-error')
      window.dispatchEvent(new Event('panel:run-finished'))
    } catch (error) {
      dock.print(`[error] ${error.message}`, 't-error')
    }
  }

  // ---- command line ----

  const refreshItems = async () => (P.state.items = await P.api('GET', '/api/items'))

  const COMMANDS = {
    help: () => TerminalCommands.HELP.forEach((line) => dock.print(line, 't-status')),
    clear: () => dock.clearLog(),
    error: (cmd) => {
      dock.print(`[error] ${cmd.message}`, 't-error')
      if (cmd.unknown) dock.print(shellHint(), 't-status')
    },
    agents: () => {
      for (const a of P.state.meta.agents) dock.print(`  ${a.name} (${a.group || 'repo'}) - ${a.description}${a.note ? `\n      ! ${a.note}` : ''}`)
      for (const u of P.state.meta.unavailableAgents || []) dock.print(`  ${u.name} (kullanılamaz) - ${u.reason}`, 't-status')
    },
    cancel: async () => {
      if (!run.id || run.done) return dock.print('İptal edilecek çalışma yok.', 't-status')
      await P.api('DELETE', `/api/runs/${run.id}`)
      P.logEvent('run-cancel', run.id)
      dock.print('İptal istendi.', 't-status')
    },
    run: async (cmd) => {
      if (!P.state.meta.runsEnabled) return dock.print('[error] Çalıştırma kapalı: .env içinde AGENT_API_TOKEN yok.', 't-error')
      if (!P.state.meta.agents.some((a) => a.name === cmd.agent)) return dock.print(`[error] Bilinmeyen ajan: ${cmd.agent}. "agents" yazın.`, 't-error')
      dock.watchRun(await P.api('POST', '/api/runs', { agent: cmd.agent, task: cmd.task }), true)
    },
    list: async (cmd) => {
      await refreshItems()
      const items = P.state.items.filter((i) => !cmd.kind || i.kind === cmd.kind)
      for (const i of items) dock.print(`  ${i.kind} ${i.name} - ${i.description}`)
      dock.print(`${items.length} öğe`, 't-status')
    },
    show: async (cmd) => {
      const item = await P.api('GET', `/api/items/${cmd.kind}/${cmd.name}`)
      dock.print(`${item.kind}/${item.name}  [${GIT_LABEL[item.state] || item.state}]`, 't-result')
      for (const [key, value] of Object.entries(item.fields)) dock.print(`  ${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
      for (const e of item.lint.errors) dock.print(`  hata: ${e}`, 't-error')
      for (const w of item.lint.warnings) dock.print(`  uyarı: ${w}`, 't-status')
      const body = item.body.split('\n')
      dock.print('')
      for (const line of body.slice(0, 60)) dock.print(line)
      if (body.length > 60) dock.print(`… ${body.length - 60} satır daha`, 't-status')
    },
  }

  async function runCommand(line) {
    const cmd = TerminalCommands.parse(line)
    if (cmd.type === 'empty') return
    if (cmd.type !== 'clear') dock.print(`$ ${line}`, 't-cmd')
    // Only the command and its first word go to the server log: the rest of a `run` line is the task text.
    P.logEvent('command', cmd.type === 'error' ? `${line.trim().split(/\s+/)[0] || ''} (hatalı)` : line)
    try {
      await COMMANDS[cmd.type](cmd)
    } catch (error) {
      dock.print(`[error] ${error.message}`, 't-error')
      P.logEvent('error', `${cmd.type}: ${error.message}`)
    }
  }

  function tabComplete(input) {
    const options = TerminalCommands.complete(input.value, { agents: P.state.meta.agents.map((a) => a.name), items: P.state.items })
    if (options.length === 1) input.value = `${options[0]} `
    else if (options.length > 1) dock.print(options.map((o) => o.split(' ').pop()).join('  '), 't-status')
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
    if (shell.pane !== pane) P.logEvent('pane-open', pane)
    shell.pane = pane
    const isShell = pane === 'shell'
    $('term').hidden = isShell
    $('dock-filter').hidden = isShell
    $('dock-form').hidden = isShell
    $('shell').hidden = !isShell
    $('dock-jump').hidden = true
    $('dock-cancel').hidden = isShell
    $('dock-time').hidden = isShell
    $('dock-status').hidden = isShell || !$('dock-status').textContent
    $('dock-title').hidden = isShell
    $('dock-tab-out').classList.toggle('active', !isShell)
    $('dock-tab-shell').classList.toggle('active', isShell)
    $('dock-reconnect').hidden = !isShell || !shellUsable() || (shell.ws !== null && shell.ws.readyState <= 1)
    if (isShell) openShell()
    else $('dock-input').focus()
  }

  function createTerminal() {
    shell.term = new globalThis.Terminal({ cursorBlink: true, fontFamily: 'Menlo, Monaco, monospace', fontSize: 13, scrollback: 5000, theme: { background: '#1e2227', foreground: '#e6e9ef' } })
    shell.fit = new globalThis.FitAddon.FitAddon()
    shell.term.loadAddon(shell.fit)
    shell.term.open($('shell'))
    shell.term.onData((data) => shellSend({ t: 'i', d: data }))
    shell.observer = new ResizeObserver(fitShell)
    shell.observer.observe($('shell'))
  }

  function explainShellOff() {
    $('shell').replaceChildren(
      P.ui.banner('info', [
        el('strong', { textContent: 'Gerçek kabuk kapalı. ' }),
        'Adresi bilen herkes makinenizde komut çalıştırabileceği için kabuk yalnızca istendiğinde açılır (sudo ve su yoktur; root\'a erişilemez). Açmak için paneli durdurup şöyle yeniden başlatın ve terminalde yazılan adresin tamamını açın:',
      ]),
      P.ui.code(SHELL_COMMAND, { dark: true }),
    )
  }

  async function openShell() {
    if (!P.state.meta.shellEnabled) return explainShellOff()
    if (!P.isAdmin()) {
      $('shell').replaceChildren(P.ui.banner('error', 'Kabuk yalnızca süper kullanıcıya açıktır. `superuser` hesabıyla giriş yapın.'))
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
      $('shell').replaceChildren(P.ui.banner('error', `Kabuk açılamadı: ${error.message}`))
    }
  }

  async function connectShell() {
    $('dock-reconnect').hidden = true
    const res = await fetch('/api/terminal/ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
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

  // ---- wiring ----

  dock.init = () => {
    wireInput()
    $('dock-tab-shell').title = P.state.meta.shellEnabled ? '' : 'Kapalı: panel --allow-shell ile başlatılmadı'
    $('dock-tab-out').onclick = () => showPane('out')
    $('dock-tab-shell').onclick = () => showPane('shell')
    $('dock-reconnect').onclick = () => openShell()
    $('dock-close').onclick = close
    $('dock-cancel').onclick = () => run.id && P.api('DELETE', `/api/runs/${run.id}`).then(() => P.logEvent('run-cancel', run.id)).catch((e) => dock.print(`[error] ${e.message}`, 't-error'))
    $('dock-clear').onclick = () => (shell.pane === 'shell' && shell.term ? shell.term.clear() : dock.clearLog())
    $('dock-copy').onclick = () => navigator.clipboard?.writeText(shell.pane === 'shell' && shell.term ? shell.term.getSelection() : getLog().text()).catch(() => {})
    $('dock-toggle').onclick = () => {
      const minimized = $('dock').classList.toggle('minimized')
      document.body.classList.toggle('dock-min', minimized)
      $('dock-toggle').textContent = minimized ? 'Aç' : 'Daralt'
    }
    $('dock-jump').onclick = () => {
      run.stick = true
      $('term').scrollTop = $('term').scrollHeight
      $('dock-jump').hidden = true
    }
    $('term').onscroll = () => {
      const term = $('term')
      run.stick = term.scrollTop + term.clientHeight >= term.scrollHeight - 8
      $('dock-jump').hidden = run.stick
    }
    $('dock-status').hidden = true
  }
})()
