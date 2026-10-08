'use strict'

// Reusable building blocks in the style of Google Cloud Console.
;(() => {
  const P = globalThis.Panel
  const { el } = P
  const ui = (P.ui = {})

  ui.button = ({ label, icon, variant = 'secondary', small = false, onClick, disabled = false, hidden = false, title, type = 'button', testid }) =>
    el('button', { type, className: `btn ${variant}${small ? ' small' : ''}`, disabled, hidden, title: title || '', onclick: onClick, dataset: testid ? { testid } : undefined }, icon ? P.icon(icon, 18) : null, label)

  ui.iconButton = ({ icon, label, onClick }) => el('button', { type: 'button', className: 'icon-btn', title: label, onclick: onClick, attrs: { 'aria-label': label } }, P.icon(icon))

  ui.chip = (text, kind = 'neutral', { mono = false } = {}) => el('span', { className: `chip ${kind === 'neutral' ? '' : kind}${mono ? ' mono' : ''}`.trim(), textContent: text })

  const RUN_STATUS = {
    queued: ['Sırada', 'neutral'],
    running: ['Çalışıyor', 'info'],
    succeeded: ['Başarılı', 'success'],
    failed: ['Başarısız', 'error'],
    cancelled: ['İptal edildi', 'warning'],
    partial: ['Kısmen başarılı', 'warning'], // a batch where some runs failed
  }
  ui.runStatus = (status) => RUN_STATUS[status] || [status, 'neutral']
  ui.statusChip = (status) => ui.chip(...ui.runStatus(status))

  const GIT_STATE = { clean: ['Değişmemiş', 'neutral'], modified: ['Değişmiş', 'warning'], untracked: ['Yeni', 'info'], unknown: ['Git bilgisi yok', 'neutral'] }
  ui.gitChip = (state) => ui.chip(...(GIT_STATE[state] || [state, 'neutral']))

  ui.card = ({ title, actions, flush = false } = {}, ...children) =>
    el(
      'section',
      { className: 'card' },
      title ? el('div', { className: 'card-head' }, el('h2', { textContent: title }), actions || null) : null,
      flush ? children : el('div', { className: 'card-body' }, children),
    )

  ui.pageHeader = ({ title, subtitle, breadcrumbs = [], actions, chips }) =>
    el(
      'div',
      { className: 'page-head' },
      el(
        'div',
        { className: 'titles' },
        breadcrumbs.length > 0
          ? el('nav', { className: 'breadcrumbs', attrs: { 'aria-label': 'Konum' } }, breadcrumbs.flatMap((crumb, i) => [i > 0 ? el('span', { className: 'sep' }, P.icon('chevron', 16)) : null, crumb.href ? el('a', { href: crumb.href, textContent: crumb.label }) : el('span', { textContent: crumb.label })]))
          : null,
        el('div', { className: 'page-title' }, el('h1', { textContent: title }), chips || null),
        subtitle ? el('p', { className: 'page-sub', textContent: subtitle }) : null,
      ),
      actions ? el('div', { className: 'btn-row' }, actions) : null,
    )

  ui.tabs = (items, active, onSelect) =>
    el('div', { className: 'tabs', attrs: { role: 'tablist' } }, items.map((item) => el('button', { type: 'button', className: 'tab', textContent: item.label, onclick: () => onSelect(item.id), attrs: { role: 'tab', 'aria-selected': String(item.id === active) } })))

  ui.filter = ({ placeholder, value = '', onInput }) => el('label', { className: 'filter' }, P.icon('search', 18), el('input', { type: 'text', value, placeholder, oninput: (event) => onInput(event.target.value), attrs: { 'aria-label': placeholder } }))

  /**
   * A data table. columns: [{ label, render(row) -> node|string, className, header }]. Rows with `onRow` are clickable.
   */
  ui.table = ({ columns, rows, onRow, empty }) => {
    if (rows.length === 0) return empty || ui.empty({ icon: 'empty', title: 'Kayıt yok' })
    return el(
      'div',
      { className: 'table-wrap' },
      el(
        'table',
        { className: 'data' },
        el('thead', {}, el('tr', {}, columns.map((c) => el('th', { className: c.className || '', textContent: c.label, scope: 'col' })))),
        el(
          'tbody',
          {},
          rows.map((row) =>
            el(
              'tr',
              { className: onRow ? 'clickable' : '', onclick: onRow ? () => onRow(row) : undefined },
              columns.map((c) => el('td', { className: c.className || '' }, c.render(row))),
            ),
          ),
        ),
      ),
    )
  }

  ui.field = ({ label, hint, error, control, id }) =>
    el('div', { className: 'field' }, el('label', { textContent: label, htmlFor: id || '' }), control, hint ? el('div', { className: 'hint', textContent: hint }) : null, error ? el('div', { className: 'error', textContent: error }) : null)

  ui.input = (props = {}) => el('input', { type: 'text', className: 'input', ...props })
  ui.textarea = (props = {}) => el('textarea', { className: 'textarea', ...props })
  ui.select = (options, props = {}) =>
    el('select', { className: 'select', ...props }, options.map((o) => (o.options ? el('optgroup', { label: o.label }, o.options.map((x) => el('option', { value: x.value, textContent: x.label }))) : el('option', { value: o.value, textContent: o.label }))))

  const BANNER_ICON = { info: 'info', warning: 'warning', error: 'error', success: 'check' }
  ui.banner = (kind, content, actions) =>
    el('div', { className: `banner ${kind}`, attrs: { role: kind === 'error' ? 'alert' : 'status' } }, P.icon(BANNER_ICON[kind] || 'info'), el('div', { className: 'banner-body' }, content), actions ? el('div', { className: 'banner-actions' }, actions) : null)

  ui.empty = ({ icon = 'empty', title, text, action }) => el('div', { className: 'empty' }, P.icon(icon, 48), el('h3', { textContent: title }), text ? el('p', { textContent: text }) : null, action || null)

  ui.skeleton = (lines = 4) => el('div', { className: 'skeleton', attrs: { 'aria-busy': 'true', 'aria-label': 'Yükleniyor' } }, Array.from({ length: lines }, (_, i) => el('i', { className: i % 3 === 2 ? 'short' : '' })))
  ui.skeletonPage = () => el('div', { className: 'content-inner' }, el('div', { className: 'card' }, ui.skeleton(6)))
  ui.notFound = () => el('div', { className: 'content-inner' }, ui.empty({ icon: 'search', title: 'Sayfa bulunamadı', text: 'Aradığınız sayfa yok.', action: ui.button({ label: 'Genel bakışa dön', variant: 'primary', onClick: () => P.go('#/genel') }) }))

  ui.kv = (pairs) => el('dl', { className: 'kv' }, pairs.filter(Boolean).flatMap(([label, value]) => [el('dt', { textContent: label }), el('dd', {}, value === undefined || value === null || value === '' ? el('span', { className: 'muted', textContent: '—' }) : value)]))

  ui.code = (text, { dark = false } = {}) => el('pre', { className: `code-block${dark ? ' dark' : ''}`, textContent: text })

  ui.copyLine = (text) => {
    const button = ui.iconButton({ icon: 'copy', label: 'Kopyala', onClick: async () => {
      try {
        await navigator.clipboard.writeText(text)
        P.toast('Kopyalandı')
      } catch {
        P.toast('Kopyalanamadı; metni elle seçin.', { kind: 'error' })
      }
    } })
    return el('div', { className: 'copy-line' }, ui.code(text), button)
  }

  ui.chips = (items, kindFor = () => 'neutral') => el('div', { className: 'chip-list' }, items.map((item) => ui.chip(item, kindFor(item))))
})()
