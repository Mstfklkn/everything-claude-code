'use strict'

// The "Ayarlar" menu: one tab bar over every project-wide setting, plus the pages for run limits,
// generator defaults and the (read-only) security summary. The other pages register themselves.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const CONFIRM_WORD = 'ONAYLA'

  const TABS = [
    { id: 'ortam', label: 'Ortam (.env)', href: '#/ayarlar' },
    { id: 'limitler', label: 'Koşu limitleri', href: '#/ayarlar/limitler' },
    { id: 'uretici', label: 'Üretici', href: '#/ayarlar/uretici' },
    { id: 'kurallar', label: 'Kurallar', href: '#/ayarlar/kurallar' },
    { id: 'baglamlar', label: 'Bağlamlar', href: '#/ayarlar/baglamlar' },
    { id: 'kancalar', label: 'Kancalar', href: '#/ayarlar/kancalar' },
    { id: 'mcp', label: 'MCP kataloğu', href: '#/ayarlar/mcp' },
    { id: 'guvenlik', label: 'Güvenlik', href: '#/ayarlar/guvenlik' },
    { id: 'kisisel', label: 'Kişiselleştirme', href: '#/ayarlar/kisisellestirme' },
  ]
  const PROCESS_LABEL = { api: "ajan API'si", panel: 'bu panel' }

  /** The tab bar shared by every settings page. */
  const tabs = (active) => ui.tabs(TABS, active, (id) => P.go(TABS.find((t) => t.id === id).href))

  const lockedPage = (active, text) => ({
    node: el('div', { className: 'content-inner' }, ui.pageHeader({ title: 'Ayarlar' }), tabs(active), ui.card({}, el('div', { className: 'locked' }, ui.empty({ icon: 'lock', title: 'Ayarlar kilitli', text, action: ui.button({ label: 'Genel bakışa dön', onClick: () => P.go('#/genel') }) })))),
  })
  const NEEDS_ADMIN = 'Bu sayfa süper kullanıcı gerektirir. `superuser` hesabıyla giriş yapın.'

  /**
   * Shows what will change and, after a typed confirmation, saves it with a single-use ticket.
   * `send(ticket)` performs the request. Resolves with its result, or undefined if the person said no.
   */
  async function confirmedSave({ title, intro, lines, diff, confirmLabel = 'Kaydet', send }) {
    const body = el('div', {}, el('p', { textContent: intro }), lines && lines.length ? el('ul', {}, lines.map((line) => el('li', { textContent: line }))) : null, diff ? ui.code(diff, { dark: true }) : null)
    if (!(await P.dialog({ title, body, confirmLabel, requireText: CONFIRM_WORD, danger: true }))) return undefined
    const { ticket } = await P.api('POST', '/api/project-settings/ticket', {}, { admin: true })
    return send(ticket)
  }

  P.settingsHub = { tabs, lockedPage, confirmedSave, NEEDS_ADMIN, CONFIRM_WORD }

  // ---- limits and generator defaults ----

  const FIELD_LABELS = {
    runs: { title: 'Normal ajan koşusu', note: 'Her ajan koşusu (ve toplu işteki her öğe) için.', fields: { timeoutSeconds: ['Süre sınırı (saniye)', 'Bu süre dolunca koşu başarısız sayılır.'], maxTurns: ['En çok tur', 'Ajanın model ile en çok kaç tur konuşabileceği.'], maxBudgetUsd: ['Koşu başı bütçe (USD)', 'Tek koşunun harcayabileceği üst sınır.'] } },
    orchestrator: { title: 'Orkestratör ajanlar', note: "delegates alanı olan ajanlar; alt ajanları paralel çağırdıkları için sınırları daha yüksektir.", fields: { timeoutSeconds: ['Süre sınırı (saniye)', undefined], maxTurns: ['En çok tur', undefined], maxBudgetUsd: ['Koşu başı bütçe (USD)', undefined] } },
    generator: { title: 'Üretici (yapay zekâ taslakları)', note: 'Yalnızca --allow-ai ile açılan taslak ve yeniden yazma istekleri için.', fields: { draftModel: ['Varsayılan taslak modeli', 'sonnet, opus, haiku ya da tam bir claude-* kimliği.'], draftBudgetUsd: ['İstek başı bütçe (USD)', 'Tek taslak ya da yeniden yazma isteğinin üst sınırı.'] } },
  }

  function settingsForm(snapshot, groups, active) {
    const inputs = {}
    const card = (group) => {
      const meta = FIELD_LABELS[group]
      const rows = Object.entries(meta.fields).map(([name, [label, hint]]) => {
        const range = snapshot.limits[`${group}.${name}`]
        const input = ui.input({ name: `${group}.${name}`, value: String(snapshot.settings[group][name]), spellcheck: false, attrs: { 'aria-label': label } })
        inputs[`${group}.${name}`] = input
        const hints = [hint, range ? `İzin verilen aralık: ${range[0]} – ${range[1]}. Varsayılan: ${snapshot.defaults[group][name]}.` : `Varsayılan: ${snapshot.defaults[group][name]}.`].filter(Boolean).join(' ')
        return ui.field({ label, hint: hints, control: input })
      })
      const restarts = [...new Set([snapshot.restarts[group]].flat())].map((p) => PROCESS_LABEL[p]).join(', ')
      return ui.card({ title: meta.title }, el('p', { className: 'muted', textContent: `${meta.note} Değişiklik için yeniden başlatılır: ${restarts}.` }), el('div', { className: 'form' }, rows))
    }

    const result = el('div')
    const collect = () => {
      const changes = {}
      for (const group of groups) {
        for (const name of Object.keys(FIELD_LABELS[group].fields)) {
          const raw = inputs[`${group}.${name}`].value.trim()
          const value = name === 'draftModel' ? raw : Number(raw)
          if (value !== snapshot.settings[group][name]) changes[group] = { ...changes[group], [name]: raw === '' ? NaN : value }
        }
      }
      return changes
    }
    const save = ui.button({ label: 'Kaydet', variant: 'primary', icon: 'check', onClick: async () => {
      P.clear(result)
      const changes = collect()
      if (Object.keys(changes).length === 0) { result.append(ui.banner('info', 'Değişen bir şey yok.')); return }
      const lines = Object.entries(changes).flatMap(([group, values]) => Object.entries(values).map(([name, value]) => `${group}.${name}: ${snapshot.settings[group][name]} → ${Number.isNaN(value) ? '(geçersiz)' : value}`))
      try {
        const out = await confirmedSave({
          title: 'Ayarları kaydet',
          intro: 'Şu değişiklikler project-settings.json dosyasına yazılacak (dosya git ile izlenir, gizli değer içermez):',
          lines,
          send: (ticket) => P.api('PUT', '/api/project-settings', { ticket, confirm: true, changes }, { admin: true }),
        })
        if (!out) return
        P.toast('Ayarlar kaydedildi.')
        P.go(`#/ayarlar/${active}`)
      } catch (error) {
        result.append(ui.banner('error', error.message))
      }
    } })
    return el('div', { className: 'stack' }, snapshot.problems.length ? ui.banner('warning', ['Dosyada geçersiz değerler var, bunlar için varsayılan uygulanıyor: ', snapshot.problems.join('; ')]) : null, ...groups.map(card), result, el('div', { className: 'btn-row' }, save))
  }

  function settingsPage(active, title, subtitle, groups) {
    return async () => {
      if (!P.isAdmin()) return lockedPage(active, NEEDS_ADMIN)
      const snapshot = await P.api('GET', '/api/project-settings')
      return { node: el('div', { className: 'content-inner' }, ui.pageHeader({ title, subtitle }), tabs(active), settingsForm(snapshot, groups, active)) }
    }
  }

  P.route(/^\/ayarlar\/limitler$/, settingsPage('limitler', 'Koşu limitleri', 'Ajan koşularının süre, tur ve bütçe sınırları. Sert üst sınırlar kodda sabittir; bu dosya onları aşamaz.', ['runs', 'orchestrator']))
  P.route(/^\/ayarlar\/uretici$/, settingsPage('uretici', 'Üretici', 'Panelden yapay zekâ ile taslak ve yeniden yazma için varsayılanlar.', ['generator']))

  // ---- security summary (read-only) ----

  P.route(/^\/ayarlar\/guvenlik$/, async () => {
    const [s, policy] = await Promise.all([P.api('GET', '/api/project/security'), P.api('GET', '/api/project/security-doc')])
    const meta = P.state.meta
    const flag = (on, label) => [label, on ? ui.chip('Açık', 'warning') : ui.chip('Kapalı', 'success')]
    return {
      node: el('div', { className: 'content-inner' },
        ui.pageHeader({ title: 'Güvenlik', subtitle: 'Ayarlardan değiştirilemeyen korumalar ve bu panelin hangi riskli özellikleri açık olduğu.' }),
        tabs('guvenlik'),
        ui.card({ title: 'Bu panel şu an' }, ui.kv([
          flag(meta.shellEnabled, 'Gerçek kabuk (--shell)'),
          flag(meta.installEnabled, 'Paket güncelleme (--install)'),
          flag(meta.aiEnabled, 'Yapay zekâ özellikleri, ücretli (--ai)'),
          flag(meta.configEditEnabled, 'Kanca ve MCP düzenleme (--config)'),
          flag(meta.teamsEnabled, 'Takım planlama ve çalıştırma, ücretli (--teams)'),
          flag(meta.modelsSyncEnabled, 'Model listesini Anthropic\'ten sorgulama, ağ kullanır (--models-sync)'),
        ]), el('p', { className: 'muted', textContent: 'Bunlar yalnızca paneli başlatırken ./start-panel.sh bayraklarıyla açılır; sayfadan açılamaz.' })),
        ui.card({ title: 'Ajan koşularında her zaman' }, ui.kv([
          ['Kullanabildikleri araçlar', ui.chips(s.runTools)],
          ['Hiçbir zaman kullanamayacakları', ui.chips(s.deniedTools, () => 'error')],
          ['Alt ajanların araçları', ui.chips(s.subagentTools)],
          ['Alt ajan tur sınırı', String(s.subagentMaxTurns)],
        ]), el('p', { className: 'muted', textContent: 'Ajan dosyası ne beyan ederse etsin sunucu bunları uygular. Ayarlar yalnızca ne kadar kullanılabileceğini (süre, tur, bütçe) değiştirir.' })),
        ui.card({ title: 'SECURITY.md' }, policy.content === undefined ? el('p', { className: 'muted', textContent: 'Depoda SECURITY.md bulunamadı.' }) : ui.code(policy.content), el('p', { className: 'muted', textContent: 'Salt okunur. Dosyayı depoda düzenleyin.' })),
        ui.card({ title: 'Sert üst sınırlar' }, ui.kv(Object.entries(s.limits).map(([key, [min, max]]) => [key, `${min} – ${max}`]))),
      ),
    }
  })
})()
