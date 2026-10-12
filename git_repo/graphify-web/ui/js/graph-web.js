import { createCanvasView } from './canvas-view.js'
import { renderDetails } from './details.js'
import { el } from './dom.js'
import { buildLegend, buildResults, buildStats } from './sidebar.js'

const NODE_LIMIT = 2000
const SEARCH_DELAY_MS = 200

function buildShell() {
  const parts = {
    canvas: el('canvas', { 'aria-label': 'Bilgi grafiği' }),
    note: el('div', { class: 'gw-note', role: 'status' }),
    results: el('ul', { class: 'gw-list' }),
    legend: el('ul', { class: 'gw-list' }),
    details: el('div'),
    reportBox: el('pre', { class: 'gw-report', hidden: '' }),
    search: el('input', { type: 'search', placeholder: 'Düğüm ara…', 'aria-label': 'Düğüm ara' }),
    stats: el('dl', { class: 'gw-kv' }),
    inferredToggle: el('button', { type: 'button', 'aria-pressed': 'false' }, 'Yalnızca EXTRACTED kenarlar'),
    reportButton: el('button', { type: 'button' }, 'GRAPH_REPORT.md göster'),
  }
  const nodes = [
    el('aside', { class: 'gw-side' },
      el('div', {}, el('h3', {}, 'Arama'), parts.search, parts.results),
      el('div', {}, el('h3', {}, 'Özet'), parts.stats),
      el('div', {}, el('h3', {}, 'Topluluklar'), parts.legend),
      el('div', {}, el('h3', {}, 'Süzgeç'), parts.inferredToggle),
      el('div', {}, parts.reportButton, parts.reportBox)),
    el('section', { class: 'gw-stage' }, parts.canvas, parts.note),
    el('aside', { class: 'gw-side gw-right' }, parts.details),
  ]
  return { parts, nodes }
}

// The embeddable view. `mount(root, { api })` fills `root` and returns { destroy }.
// Standalone it is wrapped by main.js; a host panel can call it the same way (see plugin.json).
export async function mount(root, { api }) {
  const { parts, nodes } = buildShell()
  const { canvas, note, results, legend, details, reportBox, search, stats, inferredToggle, reportButton } = parts
  root.classList.add('gw-root')
  root.replaceChildren(...nodes)

  let pathFrom = null
  let hiddenCommunities = new Set()
  let hideInferred = false
  let selectSeq = 0
  let searchSeq = 0
  let timer = 0

  const view = createCanvasView(canvas, { onSelect: (id) => select(id) })
  const fail = (error) => { note.textContent = error.message }
  const applyHidden = () => view.setHidden({ communities: hiddenCommunities, inferred: hideInferred })

  // Everything the click needs is fetched first, then applied together, so a slower older
  // click can never overwrite the result of a newer one.
  async function select(id) {
    const mine = ++selectSeq
    const from = pathFrom
    pathFrom = null
    try {
      const [info, found] = await Promise.all([
        api.node(id),
        from && from !== id ? api.path(from, id).catch((error) => ({ error })) : null,
      ])
      if (mine !== selectSeq) return
      view.setHighlight(found?.nodes ?? [])
      view.setSelected(id)
      if (view.has(id)) view.focus(id)
      note.textContent = found?.error ? (found.error.status === 404 ? 'Bu iki düğüm arasında yol yok' : found.error.message)
        : found ? `En kısa yol: ${found.hops} adım` : ''
      details.replaceChildren(...renderDetails(info, {
        onPick: select,
        onStartPath: (start) => { pathFrom = start; note.textContent = 'Hedef düğümü seçin…' },
      }))
    } catch (error) { if (mine === selectSeq) fail(error) }
  }

  async function runSearch() {
    const mine = ++searchSeq
    try {
      const { results: found } = await api.search(search.value)
      if (mine === searchSeq) results.replaceChildren(...buildResults(found, select))
    } catch (error) { if (mine === searchSeq) fail(error) }
  }

  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, SEARCH_DELAY_MS) })
  inferredToggle.addEventListener('click', () => {
    hideInferred = !hideInferred
    inferredToggle.setAttribute('aria-pressed', String(hideInferred))
    applyHidden()
  })
  reportButton.addEventListener('click', async () => {
    if (!reportBox.hidden) { reportBox.hidden = true; return }
    try { reportBox.textContent = await api.report(); reportBox.hidden = false } catch (error) { fail(error) }
  })

  try {
    const [summary, graph] = await Promise.all([api.summary(), api.graph(NODE_LIMIT)])
    stats.replaceChildren(...buildStats(summary))
    legend.replaceChildren(...buildLegend(summary.communities, hiddenCommunities, (id, nowHidden) => {
      hiddenCommunities = new Set(nowHidden ? [...hiddenCommunities, id] : [...hiddenCommunities].filter((x) => x !== id))
      applyHidden()
    }))
    note.textContent = graph.truncated ? `En bağlantılı ${graph.nodes.length} / ${graph.totalNodes} düğüm gösteriliyor` : `${graph.nodes.length} düğüm`
    view.setData(graph)
  } catch (error) {
    root.replaceChildren(el('p', { class: 'gw-error', role: 'alert' }, error.message))
  }
  return { destroy: () => { clearTimeout(timer); view.destroy() } }
}
