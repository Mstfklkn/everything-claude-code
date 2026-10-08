'use strict'

// Agents, skills and commands: list, detail (overview, edit, diff) and creation.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const SEGMENT = { ajanlar: 'agent', skiller: 'skill', komutlar: 'command' }
  const SEGMENT_OF = { agent: 'ajanlar', skill: 'skiller', command: 'komutlar' }
  const LABEL = { agent: ['Ajan', 'Ajanlar'], skill: ['Skill', 'Skiller'], command: ['Komut', 'Komutlar'] }
  const SUBTITLE = {
    agent: 'agents/ klasöründeki alt ajanlar. Kapsamlarını (araçlar, model) ve talimat metinlerini buradan düzenleyin.',
    skill: 'skills/ klasöründeki beceriler. Claude, açıklamaya bakarak ne zaman kullanacağına karar verir.',
    command: 'commands/ klasöründeki slash komutları.',
  }
  const PLUGIN_NOTE = 'Değişiklik diğer Claude Code oturumlarında eklenti güncellenene kadar görünmez.'

  const FIELD_LABEL = {
    description: 'Açıklama',
    tools: 'Araçlar',
    model: 'Model',
    color: 'Renk',
    'allowed-tools': 'Önceden onaylı araçlar',
    'disable-model-invocation': 'Yalnızca elle çağrılsın (model kendiliğinden kullanmasın)',
    'argument-hint': 'Argüman ipucu',
    maxTurns: 'En çok tur (boşsa sınırsız; alt ajanlarda en çok 50 uygulanır)',
    effort: 'Düşünme eforu',
    skills: 'Önceden yüklenen skiller',
    disallowedTools: 'Engellenen araçlar',
    delegates: 'Orkestratör: çağırabileceği ajanlar (en fazla 6)',
  }
  const baseTool = (tool) => tool.split('(')[0]
  const isRisky = (tool) => P.state.meta.riskyTools.includes(baseTool(tool))
  const toolChips = (tools) => (tools.length === 0 ? el('span', { className: 'muted', textContent: 'hepsi (belirtilmemiş)' }) : ui.chips(tools, (tool) => (isRisky(tool) ? 'warning' : 'neutral')))

  // ---- list ----

  function listPage(kind) {
    return async () => {
      await refreshItems()
      const [singular, plural] = LABEL[kind]
      const state = { text: '' }
      const body = el('div')

      const draw = () => {
        const q = state.text.toLowerCase()
        const rows = P.state.items.filter((i) => i.kind === kind && `${i.name} ${i.description}`.toLowerCase().includes(q))
        const columns = [
          { label: 'Ad', render: (i) => el('div', {}, el('div', { className: 'cell-title', textContent: i.name }), el('div', { className: 'cell-sub', textContent: i.description })) },
          ...(kind === 'agent' ? [{ label: 'Araçlar', render: (i) => toolChips(i.tools || []) }] : []),
        ]
        P.clear(body)
        body.append(
          ui.table({
            columns,
            rows,
            onRow: (i) => P.go(`#/${SEGMENT_OF[kind]}/${i.name}`),
            empty: ui.empty({ icon: SEGMENT_OF[kind] === 'ajanlar' ? 'agent' : kind, title: state.text ? 'Eşleşen kayıt yok' : `Henüz ${singular.toLowerCase()} yok`, text: state.text ? 'Filtreyi değiştirin.' : `İlk ${singular.toLowerCase()} öğesini oluşturun.` }),
          }),
        )
      }

      const toolbar = el('div', { className: 'toolbar' }, ui.filter({ placeholder: `${plural} içinde ara`, onInput: (value) => { state.text = value; draw() } }), el('span', { className: 'muted', textContent: `${P.state.items.filter((i) => i.kind === kind).length} öğe` }))
      draw()
      const node = el(
        'div',
        { className: 'content-inner' },
        ui.pageHeader({ title: plural, subtitle: SUBTITLE[kind], actions: ui.button({ label: `${singular} oluştur`, variant: 'primary', icon: 'add', onClick: () => P.go(`#/${SEGMENT_OF[kind]}/yeni`) }) }),
        el('section', { className: 'card' }, toolbar, body),
      )
      return { node }
    }
  }

  async function refreshItems() {
    P.state.items = await P.api('GET', '/api/items')
    P.chrome.renderNav()
  }

  // ---- detail ----

  function lintBanners(lint) {
    return [
      lint.errors.length ? ui.banner('error', [el('strong', { textContent: 'Hatalar' }), el('ul', {}, lint.errors.map((e) => el('li', { textContent: e })))]) : null,
      lint.warnings.length ? ui.banner('warning', [el('strong', { textContent: 'Uyarılar' }), el('ul', {}, lint.warnings.map((w) => el('li', { textContent: w })))]) : null,
    ]
  }

  function overviewTab(detail) {
    const f = detail.fields
    const tools = detail.kind === 'agent' ? f.tools : f['allowed-tools']
    const lines = detail.body.split('\n')
    return el(
      'div',
      { className: 'stack' },
      ...lintBanners(detail.lint),
      ui.card(
        { title: 'Özet' },
        ui.kv([
          ['Ad', el('code', { textContent: detail.name })],
          ['Açıklama', f.description],
          detail.kind === 'agent' ? ['Model', f.model || null] : detail.kind === 'command' ? ['Model', f.model || null] : null,
          detail.kind === 'agent' ? ['Araçlar', toolChips(tools)] : ['Önceden onaylı araçlar', tools.length ? toolChips(tools) : el('span', { className: 'muted', textContent: 'yok' })],
          f.color ? ['Renk', f.color] : null,
          f.maxTurns ? ['En çok tur', f.maxTurns] : null,
          f.effort ? ['Düşünme eforu', f.effort] : null,
          (f.skills || []).length ? ['Skiller', ui.chips(f.skills)] : null,
          (f.disallowedTools || []).length ? ['Engellenen araçlar', ui.chips(f.disallowedTools)] : null,
          (f.delegates || []).length ? ['Orkestratör', el('span', {}, ui.chips(f.delegates), el('div', { className: 'hint muted', textContent: 'Bu ajanlara görevi paralel dağıtır (yalnızca ajan API\'sinde).' }))] : null,
          f['argument-hint'] ? ['Argüman ipucu', el('code', { textContent: f['argument-hint'] })] : null,
          f['disable-model-invocation'] ? ['Model çağırması', 'Kapalı (yalnızca elle)'] : null,
        ]),
      ),
      ui.card({ title: 'Talimat metni' }, ui.code(lines.slice(0, 80).join('\n') + (lines.length > 80 ? `\n… ${lines.length - 80} satır daha` : '')), el('p', { className: 'muted', textContent: PLUGIN_NOTE })),
    )
  }

  function collect(form, schema) {
    const out = {}
    for (const def of schema) {
      if (def.type === 'list') out[def.key] = [...form.querySelectorAll(`[data-list="${def.key}"] input:checked`)].map((i) => i.value)
      else if (def.type === 'bool') out[def.key] = form.elements[def.key].checked
      else out[def.key] = form.elements[def.key].value
    }
    return out
  }

  function grantedRisks(detail, fields) {
    const key = detail.kind === 'agent' ? 'tools' : 'allowed-tools'
    const now = fields[key] || []
    const had = detail.fields[key] || []
    const risky = now.filter((t) => isRisky(t) && !had.includes(t))
    return detail.kind === 'agent' && now.length === 0 && had.length > 0 ? [...risky, 'tüm araçlar (hiçbiri seçili değil)'] : risky
  }

  /** What a list field can pick from: tools, other agents or skills. */
  function listChoices(key, self) {
    if (key === 'delegates') return P.state.items.filter((i) => i.kind === 'agent' && i.name !== self).map((i) => i.name)
    if (key === 'skills') return P.state.items.filter((i) => i.kind === 'skill').map((i) => i.name)
    return P.state.meta.tools
  }

  function control(def, value, onChange, self) {
    if (def.type === 'bool') return el('label', { className: 'switch' }, el('input', { type: 'checkbox', name: def.key, checked: value === true }), FIELD_LABEL[def.key] || def.label)
    if (def.type === 'choice') {
      const options = [{ value: '', label: '(belirtilmemiş)' }, ...def.choices.map((c) => ({ value: c, label: c }))]
      if (value && !def.choices.includes(value)) options.push({ value, label: value })
      const select = ui.select(options, { name: def.key })
      select.value = value || ''
      return select
    }
    if (def.type === 'list') {
      const names = [...new Set([...listChoices(def.key, name), ...value])]
      return el('div', { className: 'checks', dataset: { list: def.key } }, names.map((tool) => el('label', { className: `check${isRisky(tool) && ['tools', 'allowed-tools'].includes(def.key) ? ' risky' : ''}` }, el('input', { type: 'checkbox', value: tool, checked: value.includes(tool), onchange: onChange }), isRisky(tool) && ['tools', 'allowed-tools'].includes(def.key) ? `⚠ ${tool}` : tool)))
    }
    return ui.input({ name: def.key, value: value || '' })
  }

  function editTab(detail, reload) {
    const schema = P.state.meta.schema[detail.kind]
    const risk = el('div')
    const confirmBox = el('input', { type: 'checkbox' })
    const status = el('div')
    const form = el('form', { className: 'form', onsubmit: (event) => event.preventDefault() })

    const onChange = () => {
      const granted = grantedRisks(detail, collect(form, schema))
      P.clear(risk)
      if (granted.length === 0) { confirmBox.checked = false; return }
      risk.append(ui.banner('warning', [el('strong', { textContent: 'Riskli yetki: ' }), `bu değişiklik şunları veriyor: ${granted.join(', ')}.`, el('div', {}, el('label', { className: 'switch' }, confirmBox, 'Ne verdiğimi anlıyorum, kaydet.'))]))
    }

    for (const def of schema) {
      form.append(def.type === 'bool' ? control(def, detail.fields[def.key], onChange, detail.name) : ui.field({ label: FIELD_LABEL[def.key] || def.label, hint: def.type === 'list' && detail.kind === 'agent' ? 'Hiçbiri seçili değilse ajan tüm araçları devralır.' : undefined, control: control(def, detail.fields[def.key], onChange, detail.name) }))
    }
    const body = ui.textarea({ name: 'body', className: 'textarea code', value: detail.body, spellcheck: false })
    form.append(ui.field({ label: 'Talimat metni', control: body }), risk)

    const save = ui.button({ label: 'Kaydet', variant: 'primary', icon: 'check', onClick: async () => {
      P.clear(status)
      save.disabled = true
      try {
        await P.api('PUT', `/api/items/${detail.kind}/${detail.name}`, { etag: detail.etag, fields: collect(form, schema), body: body.value, confirmRisky: confirmBox.checked })
        P.toast(`Kaydedildi. ${PLUGIN_NOTE}`)
        await refreshItems()
        reload('duzenle')
      } catch (error) {
        status.append(ui.banner('error', error.message))
        save.disabled = false
      }
    } })
    return el('section', { className: 'card' }, el('div', { className: 'card-body' }, form, status, el('div', { className: 'edit-footer' }, save, ui.button({ label: 'Vazgeç', variant: 'text', onClick: () => reload('duzenle') }), el('span', { className: 'muted', textContent: PLUGIN_NOTE }))))
  }

  async function diffTab(detail) {
    const { diff } = await P.api('GET', `/api/items/${detail.kind}/${detail.name}/diff`)
    return diff ? ui.code(diff, { dark: true }) : ui.empty({ icon: 'check', title: 'Fark yok', text: 'Bu dosya son commit ile aynı (ya da git bilgisi alınamadı).' })
  }

  function detailPage(kind) {
    return async ({ match, query }) => {
      const name = match[2]
      const detail = await P.api('GET', `/api/items/${kind}/${name}`)
      const tab = ['genel', 'duzenle', 'ai', 'fark'].includes(query.get('sekme')) ? query.get('sekme') : 'genel'
      const [singular, plural] = LABEL[kind]
      const container = el('div', { className: 'stack' })
      const reload = (to) => P.go(`#/${SEGMENT_OF[kind]}/${name}?sekme=${to}`)

      const callable = kind === 'agent' && P.state.meta.agents.some((a) => a.name === name)
      const header = ui.pageHeader({
        title: name,
        breadcrumbs: [{ label: plural, href: `#/${SEGMENT_OF[kind]}` }, { label: name }],
        chips: el('div', { className: 'chip-list' }, ui.gitChip(detail.state), detail.lint.errors.length ? ui.chip(`${detail.lint.errors.length} hata`, 'error') : null, detail.risky.length ? ui.chip('riskli yetki', 'warning') : null),
        actions: [callable ? ui.button({ label: 'Çalıştır', icon: 'play', onClick: () => P.go(`#/calismalar/yeni?agent=${name}`) }) : null, ui.button({ label: 'Kopyala', icon: 'copy', onClick: () => P.go(`#/${SEGMENT_OF[kind]}/yeni?kopya=${name}`) })].filter(Boolean),
      })
      const tabs = ui.tabs([{ id: 'genel', label: 'Genel' }, { id: 'duzenle', label: 'Düzenle' }, { id: 'ai', label: 'AI ile geliştir' }, { id: 'fark', label: 'Git farkı' }], tab, reload)

      if (tab === 'genel') container.append(overviewTab(detail))
      else if (tab === 'duzenle') container.append(editTab(detail, reload))
      else if (tab === 'ai') container.append(P.studio.improveTab(detail, reload))
      else container.append(ui.card({ title: 'Son commit ile fark' }, await diffTab(detail)))
      void singular
      return { node: el('div', { className: 'content-inner' }, header, tabs, container) }
    }
  }

  for (const [segment, kind] of Object.entries(SEGMENT)) {
    P.route(new RegExp(`^/${segment}$`), listPage(kind))
    P.route(new RegExp(`^/(${segment})/([a-z0-9-]+)$`), detailPage(kind))
  }
})()
