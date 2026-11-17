'use strict'

// MCP bridge: registration, the tools it offers, how another project registers it and the graphs it can read.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const { body: stateBody, needsKey } = P.mcpCard

  const GROUPS = { agents: ['Ajan araçları', 'info'], graphify: ['Graphify araçları', 'success'], connectors: ['Dış servisler', 'warning'] }
  const COSTS = { free: ['ücretsiz', 'success'], model: ['model kullanımı harcar', 'warning'], service: ['servis hesabından harcar', 'warning'] }

  function toolsCard(tools) {
    return ui.card(
      { title: 'Köprünün sunduğu araçlar', actions: ui.chip(`${tools.length} araç`, 'neutral') },
      ui.table({
        columns: [
          { label: 'Araç', render: (tool) => el('code', { textContent: tool.name }) },
          { label: 'Grup', render: (tool) => ui.chip(...GROUPS[tool.group]) },
          { label: 'Ne yapar', render: (tool) => tool.summary },
          { label: 'Maliyet', render: (tool) => ui.chip(...COSTS[tool.cost]) },
        ],
        rows: tools,
        empty: 'Araç yok.',
      }),
      el('p', { className: 'muted', textContent: 'Ajan araçları API üzerinden çalışır (npm run sdk:serve açık olmalı). Graphify araçları grafik dosyalarını doğrudan okur ve yalnızca okur.' }),
    )
  }

  function usageCard(mcp) {
    const command = mcp.detail ? `claude mcp add --scope user local-agents -- npm ${mcp.detail}` : null
    return ui.card(
      { title: 'Başka bir projede kullanmak' },
      el('ol', { className: 'steps' }, [
        el('li', { textContent: "Ajan API'sini bu depoda açık tutun: npm run sdk:serve." }),
        el('li', {}, 'Köprüyü bir kez kaydedin (yukarıdaki düğme ya da şu komut):', command ? ui.copyLine(command) : el('p', { className: 'muted', textContent: 'Komut, Claude Code kurulu olduğunda gösterilir.' })),
        el('li', { textContent: 'Açık Claude Code oturumlarını yeniden başlatın; araçlar her projede görünür.' }),
      ]),
      el('p', { className: 'muted', textContent: 'Ajanlar yalnızca bu depoyu görür, çağıran projenin dosyalarını görmez. Gereken her şeyi görev metnine yazın. Kendi projenizin grafiği için orada `graphify` çalıştırıp çıktıyı git_repo/graphify-out-<ad> klasörüne koyun.' }),
    )
  }

  function graphsCard(graphs) {
    return ui.card(
      { title: 'Köprünün okuyabildiği grafikler', actions: ui.chip(`${graphs.length} grafik`, 'neutral') },
      ui.table({
        columns: [
          { label: 'Kimlik', render: (graph) => el('code', { textContent: graph.id }) },
          { label: 'Tür', render: (graph) => ui.chip(graph.kind === 'generated' ? 'üretilmiş' : 'örnek', graph.kind === 'generated' ? 'info' : 'neutral') },
          { label: 'Rapor', render: (graph) => (graph.hasReport ? ui.chip('var', 'success') : ui.chip('yok', 'neutral')) },
          { label: 'Güncelleme', render: (graph) => P.format.ago(graph.updatedAt) },
        ],
        rows: graphs,
        empty: 'Henüz grafik yok. Graphify sayfasından üretin.',
      }),
      ui.banner('info', 'Bu grafikler dosya ve sembol adlarını içerir; köprüyü çağıran her Claude Code oturumu bunları görür. Yanıtlar güvenilmeyen metin sayılır.'),
    )
  }

  const notes = () =>
    ui.card(
      { title: 'Güvenlik' },
      el('ul', { className: 'bullets' }, [
        el('li', { textContent: 'Ajanlar salt okunur çalışır (Read, Grep, Glob) ve hiçbir dış servise ya da anahtara erişemez; ajan araçları köprüye yeni yetki eklemez.' }),
        el('li', { textContent: 'Dış servisler (connector_call) bir anahtarla ağ çağrısı yapar: kapalı başlar, açılışta tanım parmak izi kaydedilir, günlük ve dakikalık sınırla çalışır, yanıtlar güvenilmeyen metindir.' }),
        el('li', { textContent: 'Köprü yalnızca yerel API adresine bağlanır; token kayıt komutunda görünmez, .env içinden okunur.' }),
        el('li', { textContent: 'Graphify araçları grafik dosyalarını doğrudan okur: kimlik katalogla eşleşir, bağlar ve klasör dışı yollar reddedilir, çıktı kısaltılıp temizlenir.' }),
        el('li', { textContent: 'Kayıt ve kaldırma süper kullanıcı ve onay ister.' }),
      ]),
    )

  P.route(/^\/mcp$/, async () => {
    const reload = () => P.go('#/mcp')
    const stateHolder = el('div', { className: 'stack' }, ui.skeleton(3))
    const lower = el('div', { className: 'stack' }, ui.skeleton(4))

    const [mcp, tools, graphs] = await Promise.allSettled([P.api('GET', '/api/mcp'), P.api('GET', '/api/mcp/tools'), P.api('GET', '/api/graphify')])
    P.clear(stateHolder)
    stateHolder.append(...(mcp.status === 'fulfilled' ? stateBody(mcp.value, reload) : [ui.banner('error', mcp.reason.message)]).filter(Boolean))
    P.clear(lower)
    lower.append(
      tools.status === 'fulfilled' ? toolsCard(tools.value.tools) : ui.banner('error', tools.reason.message),
      el('div', { className: 'grid cols-2' }, usageCard(mcp.status === 'fulfilled' ? mcp.value : {}), graphs.status === 'fulfilled' ? graphsCard(graphs.value.graphs) : ui.banner('info', 'Graphify kataloğu okunamadı.')),
      P.mcpModels.card(reload),
      P.mcpConnectors.card(reload),
      notes(),
    )

    const node = el(
      'div',
      { className: 'content-inner' },
      ui.pageHeader({ title: 'MCP Köprüsü', subtitle: 'Bu depodaki ajanları ve Graphify grafiklerini başka projelerdeki Claude Code oturumlarına araç olarak sunar.', actions: ui.button({ label: 'Yenile', icon: 'refresh', onClick: reload }) }),
      P.isAdmin() ? null : ui.banner('info', `${needsKey} Durum görüntülenebilir, işlemler kapalıdır.`),
      ui.card({ title: 'Kayıt durumu' }, stateHolder),
      lower,
    )
    return { node }
  })
})()
