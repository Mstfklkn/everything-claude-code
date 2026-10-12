'use strict'

// The log of the bottom drawer: every line is an entry with a time and a level, so output, tool calls,
// status messages, errors and typed commands can be told apart, filtered and searched.
;(() => {
  const P = globalThis.Panel
  const { el, clear } = P
  const MAX_ENTRIES = 2000

  /** The level of an entry follows the style class the caller already passes (t-error, t-tool, ...). */
  const LEVELS = [
    { id: 'error', label: 'Hata', className: 't-error' },
    { id: 'warn', label: 'Uyarı', className: 't-warn' },
    { id: 'tool', label: 'Araç', className: 't-tool' },
    { id: 'info', label: 'Bilgi', className: 't-status' },
    { id: 'cmd', label: 'Komut', className: 't-cmd' },
    { id: 'result', label: 'Sonuç', className: 't-result' },
    { id: 'out', label: 'Çıktı', className: '' },
    { id: 'debug', label: 'Ayıklama', className: 't-debug' },
  ]
  const levelOf = (className) => (LEVELS.find((level) => level.className === className) || LEVELS.find((level) => level.id === 'out')).id
  const pad = (n) => String(n).padStart(2, '0')
  const clock = (at) => {
    const d = new Date(at)
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }

  const LEVEL_OF_SERVER = { error: 'error', warn: 'warn', info: 'info', debug: 'debug' }
  /** One readable line of a server record: where it came from, what happened and its details. */
  const serverText = (record) => {
    const extra = Object.entries(record.context || {}).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' ')
    return `${record.source ? `[${record.source}] ` : ''}${record.message}${extra ? `  ${extra}` : ''}`
  }

  /** Pure: which entries pass the hidden levels and the search text. */
  P.logFilter = (entries, hidden, needle) => {
    const text = needle.trim().toLowerCase()
    return entries.filter((entry) => !hidden.includes(entry.level) && (text === '' || entry.text.toLowerCase().includes(text)))
  }

  /** The plain text of entries, one per line, for copying. */
  P.logText = (entries) => entries.map((entry) => `${clock(entry.at)} [${entry.level}] ${entry.text}`).join('\n')

  /** One entry as a row: time, level label and text. */
  const rowFor = (entry) => {
    const level = LEVELS.find((l) => l.id === entry.level)
    return el('div', { className: `log-row lvl-${entry.level} ${level.className}`.trim(), dataset: { level: entry.level } },
      el('time', { textContent: clock(entry.at) }),
      el('span', { className: 'log-level', textContent: level.label }),
      el('span', { className: 'log-text', textContent: entry.text }))
  }

  /** Builds the log inside `list`, with its filter bar in `bar`. Entries are never changed, only replaced. */
  /** `follows()` says whether the view sticks to the newest line (the drawer's jump button turns it off). */
  P.createLog = ({ list, bar, follows = () => true }) => {
    let entries = []
    let remote = null
    let hidden = []
    let needle = ''

    const search = el('input', { type: 'search', className: 'log-search', placeholder: 'Günlükte ara', attrs: { 'aria-label': 'Günlükte ara' } })
    const chips = el('div', { className: 'log-levels', attrs: { role: 'group', 'aria-label': 'Seviye süzgeci' } })
    const count = el('span', { className: 'log-count' })
    bar.replaceChildren(chips, search, count)

    // While the server log is shown, the filters and the search work on its records instead of the local ones.
    const current = () => remote ?? entries
    const visible = () => P.logFilter(current(), hidden, needle)

    function drawChips() {
      clear(chips)
      for (const level of LEVELS) {
        const n = current().filter((entry) => entry.level === level.id).length
        if (n === 0 && !hidden.includes(level.id)) continue
        const off = hidden.includes(level.id)
        chips.append(el('button', { type: 'button', className: `log-chip lvl-${level.id}${off ? ' off' : ''}`, textContent: `${level.label} ${n}`, attrs: { 'aria-pressed': String(!off), title: off ? `${level.label} satırlarını göster` : `${level.label} satırlarını gizle` }, onclick: () => {
          hidden = off ? hidden.filter((id) => id !== level.id) : [...hidden, level.id]
          redraw()
        } }))
      }
    }

    function redraw() {
      const shown = visible()
      list.replaceChildren(...shown.map(rowFor))
      count.textContent = shown.length === current().length ? `${current().length} satır` : `${shown.length} / ${current().length} satır`
      drawChips()
      if (follows()) list.scrollTop = list.scrollHeight
    }

    search.oninput = () => {
      needle = search.value
      redraw()
    }

    return {
      add(text, className = '') {
        const entry = { at: Date.now(), level: levelOf(className), text: String(text) }
        entries = [...entries, entry].slice(-MAX_ENTRIES)
        if (remote !== null) return
        if (visible().includes(entry)) {
          list.append(rowFor(entry))
          while (list.childElementCount > MAX_ENTRIES) list.firstElementChild.remove()
          count.textContent = hidden.length === 0 && needle === '' ? `${entries.length} satır` : `${visible().length} / ${entries.length} satır`
          drawChips()
          if (follows()) list.scrollTop = list.scrollHeight
        } else count.textContent = `${visible().length} / ${entries.length} satır`
      },
      clear() {
        entries = []
        if (remote === null) redraw()
      },
      /** Shows server records (newest last) instead of the local entries; null goes back to the local ones. */
      showRemote(records) {
        remote = records === null ? null : records.map((record) => ({ at: Date.parse(record.timestamp) || 0, level: record.level in LEVEL_OF_SERVER ? LEVEL_OF_SERVER[record.level] : 'out', text: serverText(record) }))
        redraw()
      },
      text: () => P.logText(visible()),
      size: () => entries.length,
      isRemote: () => remote !== null,
    }
  }
})()
