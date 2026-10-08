'use strict'

// Runs of the local agent API: list, detail and starting a new one.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const MAX_TASK = 10000

  const duration = (run) => (run.startedAt ? P.format.duration((run.finishedAt || Date.now()) - run.startedAt) : '—')
  const active = (run) => !P.TERMINAL_STATUSES.includes(run.status)

  function disabledPage(title) {
    return {
      node: el('div', { className: 'content-inner' }, ui.pageHeader({ title }), ui.card({}, ui.empty({ icon: 'runs', title: 'Çalıştırma kapalı', text: '.env içinde AGENT_API_TOKEN ayarlanınca ve panel yeniden başlatılınca ajan çalıştırabilirsiniz.', action: ui.button({ label: 'Ayarlara git', variant: 'primary', onClick: () => P.go('#/ayarlar') }) }))),
    }
  }

  P.route(/^\/calismalar$/, async () => {
    if (!P.state.meta.runsEnabled) return disabledPage('Çalışmalar')
    const holder = el('div', { className: 'stack' })
    let timer = null
    const load = async () => {
      let runs
      try {
        runs = await P.api('GET', '/api/runs')
      } catch (error) {
        P.clear(holder)
        holder.append(ui.banner('error', `Ajan API'sine ulaşılamadı: ${error.message}`, ui.button({ label: 'Bağlantılar', variant: 'text', small: true, onClick: () => P.go('#/baglantilar') })))
        return
      }
      P.clear(holder)
      holder.append(
        el(
          'section',
          { className: 'card' },
          ui.table({
            columns: [
              { label: 'Çalışma', render: (r) => el('span', { className: 'run-row-id', textContent: r.id.slice(0, 8) }) },
              { label: 'Ajan', render: (r) => r.agent },
              { label: 'Durum', render: (r) => ui.statusChip(r.status) },
              { label: 'Görev', render: (r) => el('div', { className: 'clamp', textContent: r.task }) },
              { label: 'Başlangıç', className: 'nowrap', render: (r) => P.format.ago(r.createdAt) },
              { label: 'Süre', className: 'nowrap', render: duration },
            ],
            rows: runs,
            onRow: (r) => P.go(`#/calismalar/${r.id}`),
            empty: ui.empty({ icon: 'runs', title: 'Henüz çalışma yok', text: "Çalışmalar ajan API'sinin belleğinde tutulur; API yeniden başlayınca silinir.", action: ui.button({ label: 'Ajan çalıştır', variant: 'primary', icon: 'play', onClick: () => P.go('#/calismalar/yeni') }) }),
          }),
        ),
      )
      clearTimeout(timer)
      if (runs.some(active)) timer = setTimeout(load, 3000)
    }
    await load()
    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'Çalışmalar', subtitle: "Ajan API'sinin belleğindeki çalışmalar (en yeni 200).", actions: [ui.button({ label: 'Yenile', icon: 'refresh', onClick: load }), ui.button({ label: 'Yeni çalışma', variant: 'primary', icon: 'play', onClick: () => P.go('#/calismalar/yeni') })] }),
      holder,
    )
    return { node, cleanup: () => clearTimeout(timer) }
  })

  const MAX_PARALLEL = 8

  // Several agents on the same task at once. The task comes from the form above.
  function parallelCard(meta, task, status) {
    const boxes = meta.agents.map((a) => ({ agent: a, input: el('input', { type: 'checkbox', value: a.name, name: 'parallel-agent' }) }))
    const start = ui.button({ label: 'Seçilenleri paralel çalıştır', icon: 'play', disabled: true, onClick: async () => {
      P.clear(status)
      start.disabled = true
      try {
        const agents = boxes.filter((b) => b.input.checked).map((b) => b.agent.name)
        const batch = await P.api('POST', '/api/batches', { agents, task: task.value })
        P.go(`#/toplu/${batch.id}`)
      } catch (error) {
        status.append(ui.banner('error', error.message))
        start.disabled = false
      }
    } })
    const refresh = () => {
      const count = boxes.filter((b) => b.input.checked).length
      start.disabled = count < 2 || count > MAX_PARALLEL
    }
    boxes.forEach((b) => { b.input.onchange = refresh })
    const rows = boxes.map((b) => el('label', { className: 'check-row' }, b.input, el('span', { textContent: ` ${b.agent.name}${b.agent.orchestrates ? ' [orkestratör]' : ''}` }), el('span', { className: 'muted', textContent: ` — ${b.agent.description.slice(0, 70)}` })))
    return el('section', { className: 'card' }, el('div', { className: 'card-body' },
      el('h3', { textContent: 'Aynı anda birden fazla ajan' }),
      ui.banner('warning', `Yukarıdaki görev, seçtiğiniz 2 ile ${MAX_PARALLEL} arasındaki ajanın hepsine aynı anda verilir. Her ajan ayrı model kullanımı harcar; orkestratörler kendi alt ajanlarıyla birden çok yer tutar.`),
      el('div', { className: 'stack' }, rows),
      el('div', { className: 'btn-row', dataset: { gap: 'top' } }, start)))
  }

  P.route(/^\/toplu\/([\w-]+)$/, async ({ match }) => {
    if (!P.state.meta.batchesEnabled) return disabledPage('Toplu çalışma')
    const id = match[1]
    const holder = el('div', { className: 'stack' })
    let timer = null
    let current = await P.api('GET', `/api/batches/${id}`)
    let cancelButton = null

    const draw = () => {
      if (cancelButton) cancelButton.hidden = !['queued', 'running'].includes(current.status)
      P.clear(holder)
      holder.append(
        ui.card({ title: 'Özet', actions: ui.statusChip(current.status) }, ui.kv([['Toplu iş', el('code', { textContent: current.id })], ['Oluşturulma', P.format.dateTime(current.createdAt)], ['Ajan sayısı', String(current.items.length)]])),
        el('section', { className: 'card' }, ui.table({
          columns: [
            { label: 'Ajan', render: (i) => i.agent },
            { label: 'Durum', render: (i) => ui.statusChip(i.status) },
            { label: 'Sonuç', render: (i) => el('div', { className: 'clamp', textContent: i.status === 'succeeded' ? i.result || '(boş)' : i.error || '' }) },
          ],
          rows: current.items,
          onRow: (i) => P.go(`#/calismalar/${i.runId}`),
        })),
      )
    }
    const poll = async () => {
      try {
        current = await P.api('GET', `/api/batches/${id}`)
        draw()
        if (['queued', 'running'].includes(current.status)) timer = setTimeout(poll, 2000)
      } catch {
        // the page keeps what it has
      }
    }
    cancelButton = ui.button({ label: 'Hepsini iptal et', icon: 'stop', variant: 'danger', onClick: async () => {
      try { await P.api('DELETE', `/api/batches/${id}`); P.toast('İptal istendi.'); poll() } catch (error) { P.toast(error.message, { kind: 'error' }) }
    } })
    draw()
    if (['queued', 'running'].includes(current.status)) timer = setTimeout(poll, 2000)
    const node = el('div', { className: 'content-inner' }, ui.pageHeader({ title: `Toplu çalışma ${id.slice(0, 8)}`, breadcrumbs: [{ label: 'Çalışmalar', href: '#/calismalar' }, { label: id.slice(0, 8) }], actions: [cancelButton] }), holder)
    return { node, cleanup: () => clearTimeout(timer) }
  })

  P.route(/^\/calismalar\/yeni$/, async ({ query }) => {
    if (!P.state.meta.runsEnabled) return disabledPage('Yeni çalışma')
    const meta = P.state.meta
    const groups = [['repo', 'Depo ajanları (agents/)'], ['builtin', 'Claude yerleşik ajanları']]
    const select = ui.select(groups.map(([group, label]) => ({ label, options: meta.agents.filter((a) => (a.group || 'repo') === group).map((a) => ({ value: a.name, label: `${a.name}${a.orchestrates ? ' [orkestratör]' : ''} — ${a.description.slice(0, 70)}` })) })), { name: 'agent' })
    if (query.get('agent')) select.value = query.get('agent')
    const note = el('div', { className: 'hint muted' })
    const showNote = () => { note.textContent = (meta.agents.find((a) => a.name === select.value) || {}).note || '' }
    select.onchange = showNote
    showNote()

    const task = ui.textarea({ name: 'task', rows: 7, value: query.get('task') || '', placeholder: 'Ajan yalnızca bu deponun dosyalarını görür; gereken her şeyi buraya yazın.' })
    const counter = el('span', { className: 'muted', textContent: `0 / ${MAX_TASK}` })
    task.oninput = () => { counter.textContent = `${task.value.length} / ${MAX_TASK}` }
    counter.textContent = `${task.value.length} / ${MAX_TASK}`
    const status = el('div')
    const start = ui.button({ label: 'Çalıştır', variant: 'primary', icon: 'play', onClick: async () => {
      P.clear(status)
      start.disabled = true
      try {
        const run = await P.api('POST', '/api/runs', { agent: select.value, task: task.value })
        P.dock.watchRun(run)
        P.go(`#/calismalar/${run.id}`)
      } catch (error) {
        status.append(ui.banner('error', error.message))
        start.disabled = false
      }
    } })

    const parallel = meta.batchesEnabled ? parallelCard(meta, task, status) : null

    const unavailable = (meta.unavailableAgents || []).length
      ? ui.banner('info', [el('strong', { textContent: 'Burada çalışmayan yerleşik ajanlar: ' }), (meta.unavailableAgents || []).map((u) => `${u.name} (${u.reason})`).join(' ')])
      : null

    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'Yeni çalışma', breadcrumbs: [{ label: 'Çalışmalar', href: '#/calismalar' }, { label: 'Yeni' }] }),
      ui.banner('warning', 'Her çalıştırma model kullanımı harcar. Ajanlar salt okunur çalışır ve yalnızca bu depoyu görür. Ayrıntılar alttaki terminalde akar.'),
      el('section', { className: 'card' }, el('div', { className: 'card-body' }, el('form', { className: 'form', onsubmit: (event) => event.preventDefault() }, ui.field({ label: 'Ajan', control: select, hint: undefined }), note, ui.field({ label: 'Görev', control: task }), counter), status, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, start, ui.button({ label: 'Vazgeç', variant: 'text', onClick: () => P.go('#/calismalar') })))),
      parallel,
      unavailable,
    )
    return { node }
  })

  P.route(/^\/calismalar\/([\w-]+)$/, async ({ match }) => {
    if (!P.state.meta.runsEnabled) return disabledPage('Çalışma')
    const id = match[1]
    const holder = el('div', { className: 'stack' })
    let timer = null
    let current = await P.api('GET', `/api/runs/${id}`)

    let cancelButton = null
    const draw = () => {
      if (cancelButton) cancelButton.hidden = !active(current)
      P.clear(holder)
      holder.append(
        ui.card(
          { title: 'Özet', actions: ui.statusChip(current.status) },
          ui.kv([
            ['Çalışma', el('code', { textContent: current.id })],
            ['Ajan', current.agent],
            ['Oluşturulma', P.format.dateTime(current.createdAt)],
            ['Süre', duration(current)],
          ]),
        ),
        ui.card({ title: 'Görev' }, ui.code(current.task)),
        current.status === 'succeeded' ? ui.card({ title: 'Sonuç' }, ui.code(current.result || '(boş)')) : null,
        current.error ? ui.card({ title: 'Hata' }, ui.banner('error', current.error)) : null,
      )
    }
    const poll = async () => {
      try {
        current = await P.api('GET', `/api/runs/${id}`)
        draw()
        if (active(current)) timer = setTimeout(poll, 2000)
      } catch {
        // the page keeps what it has
      }
    }
    draw()
    if (active(current)) timer = setTimeout(poll, 2000)

    cancelButton = ui.button({ label: 'İptal et', icon: 'stop', variant: 'danger', hidden: !active(current), onClick: async () => {
      try { await P.api('DELETE', `/api/runs/${id}`); P.toast('İptal istendi.'); poll() } catch (error) { P.toast(error.message, { kind: 'error' }) }
    } })
    const actions = [
      ui.button({ label: 'Terminalde aç', icon: 'terminal', onClick: () => P.dock.watchRun(current) }),
      ui.button({ label: 'Yeniden çalıştır', icon: 'restart', onClick: () => P.go(`#/calismalar/yeni?agent=${current.agent}&task=${encodeURIComponent(current.task)}`) }),
      cancelButton,
    ]
    const node = el('div', { className: 'content-inner' }, ui.pageHeader({ title: `Çalışma ${id.slice(0, 8)}`, breadcrumbs: [{ label: 'Çalışmalar', href: '#/calismalar' }, { label: id.slice(0, 8) }], actions }), holder)
    return { node, cleanup: () => clearTimeout(timer) }
  })
})()
