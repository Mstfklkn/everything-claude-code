'use strict'

// The account button at the top right: who is signed in, the personal look-and-feel choices,
// the link to the settings and the sign-out.
;(() => {
  const P = globalThis.Panel
  const { el, clear } = P
  const THEME_LABEL = { auto: 'Sistem', light: 'Açık', dark: 'Koyu' }
  const GROUPS = [
    ['accent', 'Vurgu rengi'],
    ['density', 'Yoğunluk'],
    ['font', 'Yazı boyutu'],
  ]

  const choice = (selected, label, onPick, extra = {}) => el('button', { type: 'button', className: `choice${selected ? ' selected' : ''}`, textContent: label, attrs: { 'aria-pressed': String(selected) }, ...extra, onclick: onPick })
  const group = (title, ...buttons) => el('div', { className: 'pref-group' }, el('div', { className: 'pref-title', textContent: title }), el('div', { className: 'choices' }, buttons))

  /** The theme, accent, density and text-size choices. Shared by the menu and the settings tab; `redraw` runs after each change. */
  P.personalizeControls = (theme, redraw) => {
    const current = P.prefs.load()
    return [
      group('Tema', ...theme.list.map((id) => choice(theme.get() === id, THEME_LABEL[id], () => { theme.set(id); redraw() }))),
      ...GROUPS.map(([name, title]) => group(title, ...P.prefs.OPTIONS[name].map(([id, label]) => choice(current[name] === id, label, () => { P.prefs.update(current, { [name]: id }); redraw() }, name === 'accent' ? { dataset: { swatch: id } } : {})))),
    ]
  }
  P.personalizeReset = (redraw) => { P.prefs.reset(); redraw() }

  /** Builds the button and its popover. `theme` is { get, set, list } from the chrome. */
  P.accountMenu = ({ theme }) => {
    P.prefs.apply(P.prefs.load())
    const role = P.state.role
    const roleLabel = P.login.ROLE_LABEL[role] || ''

    const trigger = el('button', { type: 'button', className: 'account-btn', attrs: { 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-label': 'Hesap ve kişiselleştirme' } }, el('span', { className: 'avatar', textContent: roleLabel.slice(0, 1) }), el('span', { className: 'account-role', textContent: roleLabel }))
    const popover = el('div', { className: 'account-pop', hidden: true, attrs: { role: 'dialog', 'aria-label': 'Hesap ve kişiselleştirme' } })
    const root = el('div', { className: 'account' }, trigger, popover)

    const draw = () => {
      clear(popover)
      popover.append(
        el('div', { className: 'account-head' }, el('span', { className: 'avatar large', textContent: roleLabel.slice(0, 1) }), el('div', {}, el('strong', { textContent: roleLabel }), el('div', { className: 'muted', textContent: role === 'superuser' ? 'Tüm ayarlar açık' : 'Ayarlar yönetici gerektirir' }))),
        ...P.personalizeControls(theme, draw),
        el('div', { className: 'account-foot' },
          el('button', { type: 'button', className: 'btn small', textContent: 'Varsayılana dön', onclick: () => P.personalizeReset(draw) }),
          el('a', { className: 'btn small', href: '#/ayarlar', onclick: close }, P.icon('settings', 16), 'Ayarlar'),
          el('button', { type: 'button', className: 'btn small', textContent: 'Çıkış', onclick: P.login.signOut }),
        ),
      )
    }

    function close() {
      popover.hidden = true
      trigger.setAttribute('aria-expanded', 'false')
    }
    function open() {
      draw()
      popover.hidden = false
      trigger.setAttribute('aria-expanded', 'true')
    }

    trigger.onclick = () => (popover.hidden ? open() : close())
    const listeners = new AbortController()
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !popover.hidden) {
        close()
        trigger.focus()
      }
    }, { signal: listeners.signal })
    document.addEventListener('click', (event) => {
      if (!popover.hidden && !root.contains(event.target)) close()
    }, { signal: listeners.signal })
    // Removes the two document listeners when the top bar is built again.
    root.destroy = () => listeners.abort()
    return root
  }
})()
