'use strict'

;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const statCard = (icon, label, value, note, href) =>
    el('a', { className: 'card stat', href }, el('div', { className: 'stat-label' }, P.icon(icon, 20), label), el('div', { className: 'stat-value', textContent: String(value) }), el('div', { className: 'stat-note', textContent: note }))

  function alerts(list) {
    if (list.length === 0) return null
    return el('div', { className: 'alerts' }, list.map((alert) => ui.banner(alert.level, alert.message, ui.button({ label: 'Görüntüle', variant: 'text', small: true, onClick: () => P.go(alert.link) }))))
  }

  function apiCard(api) {
    const state = api.healthy ? ui.chip('Çalışıyor', 'success') : ui.chip('Durdu', 'error')
    const origin = api.managed ? 'Panel başlattı' : api.external ? 'Panel dışında başlatılmış' : '—'
    return ui.card(
      { title: "Ajan API'si", actions: state },
      ui.kv([
        ['Adres', el('code', { textContent: api.url })],
        ['Süreç', origin],
        ['Çalışma süresi', api.managed && api.process.startedAt ? P.format.duration(Date.now() - api.process.startedAt) : null],
      ]),
      el('div', { className: 'btn-row' }, ui.button({ label: 'Bağlantıları yönet', icon: 'link', onClick: () => P.go('#/baglantilar') })),
    )
  }

  function repoCard(overview) {
    const { repo, plugin } = overview
    const sync = repo.ahead === undefined ? null : `${repo.ahead} önde, ${repo.behind} geride`
    return ui.card(
      { title: 'Depo', actions: repo.changedFiles ? ui.chip(`${repo.changedFiles} değişmiş dosya`, 'warning') : ui.chip('Temiz', 'success') },
      ui.kv([
        ['Dal', repo.branch ? el('code', { textContent: repo.branch }) : null],
        ['Son commit', repo.head ? el('code', { textContent: repo.head }) : null],
        ['Uzak depo', repo.remote],
        ['Uzak ile fark', sync],
        ['Eklenti kopyası', plugin.installed ? el('span', {}, el('code', { textContent: plugin.installedCommit || '?' }), ' ', plugin.outdated ? ui.chip('eski', 'warning') : ui.chip('güncel', 'success')) : 'Kurulu değil'],
      ]),
    )
  }

  function runsCard(runs, enabled) {
    if (!enabled) return ui.card({ title: 'Son çalışmalar' }, ui.empty({ icon: 'runs', title: 'Çalıştırma kapalı', text: '.env içinde AGENT_API_TOKEN ayarlanınca ajan çalıştırabilirsiniz.', action: ui.button({ label: 'Ayarlara git', onClick: () => P.go('#/ayarlar') }) }))
    if (runs === null) return ui.card({ title: 'Son çalışmalar' }, ui.empty({ icon: 'runs', title: "Ajan API'sine ulaşılamadı", text: "Çalışmaları görmek için ajan API'sini başlatın.", action: ui.button({ label: 'Bağlantılar', onClick: () => P.go('#/baglantilar') }) }))
    const table = ui.table({
      columns: [
        { label: 'Çalışma', render: (r) => el('span', { className: 'run-row-id', textContent: r.id.slice(0, 8) }) },
        { label: 'Ajan', render: (r) => r.agent },
        { label: 'Durum', render: (r) => ui.statusChip(r.status) },
        { label: 'Görev', render: (r) => el('div', { className: 'clamp', textContent: r.task }) },
        { label: 'Ne zaman', className: 'nowrap', render: (r) => P.format.ago(r.createdAt) },
      ],
      rows: runs.slice(0, 6),
      onRow: (r) => P.go(`#/calismalar/${r.id}`),
      empty: ui.empty({ icon: 'runs', title: 'Henüz çalışma yok', text: 'Bir ajanı çalıştırdığınızda burada görünür.', action: ui.button({ label: 'Ajan çalıştır', variant: 'primary', icon: 'play', onClick: () => P.go('#/calismalar/yeni') }) }),
    })
    return ui.card({ title: 'Son çalışmalar', actions: ui.button({ label: 'Tümü', variant: 'text', small: true, onClick: () => P.go('#/calismalar') }), flush: true }, table)
  }

  function quickCard() {
    return ui.card(
      { title: 'Hızlı eylemler' },
      el(
        'div',
        { className: 'quick' },
        ui.button({ label: 'Yeni ajan oluştur', icon: 'add', onClick: () => P.go('#/ajanlar/yeni') }),
        ui.button({ label: 'Ajan çalıştır', icon: 'play', onClick: () => P.go('#/calismalar/yeni') }),
        ui.button({ label: 'Terminali aç', icon: 'terminal', onClick: () => P.dock.openTerminal() }),
        P.state.meta.shellEnabled ? ui.button({ label: 'Kabuğu aç', icon: 'terminal', onClick: () => P.dock.openShell() }) : null,
      ),
    )
  }

  function depsCard(check) {
    const body = check
      ? ui.kv([
          ['Güncel olmayan', `${Object.keys(check.outdated).length} paket`],
          ['Güvenlik açığı', check.audit ? (check.audit.total === 0 ? ui.chip('Yok', 'success') : ui.chip(`${check.audit.total} açık`, 'error')) : '—'],
          ['Son denetim', P.format.ago(Date.parse(check.checkedAt))],
        ])
      : el('p', { className: 'muted', textContent: 'Henüz denetlenmedi. Bağımlılıklar sayfasından güncellemeleri ve güvenlik açıklarını denetleyin.' })
    return ui.card({ title: 'Bağımlılıklar' }, body, el('div', { className: 'btn-row' }, ui.button({ label: 'Bağımlılıklara git', icon: 'package', onClick: () => P.go('#/bagimliliklar') })))
  }

  P.route(/^\/genel$/, async () => {
    const [overview, runs] = await Promise.all([
      P.api('GET', '/api/overview'),
      P.state.meta.runsEnabled ? P.api('GET', '/api/runs').catch(() => null) : Promise.resolve([]),
    ])
    const header = ui.pageHeader({
      title: 'Genel Bakış',
      subtitle: 'Bu depodaki ajanlar, skiller ve komutlar ile yerel servislerin durumu.',
      actions: ui.button({ label: 'Yenile', icon: 'refresh', onClick: () => P.go('#/genel') }),
    })
    const node = el(
      'div',
      { className: 'content-inner' },
      header,
      alerts(overview.alerts),
      el(
        'div',
        { className: 'grid cols-4' },
        statCard('agent', 'Ajanlar', overview.counts.agent, 'agents/ klasörü', '#/ajanlar'),
        statCard('skill', 'Skiller', overview.counts.skill, 'skills/ klasörü', '#/skiller'),
        statCard('command', 'Komutlar', overview.counts.command, 'commands/ klasörü', '#/komutlar'),
        statCard('runs', 'Çalışmalar', runs === null ? '—' : runs.length, runs === null ? "API'ye ulaşılamadı" : 'API belleğinde', '#/calismalar'),
      ),
      el('div', { className: 'grid cols-2', dataset: { gap: 'top' } }, apiCard(overview.api), repoCard(overview)),
      runsCard(runs, overview.runsEnabled),
      el('div', { className: 'grid cols-2' }, quickCard(), depsCard(overview.check)),
    )
    return { node }
  })
})()
