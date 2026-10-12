'use strict'

// Start-up: find out whether this browser has a session (sign in if not), load what every page needs, then run the router.
;(() => {
  const P = globalThis.Panel
  const { el, clear, $ } = P

  function gate(title, text) {
    clear($('content'))
    $('content').append(el('div', { className: 'gate' }, P.icon('lock', 40), el('h1', { textContent: title }), el('p', { className: 'muted', textContent: text })))
  }

  async function start() {
    const role = (await P.login.restore()) || (await P.login.show())
    P.login.applyRole(role)
    try {
      P.state.meta = await P.api('GET', '/api/meta')
      P.state.items = await P.api('GET', '/api/items')
    } catch (error) {
      return gate('Panele bağlanılamadı', `${error.message}. Sayfayı yenileyin; olmazsa paneli yeniden başlatın.`)
    }
    P.chrome.init()
    P.dock.init()
    await P.startRouter($('content'), { onChange: () => P.chrome.onRoute() })
  }

  start()
})()
