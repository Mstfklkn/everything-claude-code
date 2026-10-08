'use strict'

// Hooks and the MCP catalog. Both can start programs, so saving only works when the panel was started
// with --config, and then only in a narrow form: a hook runs a script chosen from scripts/hooks, and an
// MCP entry holds placeholders instead of real keys.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const offBanner = () => ui.banner('info', ['Düzenleme kapalı: bu dosyalar program çalıştırabildiği için yalnızca ', el('code', { textContent: './start-panel.sh --config' }), ' ile açılır. Şimdilik okuyabilir ve değişikliklerin farkını önizleyebilirsiniz.'])

  const move = (list, index, by) => {
    const next = [...list]
    const to = index + by
    if (to < 0 || to >= next.length) return next
    ;[next[index], next[to]] = [next[to], next[index]]
    return next
  }

  /** Previews the diff of a change, and saves it after a typed confirmation when editing is on. */
  function actions({ url, field, snapshot, collect, label }) {
    const out = el('div', { className: 'stack' })
    const request = () => ({ etag: snapshot.etag, [field]: collect() })
    const preview = ui.button({ label: 'Farkı önizle', icon: 'diff', onClick: async () => {
      P.clear(out)
      try {
        const { diff } = await P.api('POST', `${url}/preview`, request())
        out.append(diff ? ui.code(diff, { dark: true }) : ui.banner('info', 'Değişiklik yok.'))
      } catch (error) {
        out.append(ui.banner('error', error.message))
      }
    } })
    const save = ui.button({ label: 'Kaydet', variant: 'primary', icon: 'check', disabled: !snapshot.editable, title: snapshot.editable ? '' : 'Düzenleme kapalı (--config)', onClick: async () => {
      P.clear(out)
      if (!P.state.adminKey) { out.append(ui.banner('error', P.settingsHub.NEEDS_ADMIN)); return }
      try {
        const body = request()
        const { diff } = await P.api('POST', `${url}/preview`, body)
        if (!diff) { out.append(ui.banner('info', 'Değişiklik yok.')); return }
        const saved = await P.settingsHub.confirmedSave({
          title: `${label} dosyasını kaydet`,
          intro: 'Şu fark dosyaya yazılacak. Bu dosya program başlatabilir; ne yazdığınızı kontrol edin.',
          diff,
          send: (ticket) => P.api('PUT', url, { ...body, ticket, confirm: true }, { admin: true }),
        })
        if (!saved) return
        P.toast(`${label} kaydedildi.`)
        P.go(location.hash)
      } catch (error) {
        out.append(ui.banner('error', error.message))
      }
    } })
    return el('div', { className: 'stack' }, el('div', { className: 'btn-row' }, preview, save), out)
  }

  // ---- hooks ----

  P.route(/^\/ayarlar\/kancalar$/, async () => {
    const snapshot = await P.api('GET', '/api/config/hooks')
    let rows = snapshot.hooks.map((h) => ({ ...h }))
    const holder = el('div', { className: 'stack' })

    const draw = () => {
      P.clear(holder)
      rows.forEach((row, i) => {
        const controls = el('div', { className: 'btn-row' },
          ui.iconButton({ icon: 'up', label: 'Yukarı', onClick: () => { rows = move(rows, i, -1); draw() } }),
          ui.iconButton({ icon: 'down', label: 'Aşağı', onClick: () => { rows = move(rows, i, 1); draw() } }),
          ui.iconButton({ icon: 'delete', label: 'Sil', onClick: () => { rows = rows.filter((_, j) => j !== i); draw() } }))
        if (row.locked) {
          holder.append(el('div', { className: 'row-card' }, el('div', {}, el('div', { className: 'row-title' }, row.event, ui.chip(row.matcher, 'neutral', { mono: true }), ui.chip('kilitli', 'warning')), el('div', { className: 'row-desc', textContent: row.description }), el('code', { textContent: row.command }), el('div', { className: 'hint muted', textContent: 'Elle yazılmış komut: panel bunu değiştirmez, yalnızca tutabilir, sıralayabilir ya da silebilir.' })), controls))
          return
        }
        const event = ui.select(snapshot.events.map((e) => ({ value: e, label: e })), { name: `event-${i}` })
        event.value = row.event
        event.onchange = () => { row.event = event.value }
        const matcher = ui.input({ name: `matcher-${i}`, value: row.matcher, spellcheck: false })
        matcher.oninput = () => { row.matcher = matcher.value }
        const script = ui.select(snapshot.scripts.map((s) => ({ value: s, label: `${s}.js` })), { name: `script-${i}` })
        script.value = row.script
        script.onchange = () => { row.script = script.value }
        const description = ui.input({ name: `description-${i}`, value: row.description })
        description.oninput = () => { row.description = description.value }
        holder.append(el('div', { className: 'row-card' }, el('div', { className: 'form' }, ui.field({ label: 'Olay', control: event }), ui.field({ label: 'Eşleştirici', hint: 'Örn. Bash, Edit|Write, *', control: matcher }), ui.field({ label: 'Betik (scripts/hooks)', control: script }), ui.field({ label: 'Açıklama', control: description })), controls))
      })
      if (rows.length === 0) holder.append(ui.empty({ icon: 'empty', title: 'Kanca yok' }))
    }
    draw()

    const add = ui.button({ label: 'Kanca ekle', icon: 'add', disabled: !snapshot.editable || snapshot.scripts.length === 0, onClick: () => { rows = [...rows, { event: 'PreToolUse', matcher: '*', description: '', script: snapshot.scripts[0], locked: false }]; draw() } })
    const collect = () => rows.map((r) => (r.locked ? { keep: r.index } : { ...(r.index !== undefined && { from: r.index }), event: r.event, matcher: r.matcher, description: r.description, script: r.script }))

    return {
      node: el('div', { className: 'content-inner' },
        ui.pageHeader({ title: 'Kancalar', subtitle: 'hooks/hooks.json: Claude Code olaylarında çalışan betikler. Komut yazılamaz; yalnızca scripts/hooks içindeki betiklerden biri seçilir.' }),
        P.settingsHub.tabs('kancalar'),
        snapshot.editable ? ui.banner('warning', 'Düzenleme AÇIK (--config). Kancalar her araç çağrısında çalışır; eklentiyi kuran herkes değişikliği alır.') : offBanner(),
        el('section', { className: 'card' }, el('div', { className: 'card-body' }, holder, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, add))),
        actions({ url: '/api/config/hooks', field: 'hooks', snapshot, collect, label: 'hooks.json' })),
    }
  })

  // ---- MCP catalog ----

  P.route(/^\/ayarlar\/mcp$/, async () => {
    const snapshot = await P.api('GET', '/api/config/mcp')
    let servers = snapshot.servers.map((s) => ({ ...s, env: Object.fromEntries(Object.entries(s.env).filter(([, v]) => /^YOUR_[A-Z0-9_]+_HERE$/.test(v))) }))
    const holder = el('div', { className: 'stack' })

    const draw = () => {
      P.clear(holder)
      servers.forEach((server, i) => {
        const bind = (name, value, apply) => {
          const input = ui.input({ name: `${name}-${i}`, value, spellcheck: false })
          input.oninput = () => apply(input.value)
          return input
        }
        const kind = ui.select([{ value: 'stdio', label: 'Yerel program (stdio)' }, { value: 'http', label: 'Uzak adres (http)' }], { name: `kind-${i}` })
        kind.value = server.kind
        kind.onchange = () => { server.kind = kind.value; draw() }
        const command = ui.select(snapshot.commands.map((c) => ({ value: c, label: c })), { name: `command-${i}` })
        command.value = snapshot.commands.includes(server.command) ? server.command : snapshot.commands[0]
        command.onchange = () => { server.command = command.value }
        const args = ui.textarea({ name: `args-${i}`, rows: 3, value: (server.args || []).join('\n'), spellcheck: false })
        args.oninput = () => { server.args = args.value.split('\n').map((a) => a.trim()).filter(Boolean) }
        const env = ui.textarea({ name: `env-${i}`, rows: 2, value: Object.entries(server.env || {}).map(([k, v]) => `${k}=${v}`).join('\n'), spellcheck: false })
        env.oninput = () => { server.env = Object.fromEntries(env.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)])) }
        const fields = server.kind === 'http'
          ? [ui.field({ label: 'Adres (https)', control: bind('url', server.url || '', (v) => { server.url = v }) })]
          : [ui.field({ label: 'Program', control: command }), ui.field({ label: 'Argümanlar', hint: 'Her satıra bir argüman.', control: args }), ui.field({ label: 'Ortam değişkenleri', hint: 'AD=YOUR_AD_HERE biçiminde yer tutucu. Gerçek anahtarı bu dosyaya değil kendi yapılandırmanıza yazın.', control: env })]
        holder.append(el('div', { className: 'row-card' },
          el('div', { className: 'form' },
            ...server.problems.map((p) => ui.banner('warning', p)),
            ui.field({ label: 'Ad', control: bind('name', server.name, (v) => { server.name = v }) }), ui.field({ label: 'Tür', control: kind }), ...fields,
            ui.field({ label: 'Açıklama', control: bind('description', server.description, (v) => { server.description = v }) })),
          el('div', { className: 'btn-row' }, ui.iconButton({ icon: 'delete', label: 'Sil', onClick: () => { servers = servers.filter((_, j) => j !== i); draw() } }))))
      })
      if (servers.length === 0) holder.append(ui.empty({ icon: 'empty', title: 'Sunucu yok' }))
    }
    draw()

    const add = ui.button({ label: 'Sunucu ekle', icon: 'add', disabled: !snapshot.editable, onClick: () => { servers = [...servers, { name: 'yeni-sunucu', kind: 'stdio', command: 'npx', args: [], env: {}, description: '', problems: [] }]; draw() } })
    const collect = () => servers.map((s) => ({ name: s.name, kind: s.kind, description: s.description, ...(s.kind === 'http' ? { url: s.url } : { command: s.command || snapshot.commands[0], args: s.args || [], env: s.env || {} }) }))

    return {
      node: el('div', { className: 'content-inner' },
        ui.pageHeader({ title: 'MCP kataloğu', subtitle: "mcp-configs/mcp-servers.json: kendi ~/.claude.json dosyanıza kopyalayabileceğiniz MCP sunucu örnekleri. Burada gerçek anahtar tutulmaz." }),
        P.settingsHub.tabs('mcp'),
        snapshot.editable ? ui.banner('warning', 'Düzenleme AÇIK (--config). Yalnızca yer tutucu değerler ve listedeki programlar kabul edilir.') : offBanner(),
        el('section', { className: 'card' }, el('div', { className: 'card-body' }, holder, el('div', { className: 'btn-row', dataset: { gap: 'top' } }, add))),
        actions({ url: '/api/config/mcp', field: 'servers', snapshot, collect, label: 'mcp-servers.json' })),
    }
  })
})()
