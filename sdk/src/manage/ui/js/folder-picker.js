'use strict'

// A folder picker in the spirit of the Finder: a path bar, a list of folders to open, check boxes to choose,
// and the chosen folders as chips. It only browses the project (the server refuses anything else).
;(() => {
  const P = globalThis.Panel
  const { el, clear, ui } = P
  const ROOT_LABEL = 'Depo'

  const covers = (chosen, path) => chosen.some((folder) => path === folder || path.startsWith(`${folder}/`))
  const without = (list, item) => list.filter((entry) => entry !== item)
  const withItem = (list, item) => (list.includes(item) ? list : [...list, item])

  /** The path bar's parts for a folder path: the repository, then each folder down to it. */
  const crumbsOf = (path) => {
    const parts = path === '' ? [] : path.split('/')
    return [{ label: ROOT_LABEL, path: '' }, ...parts.map((part, index) => ({ label: part, path: parts.slice(0, index + 1).join('/') }))]
  }

  /** Resolves with the chosen folders (repository-relative), or null when the person cancels. */
  P.folderPicker = async ({ title = 'Klasör seç', initial = [], confirmLabel = 'Kaydet' } = {}) => {
    let chosen = [...initial]
    let view = { path: '', parent: null, entries: [], truncated: false }
    let filter = ''
    let error = ''
    let loading = true

    const crumbs = el('nav', { className: 'picker-path', attrs: { 'aria-label': 'Klasör yolu' } })
    const list = el('div', { className: 'picker-list', attrs: { role: 'list' } })
    const chips = el('div', { className: 'picker-chosen' })
    const search = ui.input({ placeholder: 'Bu klasörde ara', attrs: { 'aria-label': 'Bu klasörde ara' } })
    const typed = ui.input({ placeholder: 'ya da yolu yazın, örn. sdk/src', attrs: { 'aria-label': 'Klasör yolu yaz' } })
    const addTyped = ui.button({ label: 'Ekle', small: true, onClick: () => {
      const value = typed.value.trim().replace(/^\.?\/+|\/+$/g, '')
      if (value) chosen = withItem(chosen, value)
      typed.value = ''
      drawChosen()
      drawList()
    } })
    const up = ui.button({ label: 'Üst klasör', icon: 'up', small: true, onClick: () => go(view.parent ?? '') })

    let latest = 0
    async function go(path) {
      // Only the newest request may change the view: a slow answer to an earlier click is dropped.
      const mine = ++latest
      loading = true
      error = ''
      drawList()
      try {
        const next = await P.api('GET', `/api/graphify/browse?path=${encodeURIComponent(path)}`, undefined, { admin: true })
        if (mine !== latest) return
        view = next
      } catch (failure) {
        if (mine !== latest) return
        error = failure.message
      }
      loading = false
      drawCrumbs()
      drawList()
    }

    function drawCrumbs() {
      clear(crumbs)
      const items = crumbsOf(view.path)
      items.forEach((item, index) => {
        if (index > 0) crumbs.append(el('span', { className: 'picker-sep', textContent: '›', attrs: { 'aria-hidden': 'true' } }))
        const last = index === items.length - 1
        crumbs.append(el('button', { type: 'button', className: `picker-crumb${last ? ' current' : ''}`, textContent: item.label, onclick: () => go(item.path), attrs: last ? { 'aria-current': 'page' } : {} }))
      })
      up.disabled = view.parent === null
    }

    function row(entry) {
      const selected = chosen.includes(entry.path)
      const inherited = !selected && covers(chosen, entry.path)
      const box = el('input', { type: 'checkbox', checked: selected, attrs: { 'aria-label': `${entry.name} klasörünü seç` }, onchange: () => {
        chosen = selected ? without(chosen, entry.path) : withItem(chosen, entry.path)
        drawChosen()
        drawList()
      } })
      return el('div', { className: `picker-row${selected ? ' selected' : ''}`, attrs: { role: 'listitem' } },
        box,
        el('button', { type: 'button', className: 'picker-open', title: `${entry.name} klasörünü aç`, onclick: () => go(entry.path) },
          P.icon('empty', 20),
          el('span', { className: 'picker-name', textContent: entry.name }),
          inherited ? el('span', { className: 'chip', textContent: 'üst klasör izinli' }) : null,
          entry.hasChildren ? el('span', { className: 'picker-go', textContent: '›', attrs: { 'aria-hidden': 'true' } }) : null))
    }

    function drawList() {
      clear(list)
      if (loading) return list.append(ui.skeleton(4))
      if (error) return list.append(ui.banner('error', error))
      const needle = filter.trim().toLowerCase()
      const shown = view.entries.filter((entry) => entry.name.toLowerCase().includes(needle))
      if (shown.length === 0) list.append(el('p', { className: 'muted picker-empty', textContent: view.entries.length === 0 ? 'Bu klasörde alt klasör yok.' : 'Eşleşen klasör yok.' }))
      shown.forEach((entry) => list.append(row(entry)))
      if (view.truncated) list.append(el('p', { className: 'muted picker-empty', textContent: 'Çok fazla klasör var; yalnızca ilk 500 gösterildi. Aramayı ya da yolu yazmayı kullanın.' }))
      if (view.path !== '') {
        const here = chosen.includes(view.path)
        list.append(el('div', { className: 'picker-here' }, ui.button({ label: here ? 'Bu klasör ekli' : 'Bu klasörü ekle', icon: here ? 'check' : 'add', small: true, disabled: here, onClick: () => { chosen = withItem(chosen, view.path); drawChosen(); drawList() } })))
      }
    }

    function drawChosen() {
      clear(chips)
      if (chosen.length === 0) return chips.append(el('span', { className: 'muted', textContent: 'Seçili klasör yok; Graphify hiçbir klasörü analiz edemez.' }))
      chosen.forEach((path) => chips.append(el('span', { className: 'chip picker-chip' }, path, el('button', { type: 'button', className: 'picker-x', title: `${path} klasörünü kaldır`, textContent: '×', onclick: () => { chosen = without(chosen, path); drawChosen(); drawList() }, attrs: { 'aria-label': `${path} klasörünü kaldır` } }))))
    }

    search.oninput = () => { filter = search.value; drawList() }
    typed.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); addTyped.click() } }

    const body = el('div', { className: 'picker stack' },
      ui.banner('warning', 'Graphify yalnızca seçtiğiniz klasörleri ve altlarını analiz edebilir. Çıkan grafikteki dosya ve sembol adlarını panel anahtarı olan herkes okuyabilir; gizli dosya içeren klasörleri eklemeyin.'),
      el('div', { className: 'picker-bar' }, up, crumbs),
      search,
      list,
      el('div', { className: 'picker-title', textContent: 'Seçilenler' }),
      chips,
      el('div', { className: 'picker-typed' }, typed, addTyped))
    drawChosen()
    drawCrumbs()
    const closed = P.dialog({ title, body, confirmLabel })
    go('')
    return (await closed) ? chosen : null
  }
})()
