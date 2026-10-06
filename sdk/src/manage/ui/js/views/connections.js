'use strict'

// Connections: the agent API process, the MCP bridge registration, the Claude Code plugin copy and git.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const needsKey = 'Yönetici anahtarı yok. Terminalde yazılan adresin tamamını (…&admin=…) açın.'
  const adminOk = () => Boolean(P.state.adminKey)

  async function confirmed(options, action, done) {
    if (!(await P.dialog(options))) return
    try {
      const result = await action()
      done?.(result)
    } catch (error) {
      P.toast(error.message, { kind: 'error' })
    }
  }

  /** The API logs JSON lines; show them as readable text. */
  function logLine(line) {
    try {
      const entry = JSON.parse(line)
      const time = entry.timestamp ? String(entry.timestamp).slice(11, 19) : ''
      if (entry.message === 'request') return `${time}  ${entry.method} ${entry.path} → ${entry.status} (${entry.durationMs} ms)`
      const { timestamp: _t, level, message, ...rest } = entry
      const extra = Object.entries(rest).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' ')
      return `${time}  ${String(level).toUpperCase()}  ${message}${extra ? `  ${extra}` : ''}`
    } catch {
      return line
    }
  }

  // ---- agent API ----

  function processFacts(api) {
    const proc = api.process
    return [
      ['Adres', el('code', { textContent: api.url })],
      ['Süreç', api.managed ? 'Panel başlattı' : api.external ? 'Panel dışında başlatılmış' : proc.state === 'exited' ? `Durdu (çıkış kodu ${proc.exitCode ?? '—'})` : 'Çalışmıyor'],
      api.managed ? ['PID', el('code', { textContent: String(proc.pid) })] : null,
      api.managed && proc.startedAt ? ['Çalışma süresi', P.format.duration(Date.now() - proc.startedAt)] : null,
    ]
  }

  function apiCard(api, reload, stopLogs) {
    const logs = el('div')
    let logTimer = null
    const showLogs = async () => {
      try {
        const { lines } = await P.api('GET', '/api/service/api/logs', undefined, { admin: true })
        P.clear(logs)
        logs.append(lines.length ? ui.code(lines.map(logLine).join('\n'), { dark: true }) : el('p', { className: 'muted', textContent: 'Henüz günlük yok (ya da süreci panel başlatmadı).' }))
      } catch (error) {
        P.clear(logs)
        logs.append(ui.banner('error', error.message))
      }
    }
    const logButton = ui.button({ label: 'Günlükleri göster', icon: 'terminal', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => {
      if (logTimer) { clearInterval(logTimer); logTimer = null; P.clear(logs); logButton.lastChild.textContent = 'Günlükleri göster'; return }
      logButton.lastChild.textContent = 'Günlükleri gizle'
      showLogs()
      logTimer = setInterval(showLogs, 3000)
    } })
    stopLogs.push(() => clearInterval(logTimer))

    const act = (name, body) => async () => {
      await P.api('POST', `/api/service/api/${name}`, body, { admin: true })
      window.dispatchEvent(new Event('panel:service-changed'))
      reload()
    }
    const start = ui.button({ label: 'Başlat', icon: 'play', variant: 'primary', disabled: !adminOk() || api.healthy, title: adminOk() ? '' : needsKey, onClick: () => confirmed({ title: "Ajan API'sini başlat", body: "Panel, ajan API'sini bu bilgisayarda yeni bir süreç olarak başlatır. Ayarları .env dosyasından okur.", confirmLabel: 'Başlat' }, act('start', {}), () => P.toast("Ajan API'si başlatıldı.")) })
    const stop = ui.button({ label: 'Durdur', icon: 'stop', variant: 'danger', disabled: !adminOk() || !api.managed, title: !adminOk() ? needsKey : !api.managed ? 'Yalnızca panelin başlattığı süreç durdurulabilir.' : '', onClick: () => confirmed({ title: "Ajan API'sini durdur", body: 'Çalışan ajanlar da durur ve bellekteki çalışma geçmişi silinir.', confirmLabel: 'Durdur', danger: true }, act('stop', { confirm: true }), () => P.toast("Ajan API'si durduruldu.")) })
    const restart = ui.button({ label: 'Yeniden başlat', icon: 'restart', disabled: !adminOk() || (!api.managed && api.healthy), title: !adminOk() ? needsKey : '', onClick: () => confirmed({ title: "Ajan API'sini yeniden başlat", body: 'Çalışan ajanlar durur ve bellekteki çalışma geçmişi silinir. Yeni .env ayarları okunur.', confirmLabel: 'Yeniden başlat', danger: true }, act('restart', { confirm: true }), () => P.toast("Ajan API'si yeniden başlatıldı.")) })

    return ui.card(
      { title: "Ajan API'si", actions: api.healthy ? ui.chip('Çalışıyor', 'success') : ui.chip('Durdu', 'error') },
      api.external ? ui.banner('info', "Bu API panel dışında (örneğin bir terminalde) başlatılmış. Panel onu durdurmaz; durdurmak için başlatan terminalde Ctrl+C kullanın.") : null,
      ui.kv(processFacts(api)),
      el('div', { className: 'btn-row', dataset: { gap: 'top' } }, start, stop, restart, logButton),
      logs,
    )
  }

  // ---- MCP bridge ----

  function mcpBody(mcp, reload) {
    if (!mcp.available) return [ui.banner('warning', `Claude Code komutu bulunamadı (${mcp.detail || 'claude'}). MCP kaydı için Claude Code kurulu olmalı.`)]
    const state = mcp.registered ? (mcp.connected ? ui.chip('Kayıtlı ve bağlı', 'success') : ui.chip('Kayıtlı, bağlanamıyor', 'error')) : ui.chip('Kayıtlı değil', 'neutral')
    const register = ui.button({ label: mcp.registered ? 'Yeniden kaydet' : 'Kaydet', icon: 'add', variant: 'primary', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed({ title: 'MCP köprüsünü kaydet', body: 'Kullanıcı düzeyindeki Claude Code yapılandırmasına (~/.claude.json) "local-agents" adlı bir MCP sunucusu eklenir. Bu depodaki ajanlar tüm projelerinizden araç olarak çağrılabilir olur.', confirmLabel: 'Kaydet' }, () => P.api('POST', '/api/mcp/register', { confirm: true }, { admin: true }), () => { P.toast('MCP köprüsü kaydedildi. Açık Claude Code oturumlarını yeniden başlatın.'); reload() }) })
    const remove = ui.button({ label: 'Kaydı kaldır', icon: 'close', variant: 'danger', disabled: !adminOk() || !mcp.registered, title: adminOk() ? '' : needsKey, onClick: () => confirmed({ title: 'MCP kaydını kaldır', body: '"local-agents" kaydı kullanıcı yapılandırmasından silinir.', confirmLabel: 'Kaldır', danger: true }, () => P.api('POST', '/api/mcp/remove', { confirm: true }, { admin: true }), () => { P.toast('MCP kaydı kaldırıldı.'); reload() }) })
    return [
      mcp.pathMismatch ? ui.banner('warning', 'Kayıt başka bir klasörü gösteriyor. "Yeniden kaydet" ile bu depoya yönlendirin.') : null,
      el('div', { className: 'chip-list' }, state),
      ui.kv([['Ad', el('code', { textContent: 'local-agents' })], ['Kapsam', 'Kullanıcı (tüm projeler)'], ['Komut', mcp.detail ? el('code', { textContent: `npm ${mcp.detail}` }) : null]]),
      el('p', { className: 'muted', textContent: "Köprü, ajan API'si çalışırken kullanılabilir. Ajanlar yalnızca bu depoyu görür; görev metninde gereken her şeyi verin." }),
      el('div', { className: 'btn-row' }, register, remove),
    ]
  }

  // ---- plugin and git ----

  function pluginCard(plugin, repo) {
    const state = !plugin.installed ? ui.chip('Kurulu değil', 'neutral') : plugin.outdated ? ui.chip('Eski', 'warning') : ui.chip('Güncel', 'success')
    return ui.card(
      { title: 'Claude Code eklentisi', actions: state },
      ui.kv([
        ['Kurulu kopya', plugin.installedCommit ? el('code', { textContent: plugin.installedCommit }) : null],
        ['Kurulum zamanı', plugin.installedAt ? P.format.dateTime(plugin.installedAt) : null],
        ['Bu depodaki commit', repo.head ? el('code', { textContent: repo.head }) : null],
      ]),
      el('p', { className: 'muted', textContent: plugin.outdated ? 'Kurulu kopya bir anlık görüntüdür. Yeni ajan, skill ve komutların diğer oturumlarda görünmesi için Claude Code içinde eklentiyi güncelleyin (/plugin) ve oturumu yeniden başlatın.' : 'Kurulu kopya bu depodaki commit ile aynı.' }),
    )
  }

  function gitCard(repo) {
    const sync = repo.ahead === undefined ? null : `${repo.ahead} önde, ${repo.behind} geride`
    return ui.card(
      { title: 'Git', actions: repo.changedFiles ? ui.chip(`${repo.changedFiles} değişmiş dosya`, 'warning') : ui.chip('Temiz', 'success') },
      ui.kv([
        ['Dal', repo.branch ? el('code', { textContent: repo.branch }) : null],
        ['Son commit', repo.head ? el('code', { textContent: repo.head }) : null],
        ['Uzak depo', repo.remote],
        ['Uzak ile fark', sync],
      ]),
    )
  }

  P.route(/^\/baglantilar$/, async () => {
    const stopLogs = []
    const [api, repoInfo] = await Promise.all([P.api('GET', '/api/service/api'), P.api('GET', '/api/repo')])
    const mcpHolder = el('div', { className: 'stack' }, ui.skeleton(3))
    const reload = () => P.go('#/baglantilar')
    const mcpCard = ui.card({ title: 'MCP köprüsü' }, mcpHolder)

    P.api('GET', '/api/mcp').then(
      (mcp) => { P.clear(mcpHolder); mcpHolder.append(...mcpBody(mcp, reload).filter(Boolean)) },
      (error) => { P.clear(mcpHolder); mcpHolder.append(ui.banner('error', error.message)) },
    )

    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'Bağlantılar', subtitle: 'Ajan API\'si, MCP köprüsü, Claude Code eklentisi ve git durumu.', actions: ui.button({ label: 'Yenile', icon: 'refresh', onClick: reload }) }),
      adminOk() ? null : ui.banner('info', `${needsKey} Durum görüntülenebilir, işlemler kapalıdır.`),
      el('div', { className: 'grid cols-2' }, apiCard(api, reload, stopLogs), mcpCard),
      el('div', { className: 'grid cols-2' }, pluginCard(repoInfo.plugin, repoInfo.repo), gitCard(repoInfo.repo)),
    )
    return { node, cleanup: () => stopLogs.forEach((stop) => stop()) }
  })
})()
