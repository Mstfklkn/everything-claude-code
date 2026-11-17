'use strict'

// "Yerel | Sunucu" switch of the Günlük tab: the server log files (api, panel, team, mcp, cli) next to what
// happened in this tab. Needs the administrator key; refreshes every few seconds while it is shown.
;(() => {
  const P = globalThis.Panel
  const { el } = P
  const POLL_MS = 5000
  const LIMIT = 300

  /** Wires the switch into the filter bar of `log`. `bar` is the filter bar element. */
  P.attachServerLog = ({ log, bar }) => {
    let timer = null
    const note = el('span', { className: 'muted log-note', hidden: true })
    const local = el('button', { type: 'button', className: 'log-mode active', textContent: 'Yerel', attrs: { 'aria-pressed': 'true' } })
    const server = el('button', { type: 'button', className: 'log-mode', textContent: 'Sunucu', attrs: { 'aria-pressed': 'false' }, title: P.isAdmin() ? 'Sunucu günlük dosyalarını göster' : 'Süper kullanıcı gerekir' })
    // The sources come from the server's answer, so the list is not copied here.
    const sourceSelect = P.ui.select([{ value: '', label: 'Tüm kaynaklar' }], { className: 'select log-source', hidden: true, attrs: { 'aria-label': 'Günlük kaynağı' } })
    bar.prepend(el('div', { className: 'log-modes', attrs: { role: 'group', 'aria-label': 'Günlük türü' } }, local, server), sourceSelect, note)

    let latest = 0
    async function load() {
      const mine = ++latest
      try {
        const query = new URLSearchParams({ limit: String(LIMIT) })
        if (sourceSelect.value) query.set('source', sourceSelect.value)
        const { enabled, sources, records } = await P.api('GET', `/api/logs?${query}`, undefined, { admin: true })
        if (sourceSelect.options.length === 1) for (const name of sources) sourceSelect.append(el('option', { value: name, textContent: name }))
        note.hidden = enabled
        note.textContent = enabled ? '' : 'Sunucu günlük dosyası kapalı (LOG_TO_FILE=0).'
        // A slow answer must not replace a newer one, nor show after the person went back to the local lines.
        if (mine === latest && server.classList.contains('active')) log.showRemote([...records].reverse())
      } catch (error) {
        if (mine !== latest) return
        note.hidden = false
        note.textContent = error.message
      }
    }

    function setMode(mode) {
      const remote = mode === 'server'
      local.classList.toggle('active', !remote)
      server.classList.toggle('active', remote)
      local.setAttribute('aria-pressed', String(!remote))
      server.setAttribute('aria-pressed', String(remote))
      sourceSelect.hidden = !remote
      clearInterval(timer)
      timer = null
      latest += 1
      if (remote) {
        load()
        timer = setInterval(load, POLL_MS)
      } else {
        note.hidden = true
        log.showRemote(null)
      }
    }

    local.onclick = () => setMode('local')
    server.onclick = () => (P.isAdmin() ? setMode('server') : P.toast('Sunucu günlüğü süper kullanıcı gerektirir. `superuser` hesabıyla giriş yapın.', { kind: 'error' }))
    sourceSelect.onchange = load
    return { stop: () => clearInterval(timer) }
  }
})()
