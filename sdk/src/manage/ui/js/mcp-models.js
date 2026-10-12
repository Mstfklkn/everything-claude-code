'use strict'

// The models a run may ask for: the list, adding and removing models, and (opt-in) asking Anthropic which models exist.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const { confirmed, needsKey } = P.mcpCard
  const adminOk = () => P.isAdmin()

  const KINDS = { alias: ['takma ad', 'neutral'], custom: ['eklenen', 'info'] }

  function addForm(reload) {
    const id = ui.input({ name: 'model-id', placeholder: 'claude-opus-5-5', autocomplete: 'off' })
    const label = ui.input({ name: 'model-label', placeholder: 'Opus 5.5', autocomplete: 'off' })
    const note = ui.input({ name: 'model-note', placeholder: 'Kısa not (isteğe bağlı)', autocomplete: 'off' })
    const add = ui.button({ label: 'Modeli ekle', icon: 'add', variant: 'primary', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed(
      { title: 'Model ekle', body: `"${id.value.trim()}" kataloğa eklenir. Köprüden bir çalıştırma bu modeli seçebilir; model kimliğinin gerçekten var olduğu burada doğrulanmaz.`, confirmLabel: 'Ekle' },
      () => P.api('POST', '/api/models', { id: id.value.trim(), label: label.value.trim() || undefined, note: note.value.trim() || undefined, confirm: true }, { admin: true }),
      () => { P.toast('Model eklendi.'); reload() },
    ) })
    return el('div', { className: 'stack' }, ui.field({ label: 'Model kimliği', hint: 'claude- ile başlayan tam kimlik', control: id }), ui.field({ label: 'Ad', control: label }), ui.field({ label: 'Not', control: note }), el('div', { className: 'btn-row' }, add))
  }

  function syncBlock(syncEnabled, reload) {
    if (!syncEnabled) return el('p', { className: 'muted', textContent: "Anthropic'in model listesini sorgulamak için paneli ./start-panel.sh --models-sync ile başlatın. Bu, api.anthropic.com'a ANTHROPIC_API_KEY ile ağ isteği yapar ve yalnızca öneri üretir." })
    const holder = el('div', { className: 'stack' })
    const ask = ui.button({ label: "Anthropic'ten sorgula", icon: 'refresh', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed(
      { title: 'Model listesini sorgula', body: "api.anthropic.com'a ANTHROPIC_API_KEY ile tek bir salt okunur istek gönderilir. Hiçbir model kendiliğinden eklenmez.", confirmLabel: 'Sorgula' },
      () => P.api('POST', '/api/models/sync', { confirm: true }, { admin: true }),
      ({ suggestions }) => {
        P.clear(holder)
        holder.append(suggestions.length === 0
          ? el('p', { className: 'muted', textContent: 'Kataloğa eklenmemiş yeni model yok.' })
          : ui.table({ columns: [{ label: 'Kimlik', render: (m) => el('code', { textContent: m.id }) }, { label: 'Ad', render: (m) => m.label }, { label: '', render: (m) => ui.button({ label: 'Ekle', small: true, icon: 'add', onClick: () => confirmed(
              { title: 'Model ekle', body: `"${m.id}" kataloğa eklenir.`, confirmLabel: 'Ekle' },
              () => P.api('POST', '/api/models', { id: m.id, label: m.label, confirm: true }, { admin: true }),
              () => { P.toast('Model eklendi.'); reload() },
            ) }) }], rows: suggestions }))
      },
    ) })
    return el('div', { className: 'stack' }, el('div', { className: 'btn-row' }, ask), holder)
  }

  /** The card: loads the catalog itself, so a failure here does not take the page down. */
  function card(reload) {
    const body = el('div', { className: 'stack' }, ui.skeleton(4))
    P.api('GET', '/api/models').then(
      ({ models, syncEnabled }) => {
        P.clear(body)
        body.append(
          ui.table({ columns: [
            { label: 'Kimlik', render: (m) => el('code', { textContent: m.id }) },
            { label: 'Ad', render: (m) => el('div', {}, el('div', { className: 'cell-title', textContent: m.label }), m.note ? el('div', { className: 'cell-sub', textContent: m.note }) : null) },
            { label: 'Tür', render: (m) => ui.chip(...KINDS[m.kind]) },
            { label: '', render: (m) => (m.kind === 'custom' ? ui.button({ label: 'Çıkar', small: true, variant: 'danger', icon: 'close', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed(
              { title: 'Modeli çıkar', body: `"${m.id}" kataloktan çıkarılır. Bu modeli kullanan ajan dosyaları etkilenmez.`, confirmLabel: 'Çıkar', danger: true },
              () => P.api('POST', '/api/models/remove', { id: m.id, confirm: true }, { admin: true }),
              () => { P.toast('Model çıkarıldı.'); reload() },
            ) }) : null) },
          ], rows: models }),
          el('h3', { textContent: 'Yeni model ekle' }),
          addForm(reload),
          el('h3', { textContent: 'Yeni modelleri bul' }),
          syncBlock(syncEnabled, reload),
          el('p', { className: 'muted', textContent: 'Köprüde run_agent ve run_agents bu listedeki bir modeli "model" olarak alabilir; listede olmayan model reddedilir. Katalog dışındaki tam kimlikler ajan dosyasının model alanına yine yazılabilir.' }),
        )
      },
      (error) => { P.clear(body); body.append(ui.banner('error', error.message)) },
    )
    return ui.card({ title: 'Modeller' }, body)
  }

  P.mcpModels = { card }
})()
