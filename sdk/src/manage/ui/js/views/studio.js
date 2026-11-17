'use strict'

// The generator in the panel: create with a live preview, copy an item, and (only when the
// panel was started with --allow-ai) let a model draft or rewrite one. Nothing here is saved
// until the person presses a save button.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const SEGMENT_OF = { agent: 'ajanlar', skill: 'skiller', command: 'komutlar' }
  const LABEL = { agent: ['Ajan', 'Ajanlar'], skill: ['Skill', 'Skiller'], command: ['Komut', 'Komutlar'] }
  const PLUGIN_NOTE = 'Değişiklik diğer Claude Code oturumlarında eklenti güncellenene kadar görünmez.'
  const PREVIEW_DELAY = 350
  const MODELS = ['sonnet', 'opus', 'haiku']

  const refreshItems = async () => (P.state.items = await P.api('GET', '/api/items'))

  const lines = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean)

  // key, label, hint, type: line | lines | area | choice | agents
  const COMMON = [
    ['name', 'Ad', 'Küçük harf ve tire ile, örn. sql-reviewer', 'line'],
    ['description', 'Açıklama', 'Ne zaman kullanılacağını söyleyin (örn. "Use PROACTIVELY when …").', 'line'],
  ]
  const FIELDS = {
    agent: [
      ...COMMON,
      ['role', 'Rol', 'Örn. a senior API design reviewer', 'line'],
      ['responsibilities', 'Sorumluluklar', 'Her satıra bir madde.', 'lines'],
      ['process', 'Süreç adımları', 'Her satıra bir adım.', 'lines'],
      ['outputFormat', 'Çıktı biçimi', 'Yanıtın nasıl görünmesi gerektiği.', 'area'],
      ['rules', 'Kurallar', 'Her satıra bir koruma kuralı.', 'lines'],
      ['model', 'Model', undefined, 'choice'],
      ['delegates', 'Orkestratör: çağırabileceği ajanlar', 'Seçerseniz bu ajan, görevi bu ajanlara paralel dağıtan bir koordinatör olur (en fazla 6).', 'agents'],
    ],
    skill: [
      ...COMMON,
      ['purpose', 'Amaç', 'Ne işe yaradığını bir iki cümleyle yazın.', 'area'],
      ['whenToUse', 'Ne zaman kullanılır', 'Her satıra bir durum.', 'lines'],
      ['steps', 'Adımlar', 'Her satıra bir adım.', 'lines'],
      ['rules', 'Kurallar', 'Her satıra bir koruma kuralı.', 'lines'],
    ],
    command: [
      ...COMMON,
      ['purpose', 'Amaç', 'Ne yapılacağını bir iki cümleyle yazın.', 'area'],
      ['argumentHint', 'Argüman ipucu', 'Örn. [issue-no]', 'line'],
      ['steps', 'Adımlar', 'Her satıra bir adım.', 'lines'],
      ['rules', 'Kurallar', 'Her satıra bir koruma kuralı.', 'lines'],
      ['model', 'Model', undefined, 'choice'],
    ],
  }

  const agentNames = () => P.state.items.filter((i) => i.kind === 'agent').map((i) => i.name)

  function inputFor([key, , , type]) {
    if (type === 'line') return ui.input({ name: key })
    if (type === 'area') return ui.textarea({ name: key, rows: 3 })
    if (type === 'lines') return ui.textarea({ name: key, rows: 4 })
    if (type === 'choice') {
      const select = ui.select([{ value: '', label: '(varsayılan)' }, ...MODELS.map((m) => ({ value: m, label: m }))], { name: key })
      return select
    }
    return el('div', { className: 'checks', dataset: { list: key } }, agentNames().map((name) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: name }), name)))
  }

  function collectSpec(kind, form) {
    const spec = {}
    for (const def of FIELDS[kind]) {
      const [key, , , type] = def
      if (type === 'agents') {
        const picked = [...form.querySelectorAll(`[data-list="${key}"] input:checked`)].map((i) => i.value)
        if (picked.length) spec[key] = picked
        continue
      }
      const value = form.elements[key].value.trim()
      if (value === '') continue
      spec[key] = type === 'lines' ? lines(value) : value
    }
    return spec
  }

  function fillForm(kind, form, values) {
    for (const [key, , , type] of FIELDS[kind]) {
      const value = values[key]
      if (value === undefined) continue
      if (type === 'agents') {
        for (const box of form.querySelectorAll(`[data-list="${key}"] input`)) box.checked = value.includes(box.value)
      } else {
        form.elements[key].value = type === 'lines' ? value.join('\n') : String(value)
      }
    }
  }

  function showPreview(holder, result) {
    P.clear(holder)
    if (!result.ok) {
      holder.append(ui.banner('error', el('ul', { className: 'plain-list' }, result.errors.map((e) => el('li', { textContent: e })))))
      return
    }
    holder.append(
      ...result.warnings.map((w) => ui.banner('warning', w)),
      el('div', { className: 'muted', textContent: `Kaydedilecek dosya: ${result.name}` }),
      ui.code(result.content),
    )
  }

  const aiOptions = () => {
    const language = ui.select([{ value: '', label: 'Dil: isteğin dili' }, { value: 'tr', label: 'Türkçe' }, { value: 'en', label: 'English' }], { name: 'ai-language' })
    const model = ui.select(MODELS.map((m) => ({ value: m, label: `Model: ${m}` })), { name: 'ai-model' })
    const confirm = el('input', { type: 'checkbox', name: 'ai-confirm' })
    const ack = el('label', { className: 'switch' }, confirm, `Bu isteğin model kullanımı harcayacağını biliyorum (en çok ${P.state.meta.aiMaxCostUsd} USD: taslak ve gerekirse bir düzeltme).`)
    return { language, model, confirm, ack, body: () => ({ confirm: confirm.checked, ...(language.value && { language: language.value }), model: model.value }) }
  }

  const aiOffNotice = () => ui.banner('info', ['Yapay zekâ özellikleri kapalı. Ücretli olduğu için yalnızca ', el('code', { textContent: './start-panel.sh --ai' }), ' (ya da ', el('code', { textContent: 'npm run sdk:manage -- --allow-ai' }), ') ile açılır. Diğer her şey harcama yapmadan çalışır.'])

  // ---- create ----

  function draftCard(kind, form, refresh) {
    if (!P.state.meta.aiEnabled) return el('section', { className: 'card' }, el('div', { className: 'card-body' }, el('h3', { textContent: 'Yapay zekâ ile taslak' }), aiOffNotice()))
    const request = ui.textarea({ name: 'ai-request', rows: 3, placeholder: 'Ne yapan bir ajan/skill/komut istiyorsunuz? Örn. "SQL migration dosyalarını kilit sorunları için inceleyen bir ajan"', maxLength: 2000 })
    const options = aiOptions()
    const status = el('div')
    const run = ui.button({ label: 'Taslak oluştur', icon: 'play', variant: 'primary', onClick: async () => {
      P.clear(status)
      if (!options.confirm.checked) { status.append(ui.banner('warning', 'Önce harcama onay kutusunu işaretleyin.')); return }
      run.disabled = true
      status.append(ui.banner('info', 'Model taslağı hazırlıyor; bir dakika sürebilir…'))
      try {
        const { draft } = await P.api('POST', `/api/studio/${kind}/draft`, { request: request.value, ...options.body() }, { admin: true })
        fillForm(kind, form, draft)
        refresh()
        P.clear(status)
        status.append(ui.banner('success', 'Taslak forma yerleşti. Kaydetmeden önce gözden geçirin ve düzenleyin.'))
      } catch (error) {
        P.clear(status)
        status.append(ui.banner('error', error.message))
      }
      run.disabled = false
    } })
    return el('section', { className: 'card' }, el('div', { className: 'card-body' }, el('h3', { textContent: 'Yapay zekâ ile taslak' }), ui.banner('warning', 'Taslak bir model çağrısıdır ve kullanım harcar. Model araç veya yetki seçemez; yalnızca metin yazar. Yeni öğe her zaman salt okunur başlar.'), request, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, options.language, options.model), options.ack, status, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, run)))
  }

  function cloneCard(kind, preselect) {
    const [singular] = LABEL[kind]
    const names = P.state.items.filter((i) => i.kind === kind).map((i) => i.name)
    if (names.length === 0) return null
    const from = ui.select(names.map((n) => ({ value: n, label: n })), { name: 'clone-from' })
    if (preselect && names.includes(preselect)) from.value = preselect
    const name = ui.input({ name: 'clone-name', placeholder: 'yeni-ad' })
    const description = ui.input({ name: 'clone-description', placeholder: 'Yeni açıklama (boşsa aynı kalır)' })
    const risky = el('input', { type: 'checkbox', name: 'clone-risky' })
    const status = el('div')
    const go = ui.button({ label: 'Kopyala', icon: 'copy', onClick: async () => {
      P.clear(status)
      go.disabled = true
      try {
        const body = { from: from.value, name: name.value.trim(), confirmRisky: risky.checked, ...(description.value.trim() && { description: description.value.trim() }) }
        const item = await P.api('POST', `/api/studio/${kind}/clone`, body)
        await refreshItems()
        P.toast(`${singular} kopyalandı. ${PLUGIN_NOTE}`)
        P.go(`#/${SEGMENT_OF[kind]}/${item.name}`)
      } catch (error) {
        status.append(ui.banner('error', error.message))
        go.disabled = false
      }
    } })
    return el('section', { className: 'card', dataset: { testid: 'clone-card' } }, el('div', { className: 'card-body' }, el('h3', { textContent: `Var olan bir ${singular.toLowerCase()} kopyala` }), el('p', { className: 'muted', textContent: 'Talimat metni korunur; yalnızca ad (ve isterseniz açıklama) değişir.' }), ui.field({ label: 'Kaynak', control: from }), ui.field({ label: 'Yeni ad', control: name }), ui.field({ label: 'Yeni açıklama', control: description }), el('label', { className: 'switch' }, risky, 'Kaynak riskli yetkiler veriyorsa kopyalansın (ne verdiğimi anlıyorum).'), status, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, go)))
  }

  function createPage(kind) {
    return async ({ query }) => {
      await refreshItems()
      const [singular, plural] = LABEL[kind]
      const form = el('form', { className: 'form', onsubmit: (event) => event.preventDefault() }, FIELDS[kind].map((def) => ui.field({ label: def[1], hint: def[2], control: inputFor(def) })))
      const preview = el('div', { className: 'stack' })
      const status = el('div')
      let timer = null
      let latest = 0

      const showHint = () => { P.clear(preview); preview.append(el('p', { className: 'muted', textContent: 'Ad ve açıklamayı yazınca önizleme burada görünür.' })) }
      const refresh = () => {
        clearTimeout(timer)
        timer = setTimeout(async () => {
          const spec = collectSpec(kind, form)
          if (!spec.name && !spec.description) { showHint(); return }
          const mine = ++latest
          try {
            const result = await P.api('POST', `/api/studio/${kind}/preview`, { spec })
            if (mine === latest) showPreview(preview, result)
          } catch (error) {
            if (mine === latest) { P.clear(preview); preview.append(ui.banner('error', error.message)) }
          }
        }, PREVIEW_DELAY)
      }
      form.addEventListener('input', refresh)
      form.addEventListener('change', refresh)
      showHint()

      const create = ui.button({ label: 'Oluştur', variant: 'primary', icon: 'add', onClick: async () => {
        P.clear(status)
        create.disabled = true
        try {
          const item = await P.api('POST', `/api/items/${kind}`, collectSpec(kind, form))
          await refreshItems()
          P.toast(`${singular} oluşturuldu. ${PLUGIN_NOTE}`)
          P.go(`#/${SEGMENT_OF[kind]}/${item.name}`)
        } catch (error) {
          status.append(ui.banner('error', error.message))
          create.disabled = false
        }
      } })

      const note = kind === 'agent' ? 'Yeni ajanlar salt okunur araçlarla (Read, Grep, Glob) oluşur. Araçları sonra düzenleyebilirsiniz.' : 'Yeni öğe hiçbir aracı önceden onaylamaz. Sonra düzenleyebilirsiniz.'
      const node = el(
        'div',
        { className: 'content-inner' },
        ui.pageHeader({ title: `${singular} oluştur`, breadcrumbs: [{ label: plural, href: `#/${SEGMENT_OF[kind]}` }, { label: 'Yeni' }] }),
        ui.banner('info', note),
        draftCard(kind, form, refresh),
        el('div', { className: 'studio-grid' },
          el('section', { className: 'card' }, el('div', { className: 'card-body' }, form, status, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, create, ui.button({ label: 'Vazgeç', variant: 'text', onClick: () => P.go(`#/${SEGMENT_OF[kind]}`) })))),
          ui.card({ title: 'Önizleme' }, preview)),
        cloneCard(kind, query.get('kopya')),
      )
      return { node, cleanup: () => clearTimeout(timer) }
    }
  }

  // ---- AI rewrite of an existing item ----

  /** The "AI ile geliştir" tab of an item page. Returns a node. */
  function improveTab(detail, reload) {
    if (!P.state.meta.aiEnabled) return el('section', { className: 'card' }, el('div', { className: 'card-body' }, aiOffNotice()))
    const request = ui.textarea({ name: 'ai-request', rows: 3, placeholder: 'Ne değişsin? Örn. "kilitler konusunda daha sıkı ol ve çıktıya dosya:satır ekle"', maxLength: 2000 })
    const options = aiOptions()
    const result = el('div', { className: 'stack' })
    const status = el('div')
    const ask = ui.button({ label: 'Öneri iste', variant: 'primary', icon: 'play', onClick: async () => {
      P.clear(status); P.clear(result)
      if (!options.confirm.checked) { status.append(ui.banner('warning', 'Önce harcama onay kutusunu işaretleyin.')); return }
      ask.disabled = true
      status.append(ui.banner('info', 'Model öneriyi hazırlıyor; bir dakika sürebilir…'))
      try {
        const out = await P.api('POST', `/api/studio/${detail.kind}/${detail.name}/improve`, { request: request.value, ...options.body() }, { admin: true })
        P.clear(status)
        if (!out.diff) { status.append(ui.banner('info', 'Model bir değişiklik önermedi.')); ask.disabled = false; return }
        const apply = ui.button({ label: 'Öneriyi uygula', variant: 'primary', icon: 'check', onClick: async () => {
          apply.disabled = true
          try {
            const fields = out.description && out.description !== detail.fields.description ? { description: out.description } : {}
            await P.api('PUT', `/api/items/${detail.kind}/${detail.name}`, { etag: out.etag, fields, body: out.body })
            P.toast(`Kaydedildi. ${PLUGIN_NOTE}`)
            reload('genel')
          } catch (error) {
            result.append(ui.banner('error', error.message))
            apply.disabled = false
          }
        } })
        result.append(ui.banner('warning', 'Bu bir öneridir; henüz kaydedilmedi. Araçlar ve model hiç değişmez; yalnızca açıklama ve talimat metni.'), ui.code(out.diff, { dark: true }), el('div', { className: 'btn-row' }, apply, ui.button({ label: 'Vazgeç', variant: 'text', onClick: () => P.clear(result) })))
      } catch (error) {
        P.clear(status)
        status.append(ui.banner('error', error.message))
      }
      ask.disabled = false
    } })
    return el('section', { className: 'card' }, el('div', { className: 'card-body' }, ui.banner('warning', 'Model, talimat metnini yeniden yazar ve kullanım harcar. Önce fark gösterilir, siz onaylamadan hiçbir şey kaydedilmez.'), request, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, options.language, options.model), options.ack, status, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, ask), result))
  }

  P.studio = { improveTab }
  for (const [kind, segment] of Object.entries(SEGMENT_OF)) P.route(new RegExp(`^/${segment}/yeni$`), createPage(kind))
})()
