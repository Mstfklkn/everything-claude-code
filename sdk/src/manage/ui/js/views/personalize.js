'use strict'

// Settings tab "Kişiselleştirme": the same choices as the account menu, on a page. Needs no administrator key.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  P.route(/^\/ayarlar\/kisisellestirme$/, async () => {
    const body = el('div', { className: 'pref-page' })
    const draw = () => {
      P.clear(body)
      body.append(
        ...P.personalizeControls(P.chrome.theme, draw),
        el('div', { className: 'account-foot' }, ui.button({ label: 'Varsayılana dön', small: true, onClick: () => P.personalizeReset(draw) })),
      )
    }
    draw()
    return {
      node: el(
        'div',
        { className: 'content-inner' },
        ui.pageHeader({ title: 'Ayarlar', subtitle: 'Bu tarayıcıya özel görünüm tercihleri. Sunucuya gönderilmez.' }),
        P.settingsHub.tabs('kisisel'),
        ui.card({}, body),
      ),
    }
  })
})()
