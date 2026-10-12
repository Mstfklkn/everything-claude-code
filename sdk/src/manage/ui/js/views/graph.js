'use strict'

// Agent graph: orchestrators, their subagents and standalone agents as an interactive diagram.
// Hover to trace connections, click for details, drag nodes, scroll to zoom, drag the background to pan.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const NS = 'http://www.w3.org/2000/svg'

  const ROLES = { orchestrator: 'Orkestratör', subagent: 'Alt ajan', agent: 'Bağımsız', command: 'Komut', skill: 'Skill' }
  const KIND_LABEL = { builtin: 'Yerleşik', unavailable: 'Kullanılamaz' }
  const FILTERS = [['all', 'Hepsi'], ['orchestrator', 'Orkestratör'], ['subagent', 'Alt ajan'], ['agent', 'Bağımsız'], ['command', 'Komut'], ['skill', 'Skill']]
  const ZOOM_STEP = 1.25
  const MIN_SCALE = 0.3
  const MAX_SCALE = 3
  const DRAG_THRESHOLD = 4
  const LABEL_CHARS = 22

  const svg = (tag, attrs = {}, ...children) => {
    const node = document.createElementNS(NS, tag)
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value))
    for (const child of children.flat()) if (child) node.append(child)
    return node
  }
  const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
  const CHIP_KIND = { orchestrator: 'info', subagent: 'success', agent: 'neutral', command: 'warning', skill: 'neutral' }
  const roleChip = (node) => (KIND_LABEL[node.kind] ? ui.chip(`${KIND_LABEL[node.kind]} · ${ROLES[node.role]}`, 'neutral') : ui.chip(ROLES[node.role], CHIP_KIND[node.role]))
  /** The page of the node's file, or null for nodes that have none (Claude Code's own subagents). */
  const filePage = (node) => ({ command: `#/komutlar/${node.id.slice(1)}`, skill: `#/skiller/${node.id.slice('skill:'.length)}`, agent: `#/ajanlar/${node.id}` })[node.kind] ?? null
  const subLabel = (node) => {
    if (node.kind === 'unavailable') return 'Bu sandbox\'ta yok'
    if (node.kind === 'builtin') return node.role === 'subagent' ? 'Yerleşik · alt ajan' : 'Yerleşik'
    return node.role === 'orchestrator' || node.role === 'command' ? `${ROLES[node.role]} · ${node.delegates.length} ajan` : ROLES[node.role]
  }
  const hashFor = ({ showCommands, showSkills }) => {
    const params = [...(showCommands ? ['komutlar=1'] : []), ...(showSkills ? ['skiller=1'] : [])]
    return `#/graf${params.length > 0 ? `?${params.join('&')}` : ''}`
  }

  // What survives a redraw after an edit: the selection, edit mode and any positions the user dragged.
  const keep = { selected: null, edit: false, positions: new Map() }

  function arrowMarker(id, className) {
    return svg('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, svg('path', { d: 'M0 0 10 5 0 10z', class: className }))
  }

  function edgePath(from, to, layout) {
    const y1 = from.y + layout.nodeH / 2
    const y2 = to.y - layout.nodeH / 2
    const mid = (y1 + y2) / 2
    return `M${from.x} ${y1} C${from.x} ${mid} ${to.x} ${mid} ${to.x} ${y2}`
  }

  /** The detail panel when nothing is selected: counts of what the graph holds. */
  function overviewCard(graph) {
    const own = graph.nodes.filter((n) => n.kind !== 'builtin' && n.kind !== 'unavailable')
    const count = (role) => own.filter((n) => n.role === role).length
    const rows = ['orchestrator', 'subagent', 'agent', 'command', 'skill'].filter((role) => (role !== 'command' && role !== 'skill') || count(role) > 0).map((role) => [ROLES[role], String(count(role))])
    const builtins = graph.nodes.filter((n) => n.kind === 'builtin').length
    return ui.card({ title: 'Ayrıntı' }, el('p', { className: 'muted', textContent: 'Bir düğüme tıklayın. Üzerine gelince bağlantıları vurgulanır; sürükleyerek yerini değiştirebilirsiniz.' }), ui.kv([...rows, ['Yerleşik', String(builtins)], ['Bağlantı', String(graph.edges.length)]]))
  }

  /** The row of buttons that go to the nodes in `ids`. */
  function listOf(title, ids, select) {
    if (ids.length === 0) return null
    return el('div', { className: 'graph-links' }, el('div', { className: 'muted', textContent: title }), el('div', { className: 'graph-link-row' }, ids.map((id) => ui.button({ label: id, small: true, onClick: () => select(id) }))))
  }

  /** The detail panel of one node: what it is, what it may use, who it calls and who calls it. */
  function nodeCard(node, { graph, select, refresh }) {
    const tools = node.tools.length === 0 ? [ui.chip('Tüm araçlar (belirtilmemiş)', 'warning')] : node.tools.map((tool) => ui.chip(tool, 'neutral', { mono: true }))
    const isAgent = node.kind === 'agent'
    const page = filePage(node)
    const skillChips = isAgent && node.skills.length > 0 && !keep.edit ? [el('div', { className: 'muted', textContent: 'Skill\'ler' }), el('div', { className: 'tool-cell' }, node.skills.map((skill) => ui.chip(skill)))] : []
    return ui.card(
      { title: node.id, actions: roleChip(node) },
      el('p', { textContent: node.description }),
      node.risky ? ui.banner('warning', 'Yazma, komut çalıştırma veya ağ yetkisi var.') : null,
      isAgent ? el('div', { className: 'muted', textContent: 'Araçlar' }) : null,
      isAgent ? el('div', { className: 'tool-cell' }, tools) : null,
      skillChips,
      listOf(node.kind === 'command' ? 'Çağırdığı ajanlar' : 'Çağırır', node.delegates, select),
      listOf('Çağıran', node.delegatedBy, select),
      isAgent && keep.edit ? P.graphEdit.controls(node, graph, { onSaved: refresh }) : null,
      el('div', { className: 'btn-row' }, page ? ui.button({ label: 'Dosyayı aç', icon: 'open', onClick: () => P.go(page) }) : null, ui.button({ label: 'Seçimi kaldır', variant: 'text', onClick: () => select(null) })),
    )
  }

  /** One node as an SVG group (its listeners are added by the caller, which knows the state). */
  function nodeElement(node, base) {
    return svg(
      'g',
      { class: `g-node ${node.role} kind-${node.kind}`, tabindex: 0, role: 'button', 'aria-label': `${node.id}, ${ROLES[node.role]}` },
      svg('title', {}, document.createTextNode(`${node.id}: ${node.description}`)),
      svg('rect', { width: base.nodeW, height: base.nodeH, rx: 10 }),
      svg('text', { class: 'g-name', x: base.nodeW / 2, y: 27 }, document.createTextNode(short(node.id, LABEL_CHARS))),
      svg('text', { class: 'g-sub', x: base.nodeW / 2, y: 46 }, document.createTextNode(subLabel(node))),
      node.risky ? svg('circle', { class: 'g-risk', cx: base.nodeW - 12, cy: 12, r: 5 }, svg('title', {}, document.createTextNode('Yazma, komut veya ağ yetkisi'))) : null,
    )
  }

  /** The key of the colours: the roles that are drawn, the built-ins and the risk dot. */
  function legendOf(flags) {
    const roles = ['orchestrator', 'subagent', 'agent', ...(flags.showCommands ? ['command'] : []), ...(flags.showSkills ? ['skill'] : [])]
    return el('div', { className: 'graph-legend' }, [...roles.map((role) => el('span', { className: `legend-item ${role}` }, el('i'), ROLES[role])), el('span', { className: 'legend-item kind-builtin' }, el('i'), 'Yerleşik'), el('span', { className: 'legend-item risk' }, el('i'), 'Yetkili araç')])
  }

  /** Pan, zoom and fit of the canvas: they change `state.view` (replaced, never edited) and the SVG's viewBox. */
  function viewControls(canvas, state, base) {
    const applyView = () => canvas.setAttribute('viewBox', `${state.view.x} ${state.view.y} ${state.view.w} ${state.view.h}`)
    const scale = () => state.view.w / (canvas.getBoundingClientRect().width || state.view.w)
    const zoomAt = (factor, cx = state.view.x + state.view.w / 2, cy = state.view.y + state.view.h / 2) => {
      const w = Math.min(Math.max(state.view.w / factor, base.width / MAX_SCALE), base.width / MIN_SCALE)
      const ratio = w / state.view.w
      state.view = { x: cx - (cx - state.view.x) * ratio, y: cy - (cy - state.view.y) * ratio, w, h: state.view.h * ratio }
      applyView()
    }
    const fit = () => {
      state.view = { x: 0, y: 0, w: base.width, h: base.height }
      applyView()
    }
    const toPoint = (event) => {
      const rect = canvas.getBoundingClientRect()
      return { x: state.view.x + (event.clientX - rect.left) * scale(), y: state.view.y + (event.clientY - rect.top) * scale() }
    }
    function startPan(event) {
      if (event.button !== undefined && event.button !== 0) return
      const origin = { x: event.clientX, y: event.clientY }
      const from = state.view
      const move = (e) => {
        state.view = { ...from, x: from.x - (e.clientX - origin.x) * scale(), y: from.y - (e.clientY - origin.y) * scale() }
        applyView()
      }
      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop)
    }
    return { applyView, scale, zoomAt, fit, toPoint, startPan }
  }

  function build(graph, flags) {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    const base = P.graphLayout(graph)
    const dragged = Object.fromEntries(Object.entries(base.positions).map(([id, spot]) => [id, keep.positions.get(id) ?? spot]))
    const state = { positions: dragged, selected: byId.has(keep.selected) ? keep.selected : null, adding: false, hover: null, role: 'all', query: '', view: { x: 0, y: 0, w: base.width, h: base.height } }

    const canvas = svg('svg', { class: 'g-svg', role: 'group', 'aria-label': 'Ajan grafı', preserveAspectRatio: 'xMidYMid meet' })
    const edgeLayer = svg('g', { class: 'g-edges' })
    const nodeLayer = svg('g', { class: 'g-nodes' })
    const edgeEls = graph.edges.map((edge) => ({ edge, node: svg('path', { class: 'g-edge', 'marker-end': 'url(#g-arrow)' }) }))
    const nodeEls = new Map()
    const detail = el('div', { className: 'graph-detail' })
    const { applyView, scale, zoomAt, fit, toPoint, startPan } = viewControls(canvas, state, base)

    const place = (id) => nodeEls.get(id)?.setAttribute('transform', `translate(${state.positions[id].x - base.nodeW / 2} ${state.positions[id].y - base.nodeH / 2})`)
    const placeEdges = () => edgeEls.forEach(({ edge, node }) => node.setAttribute('d', edgePath(state.positions[edge.from], state.positions[edge.to], base)))

    const matches = (node) => {
      const q = state.query.trim().toLowerCase()
      return (state.role === 'all' || node.role === state.role) && (q === '' || node.id.toLowerCase().includes(q) || node.description.toLowerCase().includes(q))
    }
    const related = (id) => {
      const node = byId.get(id)
      return new Set([id, ...node.delegates, ...node.delegatedBy, ...node.skills.map((skill) => `skill:${skill}`)])
    }

    function paint() {
      const focus = state.hover ?? state.selected
      const near = focus ? related(focus) : null
      for (const [id, node] of nodeEls) {
        node.classList.toggle('selected', id === state.selected)
        node.classList.toggle('dim', near !== null && !near.has(id))
        node.classList.toggle('filtered', !matches(byId.get(id)))
      }
      for (const { edge, node } of edgeEls) {
        const active = focus !== null && (edge.from === focus || edge.to === focus)
        node.classList.toggle('active', active)
        node.classList.toggle('dim', focus !== null && !active)
        node.setAttribute('marker-end', active ? 'url(#g-arrow-active)' : 'url(#g-arrow)')
      }
    }

    const refresh = () => P.go(location.hash)
    const select = (id) => {
      state.selected = id
      keep.selected = id
      state.adding = false
      paint()
      renderDetail()
    }

    function renderDetail() {
      P.clear(detail)
      if (state.adding) {
        detail.append(P.graphEdit.addForm(graph, { onCreated: (name) => { keep.selected = name; refresh() }, onCancel: () => { state.adding = false; renderDetail() } }))
        return
      }
      const node = state.selected ? byId.get(state.selected) : null
      detail.append(node ? nodeCard(node, { graph, select, refresh }) : overviewCard(graph))
    }

    // ---- gestures ----

    function startDrag(event, id) {
      if (event.button !== undefined && event.button !== 0) return
      event.stopPropagation()
      const origin = { x: event.clientX, y: event.clientY }
      const start = state.positions[id]
      let moved = false
      const move = (e) => {
        const dx = e.clientX - origin.x
        const dy = e.clientY - origin.y
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        moved = true
        state.positions = { ...state.positions, [id]: { x: start.x + dx * scale(), y: start.y + dy * scale() } }
        place(id)
        placeEdges()
      }
      const stop = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop)
        if (moved) keep.positions.set(id, state.positions[id])
        else select(state.selected === id ? null : id)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop)
    }

    // ---- nodes and edges ----

    for (const node of graph.nodes) {
      const group = nodeElement(node, base)
      group.addEventListener('pointerdown', (event) => startDrag(event, node.id))
      group.addEventListener('mouseenter', () => { state.hover = node.id; paint() })
      group.addEventListener('mouseleave', () => { state.hover = null; paint() })
      group.addEventListener('focus', () => { state.hover = node.id; paint() })
      group.addEventListener('blur', () => { state.hover = null; paint() })
      group.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          select(state.selected === node.id ? null : node.id)
        }
      })
      nodeEls.set(node.id, group)
      nodeLayer.append(group)
    }
    edgeEls.forEach(({ node }) => edgeLayer.append(node))

    const sectionLabel = base.soloLabelY === null ? null : svg('text', { class: 'g-section', x: 40, y: base.soloLabelY }, document.createTextNode('Bağımsız ajanlar'))
    const background = svg('rect', { class: 'g-bg', x: -5000, y: -5000, width: 10000 + base.width, height: 10000 + base.height })
    background.addEventListener('pointerdown', (event) => {
      startPan(event)
      if (state.selected) select(null)
    })
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault()
      const at = toPoint(event)
      zoomAt(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, at.x, at.y)
    }, { passive: false })
    canvas.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') select(null)
    })
    canvas.append(svg('defs', {}, arrowMarker('g-arrow', 'g-arrow'), arrowMarker('g-arrow-active', 'g-arrow-active')), background, sectionLabel, edgeLayer, nodeLayer)

    for (const node of graph.nodes) place(node.id)
    placeEdges()
    applyView()
    paint()
    renderDetail()

    // ---- toolbar ----

    const search = el('input', { type: 'search', className: 'input', placeholder: 'Ajan ara', attrs: { 'aria-label': 'Ajan ara', autocomplete: 'off' }, oninput: () => { state.query = search.value; paint() } })
    const filterButtons = FILTERS.map(([value, label]) => {
      const button = ui.button({ label, small: true, onClick: () => { state.role = value; filterButtons.forEach((b) => b.classList.toggle('on', b.dataset.value === value)); paint() } })
      button.dataset.value = value
      button.classList.toggle('on', value === state.role)
      return button
    })
    const resetLayout = () => {
      keep.positions.clear()
      state.positions = base.positions
      graph.nodes.forEach((node) => place(node.id))
      placeEdges()
      fit()
    }
    const toggle = (label, name, checked, onchange) => el('label', { className: 'check graph-toggle' }, el('input', { type: 'checkbox', name, checked, onchange: (event) => onchange(event.target.checked) }), ` ${label}`)
    const toggles = [
      toggle('Komutları göster', 'show-commands', flags.showCommands, (on) => P.go(hashFor({ ...flags, showCommands: on }))),
      toggle('Skill\'leri göster', 'show-skills', flags.showSkills, (on) => P.go(hashFor({ ...flags, showSkills: on }))),
      toggle('Düzenle', 'edit-mode', keep.edit, (on) => { keep.edit = on; refresh() }),
    ]
    const addAgent = keep.edit ? ui.button({ label: 'Ajan ekle', small: true, icon: 'add', testid: 'add-agent', onClick: () => { state.adding = true; renderDetail() } }) : null
    const toolbar = el('div', { className: 'graph-toolbar' }, search, toggles, addAgent, el('div', { className: 'graph-filters', attrs: { role: 'group', 'aria-label': 'Rol filtresi' } }, filterButtons), el('span', { className: 'grow' }),
      ui.iconButton({ icon: 'add', label: 'Yakınlaştır', onClick: () => zoomAt(ZOOM_STEP) }),
      ui.iconButton({ icon: 'close', label: 'Uzaklaştır', onClick: () => zoomAt(1 / ZOOM_STEP) }),
      ui.button({ label: 'Sığdır', small: true, onClick: fit }),
      ui.button({ label: 'Yerleşimi sıfırla', small: true, icon: 'restart', onClick: resetLayout }))
    const legend = legendOf(flags)

    return el('div', { className: 'graph-layout' }, el('div', { className: 'graph-main' }, toolbar, el('div', { className: 'graph-canvas' }, canvas), legend), detail)
  }

  P.route(/^\/graf$/, async ({ query }) => {
    const flags = { showCommands: query.get('komutlar') === '1', showSkills: query.get('skiller') === '1' }
    const params = [...(flags.showCommands ? ['commands=1'] : []), ...(flags.showSkills ? ['skills=1'] : [])]
    const graph = await P.api('GET', `/api/graph/agents${params.length > 0 ? `?${params.join('&')}` : ''}`)
    const header = ui.pageHeader({ title: 'Ajan Grafı', subtitle: 'Yönetim sistemindeki tüm ajanlar: dosya ajanları, orkestratörlerin alt ajanları, Claude Code yerleşikleri ve (isteğe bağlı) komutlar ile skill\'ler. Düzenle ile alt ajan, skill ve yeni ajan ekleyin.', actions: ui.button({ label: 'Yenile', icon: 'refresh', onClick: () => P.go('#/graf') }) })
    const missing = graph.missing.length === 0 ? null : ui.banner('warning', `Bulunamayan alt ajan veya skill: ${graph.missing.map((m) => `${m.from} → ${m.to}`).join(', ')}`)
    if (!graph.nodes.some((node) => node.kind === 'agent')) return { node: el('div', { className: 'content-inner' }, header, ui.card({}, ui.empty({ icon: 'agent', title: 'Ajan yok', text: 'agents/ klasöründe ajan dosyası bulunamadı.' }))) }
    return { node: el('div', { className: 'content-inner' }, header, missing, build(graph, flags)) }
  })
})()
