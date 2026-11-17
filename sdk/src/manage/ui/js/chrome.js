'use strict'

// The frame around every page: top bar, navigation, search, status and theme.
;(() => {
  const P = globalThis.Panel
  const { el, clear, $ } = P
  const chrome = (P.chrome = {})

  // OmniRoute runs on its own port (the default of `omniroute serve`) on the host the panel was opened on;
  // its panel opens in a new tab. It serves plain HTTP on loopback, so the scheme is fixed even if the panel
  // were ever reached over HTTPS. The address is built from the host, never typed in.
  const OMNIROUTE_PORT = 20128
  const OMNIROUTE_URL = `http:${'//'}${location.hostname}:${OMNIROUTE_PORT}`

  const NAV = [
    { href: '#/genel', label: 'Genel Bakış', icon: 'home' },
    { title: 'Kaynaklar' },
    { href: '#/ajanlar', label: 'Ajanlar', icon: 'agent', kind: 'agent' },
    { href: '#/skiller', label: 'Skiller', icon: 'skill', kind: 'skill' },
    { href: '#/komutlar', label: 'Komutlar', icon: 'command', kind: 'command' },
    { href: '#/graf', label: 'Ajan Grafı', icon: 'branch' },
    { href: '#/graphify', label: 'Graphify', icon: 'branch' },
    { title: 'Çalıştırma' },
    { href: '#/calismalar', label: 'Çalışmalar', icon: 'runs' },
    { href: '#/takimlar', label: 'Takımlar', icon: 'agent' },
    { title: 'Yönetim' },
    { href: '#/mcp', label: 'MCP Köprüsü', icon: 'link' },
    { href: '#/baglantilar', label: 'Bağlantılar', icon: 'link' },
    { href: OMNIROUTE_URL, label: 'OmniRoute', icon: 'link', external: true },
    { href: '#/bagimliliklar', label: 'Bağımlılıklar', icon: 'package' },
    { href: '#/ayarlar', label: 'Ayarlar', icon: 'settings' },
  ]

  const PAGES = NAV.filter((entry) => entry.href && !entry.external).map((entry) => ({ label: entry.label, href: entry.href, icon: entry.icon }))
  const KIND_ROUTE = { agent: 'ajanlar', skill: 'skiller', command: 'komutlar' }
  const KIND_LABEL = { agent: 'Ajan', skill: 'Skill', command: 'Komut' }

  // ---- theme ----

  const THEMES = ['auto', 'light', 'dark']
  function applyTheme(theme) {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.dataset.theme = theme
  }
  const currentTheme = () => (THEMES.includes(P.storage.get('panel-theme')) ? P.storage.get('panel-theme') : 'auto')

  // ---- navigation ----

  function navCount(kind) {
    return P.state.items.filter((item) => item.kind === kind).length
  }

  chrome.renderNav = () => {
    const nav = $('nav')
    clear(nav)
    const active = P.currentPath()
    for (const entry of NAV) {
      if (entry.title) {
        nav.append(el('div', { className: 'nav-section' }, el('div', { className: 'nav-title', textContent: entry.title })))
        continue
      }
      if (entry.external) {
        nav.append(
          el('a', { className: 'nav-item', href: entry.href, title: `${entry.label} (yeni sekmede açılır)`, attrs: { target: '_blank', rel: 'noopener noreferrer' }, onclick: closeNavOnMobile }, P.icon(entry.icon), el('span', { textContent: entry.label })),
        )
        continue
      }
      const current = active === entry.href.slice(1) || active.startsWith(`${entry.href.slice(1)}/`)
      nav.append(
        el(
          'a',
          { className: `nav-item${current ? ' active' : ''}`, href: entry.href, title: entry.label, attrs: current ? { 'aria-current': 'page' } : {}, onclick: closeNavOnMobile },
          P.icon(entry.icon),
          el('span', { textContent: entry.label }),
          entry.kind ? el('span', { className: 'count', textContent: String(navCount(entry.kind)) }) : null,
        ),
      )
    }
  }

  function closeNavOnMobile() {
    document.body.classList.remove('nav-open')
    $('scrim').hidden = true
  }

  function toggleNav() {
    if (window.matchMedia('(max-width: 960px)').matches) {
      const open = document.body.classList.toggle('nav-open')
      $('scrim').hidden = !open
    } else {
      const collapsed = document.body.classList.toggle('nav-collapsed')
      P.storage.set('panel-nav', collapsed ? 'collapsed' : 'open')
    }
  }

  // ---- search ----

  function searchEntries(query) {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const matches = (text) => text.toLowerCase().includes(q)
    const pages = PAGES.filter((page) => matches(page.label)).map((page) => ({ group: 'Sayfalar', icon: page.icon, label: page.label, note: '', href: page.href }))
    const items = P.state.items
      .filter((item) => matches(item.name) || matches(item.description || ''))
      .slice(0, 8)
      .map((item) => ({ group: 'Kaynaklar', icon: item.kind, label: item.name, note: KIND_LABEL[item.kind], href: `#/${KIND_ROUTE[item.kind]}/${item.name}` }))
    const settings = ['AGENT_API_TOKEN', 'AGENT_API_PORT', 'AGENT_API_URL', 'MANAGE_PORT', 'ANTHROPIC_API_KEY'].filter((key) => matches(key)).map((key) => ({ group: 'Ayarlar', icon: 'settings', label: key, note: '.env', href: '#/ayarlar' }))
    return [...pages, ...items, ...settings]
  }

  function buildSearch() {
    const input = el('input', { type: 'text', placeholder: 'Ajan, skill, komut veya ayar ara', attrs: { 'aria-label': 'Ara', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false' } })
    const results = el('div', { className: 'search-results', hidden: true, attrs: { role: 'listbox' } })
    let entries = []
    let active = 0

    const hide = () => {
      results.hidden = true
      input.setAttribute('aria-expanded', 'false')
    }
    const choose = (entry) => {
      if (!entry) return
      input.value = ''
      hide()
      P.go(entry.href)
    }
    const draw = () => {
      clear(results)
      let group = ''
      entries.forEach((entry, index) => {
        if (entry.group !== group) {
          group = entry.group
          results.append(el('div', { className: 'search-group', textContent: group }))
        }
        results.append(el('button', { type: 'button', className: `search-item${index === active ? ' active' : ''}`, onclick: () => choose(entry), attrs: { role: 'option' } }, P.icon(entry.icon, 18), entry.label, el('small', { textContent: entry.note })))
      })
      if (entries.length === 0) results.append(el('div', { className: 'search-group', textContent: 'Sonuç yok' }))
      results.hidden = false
      input.setAttribute('aria-expanded', 'true')
    }

    input.oninput = () => {
      entries = searchEntries(input.value)
      active = 0
      if (input.value.trim()) draw()
      else hide()
    }
    input.onkeydown = (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        active = Math.min(Math.max(active + (event.key === 'ArrowDown' ? 1 : -1), 0), Math.max(entries.length - 1, 0))
        draw()
      } else if (event.key === 'Enter') choose(entries[active])
      else if (event.key === 'Escape') {
        input.value = ''
        hide()
        input.blur()
      }
    }
    input.onblur = () => setTimeout(hide, 150)
    document.addEventListener('keydown', (event) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
      if ((event.key === '/' && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault()
        input.focus()
      }
    })

    return el('div', { className: 'search' }, el('div', { className: 'search-box' }, P.icon('search', 20), input, el('kbd', { textContent: '/' })), results)
  }

  // ---- top bar ----

  const pill = el('a', { className: 'status-pill', href: '#/baglantilar', title: 'Ajan API durumu' }, el('span', { className: 'dot', dataset: { role: 'dot' } }), el('span', { className: 'label', textContent: 'Ajan API: …' }))
  const branch = el('span', { className: 'chip mono', hidden: true })

  chrome.refreshStatus = async () => {
    try {
      const status = await P.api('GET', '/api/service/api')
      pill.querySelector('.dot').className = `dot ${status.healthy ? 'ok' : 'bad'}`
      pill.querySelector('.label').textContent = status.healthy ? 'Ajan API: çalışıyor' : 'Ajan API: durdu'
    } catch {
      pill.querySelector('.dot').className = 'dot warn'
      pill.querySelector('.label').textContent = 'Ajan API: bilinmiyor'
    }
  }

  chrome.refreshRepo = async () => {
    try {
      const { repo } = await P.api('GET', '/api/repo')
      branch.textContent = repo.branch ? `⎇ ${repo.branch}` : ''
      branch.hidden = !repo.branch
      branch.title = repo.remote ? `Uzak depo: ${repo.remote}` : 'Yerel depo'
    } catch {
      branch.hidden = true
    }
  }

  chrome.refreshItems = async () => {
    P.state.items = await P.api('GET', '/api/items')
    chrome.renderNav()
  }

  chrome.init = () => {
    if (P.storage.get('panel-nav') === 'collapsed') document.body.classList.add('nav-collapsed')
    applyTheme(currentTheme())

    const setTheme = (next) => {
      P.storage.set('panel-theme', next)
      applyTheme(next)
      themeButton.replaceChildren(P.icon(next === 'dark' ? 'dark' : 'light'))
      themeButton.title = `Tema: ${{ auto: 'sistem', light: 'açık', dark: 'koyu' }[next]}`
    }
    chrome.theme = { list: THEMES, get: currentTheme, set: setTheme }
    const themeButton = P.ui.iconButton({ icon: currentTheme() === 'dark' ? 'dark' : 'light', label: 'Tema', onClick: () => {
      const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length]
      setTheme(next)
      P.toast(`Tema: ${{ auto: 'sistem', light: 'açık', dark: 'koyu' }[next]}`)
    } })

    const top = $('topbar')
    clear(top)
    top.append(
      P.ui.iconButton({ icon: 'menu', label: 'Menüyü aç veya kapat', onClick: toggleNav }),
      el('a', { className: 'brand', href: '#/genel' }, el('span', { className: 'brand-mark' }, P.icon('agent', 20)), el('span', { className: 'brand-name' }, 'Ajan ', el('span', { textContent: 'Konsolu' }))),
      buildSearch(),
      el('div', { className: 'top-actions' }, branch, pill, P.ui.iconButton({ icon: 'terminal', label: 'Terminali aç', onClick: () => P.dock.openTerminal() }), themeButton, P.accountMenu({ theme: chrome.theme })),
    )
    $('scrim').onclick = closeNavOnMobile
    chrome.renderNav()
    chrome.refreshStatus()
    chrome.refreshRepo()
    setInterval(chrome.refreshStatus, 15000)
    window.addEventListener('panel:service-changed', chrome.refreshStatus)
  }

  chrome.onRoute = () => {
    chrome.renderNav()
    closeNavOnMobile()
  }
})()
