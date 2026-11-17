'use strict'

// Outside services the bridge can call (web search and the like): switched off until someone turns them on here.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const { confirmed, needsKey } = P.mcpCard
  const adminOk = () => P.isAdmin()

  function keyChip(connector) {
    if (!connector.keyInFile) return ui.chip('anahtar yok', 'error')
    if (connector.keyLoaded === false) return ui.chip('anahtar kayıtlı, API yeniden başlatılmalı', 'warning')
    return ui.chip(connector.keyLoaded === true ? 'anahtar yüklü' : 'anahtar kayıtlı', 'success')
  }

  function row(connector, reload) {
    const next = !connector.enabled
    const toggle = ui.button({ label: connector.enabled ? 'Kapat' : 'Aç', small: true, variant: connector.enabled ? 'secondary' : 'primary', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed(
      next
        ? { title: `"${connector.name}" servisini aç`, body: `Köprüden bağlanan Claude Code oturumları ${connector.host} adresine, ${connector.keyEnv} anahtarınızla ve hesabınızdan harcayarak istek gönderebilir: dakikada en çok ${connector.limits.perMinute}, günde en çok ${connector.limits.perDay} çağrı. Tanım dosyası sonradan değişirse servis kendiliğinden kapanır. İstediğiniz zaman kapatabilirsiniz.`, confirmLabel: 'Aç' }
        : { title: `"${connector.name}" servisini kapat`, body: 'Köprüden bu servise yapılan çağrılar reddedilir.', confirmLabel: 'Kapat' },
      () => P.api('POST', `/api/connectors/${encodeURIComponent(connector.name)}/enabled`, { enabled: next, confirm: true }, { admin: true }),
      () => { P.toast(next ? 'Servis açıldı.' : 'Servis kapatıldı.'); reload() },
    ) })
    const remove = ui.button({ label: 'Sil', small: true, variant: 'danger', icon: 'close', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed(
      { title: `"${connector.name}" servisini sil`, body: `connectors/${connector.name}.json dosyası silinir ve servis kapanır. Anahtarınız .env içinde kalır.`, confirmLabel: 'Sil', danger: true },
      () => P.api('POST', '/api/connectors/remove', { name: connector.name, confirm: true }, { admin: true }),
      () => { P.toast('Servis silindi.'); reload() },
    ) })
    return ui.card(
      { title: connector.name, actions: connector.changedSinceEnabled ? ui.chip('tanım değişti, yeniden açın', 'warning') : ui.chip(connector.enabled ? 'açık' : 'kapalı', connector.enabled ? 'success' : 'neutral') },
      el('p', { className: 'muted', textContent: connector.description }),
      ui.kv([
        ['Adres', el('code', { textContent: connector.host })],
        ['Anahtar', el('div', { className: 'chip-list' }, keyChip(connector), el('code', { textContent: connector.keyEnv }))],
        ['Girdi', connector.fields.map((field) => `${field.name} (en çok ${field.maxLength} karakter${field.required ? '' : ', isteğe bağlı'})`).join(', ')],
        ['Sınır', `dakikada ${connector.limits.perMinute}, günde ${connector.limits.perDay} çağrı`],
        ['Kullanım', connector.usage ? `son dakikada ${connector.usage.lastMinute}, son 24 saatte ${connector.usage.lastDay}` : null],
      ]),
      el('div', { className: 'btn-row' }, toggle, ui.button({ label: "Anahtarı Ayarlar'da gir", small: true, icon: 'settings', onClick: () => P.go('#/ayarlar') }), remove),
    )
  }

  // A starting point: the shape of a definition, with the Perplexity values. Nothing here is a secret.
  const TEMPLATE = {
    name: 'ornek-arama',
    description: 'Ne yaptığını bir cümleyle yazın.',
    host: 'api.perplexity.ai',
    method: 'POST',
    path: '/v1/agent',
    keyEnv: 'PERPLEXITY_API_KEY',
    input: { query: { maxLength: 2000, required: true } },
    request: { body: { preset: 'fast', input: '{{query}}' } },
    response: { text: 'output.type=message.content.type=output_text.text', citations: 'output.type=search_results.results' },
    limits: { timeoutMs: 30000, maxResponseBytes: 1000000, perMinute: 5, perDay: 100 },
  }

  /** The place to add a service: a definition as JSON, checked by the server before anything is saved. */
  function addForm(reload) {
    const area = ui.textarea({ name: 'connector-json', rows: 18, spellcheck: false, value: JSON.stringify(TEMPLATE, null, 2) })
    const status = el('div', { className: 'stack' })
    const parse = () => {
      try {
        return { definition: JSON.parse(area.value) }
      } catch {
        return { problem: 'Geçerli bir JSON değil.' }
      }
    }
    const show = (kind, message) => { P.clear(status); status.append(ui.banner(kind, message)) }
    const check = ui.button({ label: 'Doğrula', icon: 'check', onClick: async () => {
      const { definition, problem } = parse()
      if (problem) return show('error', problem)
      try {
        const result = await P.api('POST', '/api/connectors/validate', { definition })
        show(result.ok ? 'success' : 'error', result.ok ? `Geçerli: ${result.name} → ${result.host}, anahtar ${result.keyEnv}.` : result.problem)
      } catch (error) {
        show('error', error.message)
      }
    } })
    const add = ui.button({ label: 'Servisi ekle', icon: 'add', variant: 'primary', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => {
      const { definition, problem } = parse()
      if (problem) return show('error', problem)
      return confirmed(
        { title: 'Dış servis ekle', body: `"${definition?.name}" servisi connectors/ klasörüne kaydedilir. Kapalı başlar; ${definition?.host} adresine ${definition?.keyEnv} anahtarıyla bağlanacak şekilde tanımlıdır. Anahtarı Ayarlar'da girip servisi ayrıca açmanız gerekir.`, confirmLabel: 'Ekle' },
        () => P.api('POST', '/api/connectors', { definition, confirm: true }, { admin: true }),
        () => { P.toast('Servis eklendi (kapalı). Anahtarı Ayarlar sayfasından girin ve servisi açın.'); reload() },
      )
    } })
    const reset = ui.button({ label: 'Örnek şablonu yükle', variant: 'text', onClick: () => { area.value = JSON.stringify(TEMPLATE, null, 2); P.clear(status) } })
    return el('div', { className: 'stack' },
      ui.field({ label: 'Tanım (JSON)', hint: 'host: tek bir genel adres; keyEnv: _API_KEY ile biten .env adı; request: {{alan}} yer tutucuları girdi alanlarından dolar; response: yanıttan alınacak yollar. Ayrıntı: sdk/README.md > Connectors.', control: area }),
      status,
      el('div', { className: 'btn-row' }, check, add, reset),
    )
  }

  function card(reload) {
    const body = el('div', { className: 'stack' }, ui.skeleton(4))
    P.api('GET', '/api/connectors').then(
      ({ connectors, problems, apiReachable }) => {
        P.clear(body)
        body.append(
          el('p', { className: 'muted', textContent: 'Bir dış servis, connectors/<ad>.json bildirim dosyasıyla tanımlanır: tek bir adres, anahtarın .env adı, girdi alanları ve sınırlar. Çalıştırılan komut yoktur; çağrılar yalnızca ajan API sürecinden, bildirimdeki adrese HTTPS ile gider. Her servis kapalı başlar; yanıtlar güvenilmeyen metin sayılır ve ajanlara verilmez.' }),
          !apiReachable ? ui.banner('info', "Ajan API'sine ulaşılamadı; anahtarın yüklenip yüklenmediği ve kullanım sayıları gösterilemiyor.") : null,
          ...problems.map((problem) => ui.banner('warning', `connectors/${problem.file}: ${problem.problem}`)),
          connectors.length === 0 ? ui.empty({ icon: 'empty', title: 'Tanımlı dış servis yok', text: 'Aşağıdan bir servis tanımı ekleyin.' }) : el('div', { className: 'stack' }, connectors.map((connector) => row(connector, reload))),
          el('h3', { textContent: 'Yeni dış servis ekle' }),
          addForm(reload),
        )
      },
      (error) => { P.clear(body); body.append(ui.banner('error', error.message)) },
    )
    return ui.card({ title: 'Dış servisler' }, body)
  }

  P.mcpConnectors = { card }
})()
