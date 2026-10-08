'use strict'

// npm dependencies: what is installed, what is outdated, known vulnerabilities, and (opt-in) updates.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const START_COMMAND = 'npm run sdk:manage -- --allow-install'
  const adminOk = () => Boolean(P.state.adminKey)

  function summary(deps, check) {
    const outdated = check ? Object.keys(check.outdated).length : null
    const audit = check?.audit
    const sev = audit && audit.total > 0 ? el('div', { className: 'sev' }, ['critical', 'high', 'moderate', 'low'].filter((k) => audit[k] > 0).map((k) => ui.chip(`${audit[k]} ${k}`, k === 'low' ? 'warning' : 'error'))) : null
    return el(
      'div',
      { className: 'grid cols-3' },
      el('div', { className: 'card stat' }, el('div', { className: 'stat-label' }, P.icon('package'), 'Paketler'), el('div', { className: 'stat-value', textContent: String(deps.length) }), el('div', { className: 'stat-note', textContent: `${deps.filter((d) => d.kind === 'runtime').length} çalışma zamanı, ${deps.filter((d) => d.kind === 'dev').length} geliştirme` })),
      el('div', { className: 'card stat' }, el('div', { className: 'stat-label' }, P.icon('refresh'), 'Güncel olmayan'), el('div', { className: 'stat-value', textContent: outdated === null ? '—' : String(outdated) }), el('div', { className: 'stat-note', textContent: check ? `Son denetim: ${P.format.ago(Date.parse(check.checkedAt))}` : 'Henüz denetlenmedi' })),
      el('div', { className: 'card stat' }, el('div', { className: 'stat-label' }, P.icon('shield'), 'Güvenlik açığı'), el('div', { className: 'stat-value', textContent: audit ? String(audit.total) : '—' }), sev || el('div', { className: 'stat-note', textContent: audit ? 'Bilinen açık yok' : 'Henüz denetlenmedi' })),
    )
  }

  function versionCells(dep, check, installEnabled, onUpdate) {
    const entry = check?.outdated[dep.name]
    const latest = !check ? el('span', { className: 'muted', textContent: '—' }) : !entry ? ui.chip('güncel', 'success') : el('div', { className: 'chip-list' }, entry.wanted !== entry.current ? ui.chip(`aralıkta: ${entry.wanted}`, 'warning') : null, entry.latest !== entry.wanted ? ui.chip(`en yeni: ${entry.latest}`, 'info') : null)
    const canUpdate = installEnabled && adminOk() && entry && entry.wanted !== entry.current
    const action = canUpdate
      ? ui.button({ label: 'Güncelle', small: true, icon: 'download', onClick: () => onUpdate(dep, entry) })
      : entry && entry.latest !== entry.current
        ? ui.iconButton({ icon: 'copy', label: `Komutu kopyala: npm install ${dep.name}@latest`, onClick: async () => { try { await navigator.clipboard.writeText(`npm install ${dep.name}@latest`); P.toast('Komut kopyalandı.') } catch { P.toast('Kopyalanamadı.', { kind: 'error' }) } } })
        : null
    return { latest, action }
  }

  function table(deps, check, installEnabled, onUpdate) {
    return ui.table({
      columns: [
        { label: 'Paket', render: (d) => el('div', {}, el('div', { className: 'cell-title', textContent: d.name }), el('div', { className: 'cell-sub', textContent: d.purpose || '' })) },
        { label: 'Tür', render: (d) => ui.chip(d.kind === 'runtime' ? 'çalışma zamanı' : 'geliştirme', d.kind === 'runtime' ? 'info' : 'neutral') },
        { label: 'İstenen aralık', render: (d) => el('code', { textContent: d.range }) },
        { label: 'Kurulu', render: (d) => (d.installed ? el('code', { textContent: d.installed }) : ui.chip('kurulu değil', 'error')) },
        { label: 'Durum', render: (d) => versionCells(d, check, installEnabled, onUpdate).latest },
        { label: '', className: 'nowrap', render: (d) => versionCells(d, check, installEnabled, onUpdate).action },
      ],
      rows: deps,
    })
  }

  function jobCard(job) {
    const kind = job.status === 'running' ? 'info' : job.status === 'succeeded' ? 'success' : 'error'
    return ui.card(
      { title: job.title, actions: ui.chip(job.status === 'running' ? 'Çalışıyor' : job.status === 'succeeded' ? 'Başarılı' : 'Başarısız', kind) },
      el('div', { className: 'job-steps' }, job.steps.map((s) => ui.chip(s.label, s.status === 'succeeded' ? 'success' : s.status === 'failed' ? 'error' : s.status === 'running' ? 'info' : 'neutral'))),
      ui.code(job.output.slice(-60).join('\n') || '…', { dark: true }),
    )
  }

  P.route(/^\/bagimliliklar$/, async () => {
    let data = await P.api('GET', '/api/deps')
    const jobHolder = el('div')
    const body = el('div', { className: 'stack' })
    let timer = null
    let checking = false

    const draw = () => {
      P.clear(body)
      body.append(summary(data.deps, data.lastCheck), ...(data.lastCheck?.problems.length ? [ui.banner('warning', [el('strong', { textContent: 'Denetim tamamlanamadı: ' }), data.lastCheck.problems.join(' · ')])] : []), el('section', { className: 'card' }, table(data.deps, data.lastCheck, data.installEnabled, update)))
    }

    const watch = async (job) => {
      P.clear(jobHolder)
      jobHolder.append(jobCard(job))
      if (job.status !== 'running') return finished(job)
      timer = setTimeout(async () => {
        try {
          await watch(await P.api('GET', `/api/jobs/${job.id}`, undefined, { admin: true }))
        } catch (error) {
          P.toast(error.message, { kind: 'error' })
        }
      }, 1000)
    }

    const finished = async (job) => {
      P.toast(job.status === 'succeeded' ? `${job.title}: başarılı.` : `${job.title}: başarısız.`, { kind: job.status === 'succeeded' ? 'info' : 'error' })
      data = await P.api('GET', '/api/deps')
      draw()
    }

    async function update(dep, entry) {
      const ok = await P.dialog({ title: `${dep.name} paketini güncelle`, body: `${dep.installed} → ${entry.wanted} (package.json aralığı içinde). npm update, betikleri çalıştırmadan (--ignore-scripts) uygulanır. Sonra tip denetimi ve testleri çalıştırmanız önerilir. Geri almak için: git checkout -- package.json package-lock.json && npm ci`, confirmLabel: 'Güncelle' })
      if (!ok) return
      try {
        watch(await P.api('POST', '/api/deps/update', { confirm: true, name: dep.name }, { admin: true }))
      } catch (error) {
        P.toast(error.message, { kind: 'error' })
      }
    }

    const check = ui.button({ label: 'Güncellemeleri denetle', icon: 'refresh', variant: 'primary', onClick: async () => {
      if (checking) return
      checking = true
      check.disabled = true
      check.lastChild.textContent = 'Denetleniyor…'
      try {
        data = { ...data, lastCheck: await P.api('POST', '/api/deps/check') }
        draw()
      } catch (error) {
        P.toast(error.message, { kind: 'error' })
      }
      checking = false
      check.disabled = false
      check.lastChild.textContent = 'Güncellemeleri denetle'
    } })
    const verify = data.installEnabled
      ? ui.button({ label: 'Tip denetimi ve testleri çalıştır', icon: 'check', disabled: !adminOk(), onClick: async () => {
          if (!(await P.dialog({ title: 'Tip denetimi ve testler', body: 'npm run sdk:typecheck ve npm run sdk:test sırayla çalışır (birkaç dakika sürebilir).', confirmLabel: 'Çalıştır' }))) return
          try { watch(await P.api('POST', '/api/deps/verify', { confirm: true }, { admin: true })) } catch (error) { P.toast(error.message, { kind: 'error' }) }
        } })
      : null

    draw()
    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'Bağımlılıklar', subtitle: 'package.json içindeki npm paketleri, kurulu sürümleri, güncellemeler ve güvenlik açıkları.', actions: [check, verify] }),
      data.installEnabled
        ? ui.banner('info', 'Paket güncelleme açık: "Güncelle" düğmesi yalnızca package.json aralığı içinde ve betik çalıştırmadan günceller.')
        : ui.banner('info', ['Paket güncelleme kapalı; bu sayfa yalnızca görüntüler. Açmak için paneli şu komutla başlatın:', ui.copyLine(START_COMMAND)]),
      body,
      jobHolder,
    )
    return { node, cleanup: () => clearTimeout(timer) }
  })
})()
