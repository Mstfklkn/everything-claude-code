'use strict'

// Graphify: the standalone graphify-web view (served from its own folder) inside the panel. Everyone with the
// panel token can read the graphs. Generating a graph (`graphify update`, code only) needs --allow-graphify, the
// administrator key and a confirmation; the server checks all three, this page only hides what would be refused.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const POLL_MS = 2500
  const VIEW_URL = '/graphify-web/js/graph-web.js'
  const STYLE_URL = '/graphify-web/css/app.css'
  const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/

  // The browser loads the embedded view as an ES module. A seam, so a test page (jsdom cannot import) can supply it.
  P.importModule = (url) => import(url)

  const busy = (activity) => activity && activity.state === 'running'

  const addStyle = () => {
    if (document.querySelector(`link[href="${STYLE_URL}"]`)) return
    document.head.append(el('link', { rel: 'stylesheet', href: STYLE_URL }))
  }

  /** The five calls the embedded view makes, answered by the panel's own API for one graph. */
  const apiFor = (id) => {
    const base = `/api/graphify/${id}`
    const get = (suffix) => P.api('GET', `${base}/${suffix}`)
    const q = (value) => encodeURIComponent(value)
    return {
      summary: () => get('summary'),
      graph: (limit) => get(`graph?limit=${limit}`),
      search: (text) => get(`search?q=${q(text)}`),
      node: (nodeId) => get(`node?id=${q(nodeId)}`),
      path: (from, to) => get(`path?from=${q(from)}&to=${q(to)}`),
      report: async () => (await get('report')).text,
    }
  }

  const activityCard = (activity) => {
    if (!activity || activity.state === 'idle') return null
    const status = busy(activity) ? ui.chip('Çalışıyor', 'info') : activity.exitCode === 0 ? ui.chip('Bitti', 'success') : ui.chip(`Çıkış kodu ${activity.exitCode ?? '—'}`, 'error')
    return ui.card({ title: `Grafik üretimi: ${activity.name} (${activity.source})`, actions: status },
      activity.lines.length > 0 ? ui.code(activity.lines.join('\n')) : el('p', { className: 'muted', textContent: 'Henüz çıktı yok.' }))
  }

  async function generateDialog(allowed) {
    const source = ui.input({ name: 'source', placeholder: allowed[0] || 'sdk/src', value: allowed[0] || '' })
    const name = ui.input({ name: 'name', placeholder: 'sdk' })
    const body = el('div', { className: 'stack' },
      ui.banner('info', 'Yalnızca kod analizi yapılır: model, ağ ve anahtar kullanılmaz. Sonuç git_repo/graphify-out-<ad> klasörüne yazılır; aynı ada yeniden üretmek eskisinin yerine geçer.'),
      ui.field({ label: 'Kaynak klasör', control: source, hint: allowed.length > 0 ? `İzinli klasörler (ve altları): ${allowed.join(', ')}` : 'İzinli klasör yok; önce "Erişilebilir klasörler" kartından ekleyin.' }),
      ui.field({ label: 'Grafik adı', control: name, hint: 'Küçük harf, rakam ve tire.' }))
    if (!(await P.dialog({ title: 'Grafik üret', body, confirmLabel: 'Üret' }))) return false
    if (!NAME.test(name.value)) throw new Error('Grafik adı küçük harf, rakam ve tireden oluşmalı.')
    await P.api('POST', '/api/graphify/generate', { source: source.value, name: name.value, confirm: true }, { admin: true })
    return true
  }

  /** One folder per line; the server checks each one (inside the repository, not .git or node_modules) and refuses the whole list otherwise. */
  async function foldersDialog(folders) {
    const lines = ui.textarea({ name: 'folders', rows: 8, value: folders.allowed.join('\n'), placeholder: 'sdk\nagents' })
    const body = el('div', { className: 'stack' },
      ui.banner('warning', 'Graphify yalnızca bu klasörleri ve altlarını analiz edebilir. Çıkan grafikteki dosya ve sembol adlarını panel anahtarı olan herkes okuyabilir; gizli dosya içeren klasörleri eklemeyin.'),
      ui.field({ label: 'İzinli klasörler (her satıra bir klasör, depoya göre)', control: lines, hint: folders.suggestions.length > 0 ? `Eklenebilecek: ${folders.suggestions.join(', ')}` : 'Eklenebilecek başka üst klasör yok.' }))
    if (!(await P.dialog({ title: 'Erişilebilir klasörler', body, confirmLabel: 'Kaydet' }))) return false
    const list = lines.value.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    await P.api('POST', '/api/graphify/folders', { folders: list, confirm: true }, { admin: true })
    return true
  }

  const foldersCard = (folders, writable, onEdit) =>
    ui.card({ title: 'Erişilebilir klasörler', actions: ui.button({ label: 'Klasörleri düzenle', icon: 'edit', disabled: !writable, onClick: onEdit }) },
      folders.allowed.length > 0
        ? el('div', {}, ui.chips(folders.allowed))
        : el('p', { className: 'muted', textContent: 'İzinli klasör yok; Graphify hiçbir klasörü analiz edemez.' }))

  async function cancelRun() {
    if (!(await P.dialog({ title: 'İptal et', body: 'Çalışan Graphify komutu durdurulur.', confirmLabel: 'İptal et', danger: true }))) return false
    await P.api('POST', '/api/graphify/cancel', { confirm: true }, { admin: true })
    return true
  }

  const guarded = async (action, after, done = 'Başlatıldı.') => {
    if (!P.state.adminKey) return P.toast('Bu işlem yönetici anahtarı gerektirir. Terminalde yazılan adresin tamamını açın.', { kind: 'error' })
    try {
      if (await action()) {
        P.toast(done)
        after()
      }
    } catch (error) {
      P.toast(error.message, { kind: 'error' })
    }
  }

  const notices = (info) => [
    info.webAvailable ? null : ui.banner('error', 'graphify-web klasörü bulunamadı (git_repo/graphify-web); görünüm yüklenemez.'),
    info.writable ? null : ui.banner('info', 'Grafik üretimi kapalı; mevcut grafikleri yalnızca okuyabilirsiniz. Açmak için paneli ./start-panel.sh --graphify ile başlatın.'),
  ]

  P.route(/^\/graphify(?:\/((?:out|ornek)-[a-z0-9-]+))?$/, async ({ match }) => {
    const top = el('div', { className: 'stack' })
    const stage = el('div', { className: 'graphify-stage' })
    let timer = null
    let mounted = null
    let shownKey = null
    let seq = 0
    let disposed = false

    const showGraph = async (info, id) => {
      // Remounts when another graph is picked or the same one was regenerated (its file time changed).
      const entry = info.graphs.find((g) => g.id === id)
      const key = `${id}:${entry ? entry.updatedAt : ''}`
      if (shownKey === key) return
      shownKey = key
      const mine = ++seq
      mounted?.destroy()
      mounted = null
      P.clear(stage)
      if (!id || !info.webAvailable) return
      try {
        addStyle()
        const view = await P.importModule(VIEW_URL)
        const instance = await view.mount(stage, { api: apiFor(id) })
        // A newer call, or leaving the page, may have happened while this one was loading.
        if (mine !== seq || disposed) instance.destroy()
        else mounted = instance
      } catch (error) {
        stage.append(ui.banner('error', `Görünüm yüklenemedi: ${error.message}`))
      }
    }

    const load = async () => {
      if (disposed) return
      const [info, folders] = await Promise.all([P.api('GET', '/api/graphify'), P.api('GET', '/api/graphify/folders')])
      const activity = P.state.adminKey ? await P.api('GET', '/api/graphify/activity', undefined, { admin: true }).catch(() => null) : null
      const id = match[1] || (info.graphs.find((g) => g.kind === 'generated') || info.graphs[0] || {}).id
      const picker = ui.select(info.graphs.map((g) => ({ value: g.id, label: `${g.label} (${g.kind === 'example' ? 'örnek' : 'üretilmiş'})` })), { value: id || '', onchange: (event) => P.go(`#/graphify/${event.target.value}`) })
      picker.disabled = info.graphs.length === 0
      P.clear(top)
      top.append(
        ...notices(info),
        activityCard(activity),
        foldersCard(folders, info.writable, () => guarded(() => foldersDialog(folders), poll, 'Kaydedildi.')),
        el('div', { className: 'graphify-pick' }, picker,
          ui.button({ label: 'Grafik üret', icon: 'play', variant: 'primary', disabled: !info.writable || busy(activity), onClick: () => guarded(() => generateDialog(folders.allowed), poll) }),
          busy(activity) ? ui.button({ label: 'İptal et', icon: 'stop', variant: 'danger', onClick: () => guarded(cancelRun, poll, 'İptal istendi.') }) : null),
        info.graphs.length === 0 ? ui.empty({ icon: 'empty', title: 'Grafik yok', text: 'Grafik üret ile bir klasörü analiz edin ya da git_repo/graphify-out-<ad>/graph.json ekleyin.' }) : null)
      await showGraph(info, id)
      clearTimeout(timer)
      if (busy(activity) && !disposed) timer = setTimeout(poll, POLL_MS)
    }
    const poll = () => load().catch((error) => P.toast(error.message, { kind: 'error' }))
    await load()
    const node = el('div', { className: 'content-inner' },
      ui.pageHeader({ title: 'Graphify', subtitle: 'Kod tabanının bilgi grafiği: ara, düğüme tıkla, iki kavram arasındaki yolu bul.', actions: [ui.button({ label: 'Yenile', icon: 'refresh', onClick: poll })] }),
      top, stage)
    return { node, cleanup: () => { disposed = true; clearTimeout(timer); mounted?.destroy() } }
  })
})()
