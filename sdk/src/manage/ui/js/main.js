'use strict'

// Start-up: read the keys from the address, load what every page needs, then run the router.
;(() => {
  const P = globalThis.Panel
  const { el, clear, $ } = P

  function remember(name, fromUrl) {
    try {
      if (fromUrl) sessionStorage.setItem(name, fromUrl)
      return fromUrl || sessionStorage.getItem(name) || ''
    } catch {
      return fromUrl || ''
    }
  }

  // The keys travel in the URL fragment, which browsers never send to a server. They live in session storage and leave the address bar.
  function readKeys() {
    const params = new URLSearchParams(location.hash.slice(1))
    P.state.token = remember('panel-token', params.get('token'))
    P.state.adminKey = remember('panel-admin', params.get('admin'))
    P.state.shellKey = remember('panel-shell', params.get('shell'))
    if (params.get('token') || params.get('admin') || params.get('shell')) history.replaceState(null, '', location.pathname)
  }

  function gate(title, text) {
    clear($('content'))
    $('content').append(el('div', { className: 'gate' }, P.icon('lock', 40), el('h1', { textContent: title }), el('p', { className: 'muted', textContent: text })))
  }

  async function start() {
    readKeys()
    if (!P.state.token) return gate('Oturum anahtarı yok', 'Paneli başlatan terminalde yazılan adresi (…/#token=…) tarayıcıda açın. Anahtar her başlatmada yenilenir.')
    try {
      P.state.meta = await P.api('GET', '/api/meta')
      P.state.items = await P.api('GET', '/api/items')
    } catch (error) {
      return gate('Panele bağlanılamadı', `${error.message}. Terminalde yazılan adresi yeniden açın.`)
    }
    P.chrome.init()
    P.dock.init()
    await P.startRouter($('content'), { onChange: () => P.chrome.onRoute() })
  }

  start()
})()
