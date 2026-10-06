'use strict'

// Settings: the .env file, edited behind the administrator key, a single-use ticket and a typed confirmation.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const CONFIRM_WORD = 'ONAYLA'

  const SERVICE_LABEL = { api: "ajan API'si", panel: 'bu panel', mcp: 'MCP köprüsü (Claude Code oturumları)' }

  function locked(text) {
    return { node: el('div', { className: 'content-inner' }, ui.pageHeader({ title: 'Ayarlar' }), ui.card({}, el('div', { className: 'locked' }, ui.empty({ icon: 'lock', title: 'Ayarlar kilitli', text, action: ui.button({ label: 'Genel bakışa dön', onClick: () => P.go('#/genel') }) })))) }
  }

  function describe(def, change) {
    if (change.remove) return `${def.key}: kaldırılacak`
    if (change.generate) return `${def.key}: yeni rastgele anahtar üretilecek`
    return def.secret ? `${def.key}: yeni değer (gizli)` : `${def.key}: ${change.set}`
  }

  function row(def, pending, onChange) {
    const change = pending[def.key]
    const state = def.secret ? (def.isSet ? ui.chip('Ayarlı', 'success') : ui.chip('Ayarlı değil', 'neutral')) : def.isSet ? ui.chip('Ayarlı', 'success') : ui.chip('Ayarlı değil', 'neutral')
    const edit = el('div', { className: 'row-edit' })
    const actions = el('div', { className: 'btn-row' })

    if (!def.secret) {
      const input = ui.input({ value: change?.set ?? def.value ?? '', placeholder: def.placeholder || '', spellcheck: false, attrs: { 'aria-label': def.label, 'data-key': def.key } })
      input.oninput = () => {
        const value = input.value.trim()
        if (value === (def.value || '')) onChange(def.key, null)
        else onChange(def.key, value === '' ? { remove: true } : { set: value })
      }
      edit.append(input)
    } else {
      if (change?.set !== undefined) {
        const input = ui.input({ type: 'password', value: change.set, placeholder: 'Yeni değer', autocomplete: 'off', attrs: { 'aria-label': `${def.label} (yeni değer)`, 'data-key': def.key } })
        input.oninput = () => onChange(def.key, input.value === '' ? null : { set: input.value })
        edit.append(input, el('div', { className: 'hint', textContent: 'Değer tarayıcıya geri gönderilmez; yalnızca sunucuya yazılır.' }))
      }
      if (change?.generate) edit.append(ui.chip('Kaydedilince yeni rastgele anahtar üretilecek', 'info'))
      if (change?.remove) edit.append(ui.chip('Kaydedilince kaldırılacak', 'warning'))
      if (!change) {
        actions.append(ui.button({ label: def.isSet ? 'Değiştir' : 'Ayarla', small: true, onClick: () => onChange(def.key, { set: '' }, true) }))
        if (def.generatable) actions.append(ui.button({ label: 'Üret', small: true, onClick: () => onChange(def.key, { generate: true }) }))
        if (def.isSet) actions.append(ui.button({ label: 'Kaldır', small: true, variant: 'danger', onClick: () => onChange(def.key, { remove: true }) }))
      } else {
        actions.append(ui.button({ label: 'Vazgeç', small: true, variant: 'text', onClick: () => onChange(def.key, null) }))
      }
    }

    return el(
      'div',
      { className: 'row-card' },
      el(
        'div',
        {},
        el('div', { className: 'row-title' }, def.label, ui.chip(def.key, 'neutral', { mono: true }), def.secret ? ui.chip('gizli', 'warning') : null, state),
        el('div', { className: 'row-desc', textContent: def.description }),
        el('div', { className: 'row-meta' }, el('span', { className: 'muted', textContent: 'Yeniden başlatılır:' }), def.restarts.map((s) => ui.chip(SERVICE_LABEL[s].split(' (')[0], 'neutral'))),
        edit,
      ),
      actions,
    )
  }

  P.route(/^\/ayarlar$/, async () => {
    if (!P.state.adminKey) return locked('Bu sayfa yönetici anahtarı gerektirir. Terminalde yazılan adresin tamamını (…#token=…&admin=…) açın.')
    let snapshot
    try {
      snapshot = await P.api('GET', '/api/settings', undefined, { admin: true })
    } catch (error) {
      if (error.status === 403) return locked(error.message)
      throw error
    }

    let pending = {}
    const rows = el('div')
    const bar = el('div', { className: 'save-bar', hidden: true })
    const result = el('div')

    const setChange = (key, change, focus = false) => {
      const next = { ...pending }
      if (change === null) delete next[key]
      else next[key] = change
      pending = next
      draw()
      if (focus) rows.querySelector(`[data-key="${key}"]`)?.focus()
    }

    function draw() {
      P.clear(rows)
      rows.append(...snapshot.settings.map((def) => row(def, pending, setChange)))
      const count = Object.keys(pending).length
      bar.hidden = count === 0
      P.clear(bar)
      if (count === 0) return
      bar.append(el('strong', { textContent: `${count} değişiklik bekliyor` }), el('span', { className: 'grow' }), ui.button({ label: 'Vazgeç', variant: 'text', onClick: () => { pending = {}; draw() } }), ui.button({ label: 'Kaydet', variant: 'primary', icon: 'check', onClick: save }))
    }

    async function save() {
      const lines = Object.entries(pending).map(([key, change]) => describe(snapshot.settings.find((s) => s.key === key), change))
      const body = el('div', {}, el('p', { textContent: 'Şu değişiklikler .env dosyasına yazılacak. Önceki sürüm .env.bak olarak (yalnızca sizin okuyabileceğiniz izinle) saklanır.' }), el('ul', {}, lines.map((line) => el('li', { textContent: line }))))
      if (!(await P.dialog({ title: 'Ayarları kaydet', body, confirmLabel: 'Kaydet', requireText: CONFIRM_WORD, danger: true }))) return
      P.clear(result)
      try {
        const { ticket } = await P.api('POST', '/api/settings/ticket', {}, { admin: true })
        const outcome = await P.api('PUT', '/api/settings', { ticket, confirm: true, changes: pending }, { admin: true })
        pending = {}
        snapshot = await P.api('GET', '/api/settings', undefined, { admin: true })
        draw()
        P.toast('Ayarlar kaydedildi.')
        result.append(restartBanner(outcome.restart))
        result.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
      } catch (error) {
        result.append(ui.banner('error', error.message))
      }
    }

    function restartBanner(restart) {
      const items = restart.map((service) => el('li', { textContent: SERVICE_LABEL[service] }))
      return ui.banner('warning', [el('strong', { textContent: 'Yeniden başlatma gerekir' }), el('ul', {}, items), el('div', { className: 'muted', textContent: "Ajan API'sini Bağlantılar sayfasından yeniden başlatabilirsiniz. Paneli Ctrl+C ile durdurup aynı komutla başlatın; anahtarlar yenilenir." })], ui.button({ label: 'Bağlantılar', variant: 'text', small: true, onClick: () => P.go('#/baglantilar') }))
    }

    draw()
    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'Ayarlar', subtitle: 'Depo kökündeki .env dosyası. Gizli değerler yalnızca yazılır, tarayıcıya hiç gönderilmez.' }),
      snapshot.ignoredByGit === false ? ui.banner('error', '.env dosyası git tarafından yok sayılmıyor; anahtarlarınız yanlışlıkla commit edilebilir. .gitignore dosyasına .env ekleyin.') : snapshot.ignoredByGit === undefined ? ui.banner('warning', '.env dosyasının git tarafından yok sayılıp sayılmadığı denetlenemedi.') : null,
      snapshot.fileExists ? null : ui.banner('info', '.env dosyası henüz yok; ilk kayıtla oluşturulur (yalnızca sizin okuyabileceğiniz izinle).'),
      el('section', { className: 'card' }, rows),
      result,
      bar,
    )
    return { node }
  })
})()
