'use strict'

// Shared foundation of the console: state, DOM helper, API calls, notifications, dialogs and the router.
// All dynamic text goes through textContent and text nodes; no markup is ever built from strings.
;(() => {
  const P = (globalThis.Panel = {})

  P.state = { role: '', meta: null, items: [] }
  /** The superuser's session may change settings, control processes and use the shell. The server decides; this only shows or hides. */
  P.isAdmin = () => P.state.role === 'superuser'
  P.TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled']

  // ---- DOM ----

  P.el = (tag, props = {}, ...children) => {
    const { dataset, attrs, ...rest } = props
    const node = Object.assign(document.createElement(tag), rest)
    if (dataset) Object.assign(node.dataset, dataset)
    if (attrs) for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child)
    return node
  }
  // The browser prints a null or false passed to append() as the words "null" and "false". Pages write
  // `holder.append(cond ? card : null)` everywhere, so the three calls skip empty values (as el() already does).
  for (const method of ['append', 'prepend', 'replaceChildren']) {
    const native = Element.prototype[method]
    Element.prototype[method] = function (...children) {
      return native.apply(this, children.flat().filter((child) => child !== null && child !== undefined && child !== false))
    }
  }
  P.clear = (node) => node.replaceChildren()
  P.$ = (id) => document.getElementById(id)

  // ---- Icons (Material-style paths, 24x24) ----

  const ICONS = {
    menu: 'M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z',
    search: 'M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    agent: 'M20 9V7c0-1.1-.9-2-2-2h-3c0-1.66-1.34-3-3-3S9 3.34 9 5H6c-1.1 0-2 .9-2 2v2c-1.66 0-3 1.34-3 3s1.34 3 3 3v4c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-4c1.66 0 3-1.34 3-3s-1.34-3-3-3zM7.5 11.5c0-.83.67-1.5 1.5-1.5s1.5.67 1.5 1.5S9.83 13 9 13s-1.5-.67-1.5-1.5zM16 17H8v-2h8v2zm-1-4c-.83 0-1.5-.67-1.5-1.5S14.17 10 15 10s1.5.67 1.5 1.5S15.83 13 15 13z',
    skill: 'M7 2v11h3v9l7-12h-4l4-8z',
    command: 'M9.4 16.6 4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0 4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
    runs: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
    play: 'M8 5v14l11-7z',
    stop: 'M6 6h12v12H6z',
    restart: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
    link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
    package: 'M20.5 11H19V7c0-1.1-.9-2-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4c-1.1 0-1.99.9-1.99 2v3.8H3.5c1.49 0 2.7 1.21 2.7 2.7s-1.21 2.7-2.7 2.7H2V20c0 1.1.9 2 2 2h3.8v-1.5c0-1.49 1.21-2.7 2.7-2.7s2.7 1.21 2.7 2.7V22H17c1.1 0 2-.9 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z',
    settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
    terminal: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V8h16v10zm-2-1h-6v-2h6v2zM7.5 17l-1.41-1.41L8.67 13l-2.58-2.59L7.5 9l4 4-4 4z',
    check: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
    warning: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
    error: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z',
    info: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    refresh: 'M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
    add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
    up: 'M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z',
    down: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z',
    delete: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
    diff: 'M9 3 5 7h3v6h2V7h3L9 3zm7 14v-6h-2v6h-3l4 4 4-4h-3z',
    chevron: 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
    copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
    lock: 'M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z',
    key: 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
    server: 'M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
    light: 'M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z',
    dark: 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z',
    branch: 'M22 11V3h-7v3H9V3H2v8h7V8h2v10h4v3h7v-8h-7v3h-2V8h2v3z',
    edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    download: 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
    shield: 'M12 1 3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z',
    open: 'M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
    empty: 'M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z',
    help: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm2.07-7.75-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z',
  }
  const SVG_NS = 'http://www.w3.org/2000/svg'

  P.icon = (name, size = 20) => {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('width', String(size))
    svg.setAttribute('height', String(size))
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    svg.setAttribute('class', 'icon')
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', ICONS[name] || ICONS.info)
    path.setAttribute('fill', 'currentColor')
    svg.append(path)
    return svg
  }

  // ---- Small helpers ----

  P.storage = {
    get(key) {
      try {
        return localStorage.getItem(key) || ''
      } catch {
        return ''
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value)
      } catch {
        // storage can be blocked; the console works without it
      }
    },
  }

  const plural = (n, unit) => `${n} ${unit}`
  P.format = {
    ago(ms) {
      const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000))
      if (seconds < 45) return 'az önce'
      if (seconds < 3600) return `${plural(Math.round(seconds / 60), 'dk')} önce`
      if (seconds < 86400) return `${plural(Math.round(seconds / 3600), 'sa')} önce`
      return `${plural(Math.round(seconds / 86400), 'gün')} önce`
    },
    duration(ms) {
      const seconds = Math.max(0, Math.round(ms / 1000))
      if (seconds < 60) return `${seconds} sn`
      return `${Math.floor(seconds / 60)} dk ${seconds % 60} sn`
    },
    dateTime: (value) => new Date(value).toLocaleString('tr-TR'),
  }

  // ---- API ----

  P.ApiError = class ApiError extends Error {
    constructor(status, message) {
      super(message)
      this.status = status
    }
  }

  /**
   * Calls the panel's API. The session cookie travels with every call; `admin` is kept so the callers say what they need,
   * and the server checks it. Returns the `data` of the response.
   */
  P.api = async (method, path, body, { admin: _admin = false } = {}) => {
    const headers = {}
    const writes = method !== 'GET' && method !== 'DELETE'
    if (writes) headers['content-type'] = 'application/json'
    const res = await fetch(path, { method, headers, body: writes ? JSON.stringify(body ?? {}) : undefined })
    const payload = await res.json().catch(() => ({}))
    // A session that ran out while the page was open: sign in again instead of showing a wall of errors.
    if (res.status === 401 && P.state.role && path !== '/api/login') return P.login.expired()
    if (!res.ok) throw new P.ApiError(res.status, payload.error || `HTTP ${res.status}`)
    return payload.data
  }

  // ---- Snackbars ----

  P.toast = (message, { kind = 'info', ms = kind === 'error' ? 9000 : 5000 } = {}) => {
    const box = P.$('toasts')
    const toast = P.el('div', { className: `toast ${kind}`, attrs: { role: kind === 'error' ? 'alert' : 'status' } }, P.el('span', { className: 'grow', textContent: message }), P.el('button', { type: 'button', textContent: 'Kapat', onclick: () => toast.remove() }))
    box.append(toast)
    setTimeout(() => toast.remove(), ms)
  }

  // ---- Dialogs ----

  const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select, textarea, [href]'

  /**
   * A modal dialog. Resolves true when confirmed, false when dismissed.
   * `requireText` makes the user type a word before the confirm button works.
   */
  P.dialog = ({ title, body, confirmLabel = 'Tamam', cancelLabel = 'Vazgeç', danger = false, requireText, hideCancel = false }) =>
    new Promise((resolve) => {
      const opener = document.activeElement
      const confirm = P.el('button', { type: 'button', className: `btn primary${danger ? ' danger' : ''}`, textContent: confirmLabel, disabled: Boolean(requireText) })
      const cancel = P.el('button', { type: 'button', className: 'btn text', textContent: cancelLabel, hidden: hideCancel })
      const input = requireText ? P.el('input', { className: 'input', type: 'text', attrs: { 'aria-label': `Onay için "${requireText}" yazın`, autocomplete: 'off' }, spellcheck: false, placeholder: requireText }) : null
      if (input) input.oninput = () => (confirm.disabled = input.value.trim() !== requireText)

      const modal = P.el(
        'div',
        { className: 'modal', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title } },
        P.el('div', { className: 'modal-head' }, P.el('h2', { textContent: title })),
        P.el('div', { className: 'modal-body' }, typeof body === 'string' ? P.el('p', { textContent: body }) : body, requireText ? P.el('p', {}, 'Onaylamak için ', P.el('strong', { textContent: requireText }), ' yazın:') : null, input),
        P.el('div', { className: 'modal-foot' }, cancel, confirm),
      )
      const scrim = P.el('div', { className: 'modal-scrim' }, modal)

      const close = (result) => {
        scrim.remove()
        document.removeEventListener('keydown', onKey, true)
        if (opener && opener.focus) opener.focus()
        resolve(result)
      }
      const onKey = (event) => {
        if (event.key === 'Escape') return close(false)
        if (event.key === 'Enter' && input && !confirm.disabled && document.activeElement === input) return close(true)
        if (event.key !== 'Tab') return
        const items = [...modal.querySelectorAll(FOCUSABLE)]
        if (items.length === 0) return
        const first = items[0]
        const last = items[items.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
      confirm.onclick = () => close(true)
      cancel.onclick = () => close(false)
      scrim.onmousedown = (event) => { if (event.target === scrim) close(false) }
      document.addEventListener('keydown', onKey, true)
      P.$('modal-root').append(scrim)
      ;(input || confirm).focus()
    })

  // ---- Router (hash based, so deep links survive a reload) ----

  const routes = []
  let navigation = 0
  let cleanup = null

  /** Registers a page. `render(context)` returns `{ node, cleanup? }`, or a promise of it. */
  P.route = (pattern, render) => routes.push({ pattern, render })
  P.currentPath = () => (location.hash.replace(/^#/, '') || '/genel').split('?')[0]
  P.query = () => new URLSearchParams((location.hash.split('?')[1] || ''))
  P.go = (hash) => {
    if (location.hash === hash) window.dispatchEvent(new Event('hashchange'))
    else location.hash = hash
  }

  const failure = (error) =>
    P.el('div', { className: 'content-inner' }, P.el('div', { className: 'banner error' }, P.icon('error'), P.el('div', { className: 'banner-body' }, P.el('strong', { textContent: 'Sayfa yüklenemedi' }), P.el('div', { textContent: error.message }))))

  P.startRouter = (container, { onChange } = {}) => {
    const show = async () => {
      const mine = ++navigation
      if (cleanup) cleanup()
      cleanup = null
      const path = P.currentPath()
      const route = routes.map((r) => ({ r, match: r.pattern.exec(path) })).find((entry) => entry.match)
      onChange?.(path)
      container.replaceChildren(P.ui.skeletonPage())
      let page
      try {
        page = route ? await route.r.render({ match: route.match, path, query: P.query() }) : { node: P.ui.notFound() }
      } catch (error) {
        page = { node: failure(error) }
      }
      if (mine !== navigation) return page.cleanup?.()
      cleanup = page.cleanup || null
      container.replaceChildren(page.node)
      container.scrollTop = 0
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', show)
    return show()
  }
})()
