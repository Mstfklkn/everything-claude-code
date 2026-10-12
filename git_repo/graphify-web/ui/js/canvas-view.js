import { communityColor } from './dom.js'
import { createLayout } from './layout.js'
import { attachPanZoom } from './pan-zoom.js'

const NODE_R = 5

// Draws one graph on a canvas. View coordinates are CSS pixels; the device pixel ratio is folded into the transform.
export function createCanvasView(canvas, { onSelect }) {
  const ctx = canvas.getContext('2d')
  let data = { nodes: [], edges: [] }
  let layout = null
  let view = { x: 0, y: 0, k: 1 }
  let ratio = 1
  let selected = null
  let highlight = new Set()
  let hidden = { communities: new Set(), inferred: false }
  let frame = 0
  let temperature = 0

  const visible = (n) => !hidden.communities.has(n.community)
  const colors = () => {
    const css = getComputedStyle(canvas)
    const read = (name) => css.getPropertyValue(name)
    return { text: read('--gw-text'), accent: read('--gw-accent'), edge: read('--gw-edge'), inferred: read('--gw-edge-inferred') }
  }

  function drawEdges(pos, palette) {
    for (const e of data.edges) {
      const a = layout.index.get(e.source)
      const b = layout.index.get(e.target)
      if (a === undefined || b === undefined || !visible(data.nodes[a]) || !visible(data.nodes[b])) continue
      if (hidden.inferred && e.confidence !== 'EXTRACTED') continue
      const onPath = highlight.has(e.source) && highlight.has(e.target)
      ctx.strokeStyle = onPath ? palette.accent : e.confidence === 'INFERRED' ? palette.inferred : palette.edge
      ctx.globalAlpha = onPath ? 1 : 0.45
      ctx.lineWidth = (onPath ? 2.5 : 1) / view.k
      ctx.beginPath(); ctx.moveTo(pos[a].x, pos[a].y); ctx.lineTo(pos[b].x, pos[b].y); ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  function drawNodes(pos, palette) {
    data.nodes.forEach((n, i) => {
      if (!visible(n)) return
      ctx.fillStyle = communityColor(n.community)
      ctx.beginPath(); ctx.arc(pos[i].x, pos[i].y, n.id === selected || highlight.has(n.id) ? NODE_R * 1.7 : NODE_R, 0, Math.PI * 2); ctx.fill()
      if (n.id === selected) { ctx.strokeStyle = palette.text; ctx.lineWidth = 2 / view.k; ctx.stroke() }
    })
  }

  function drawLabels(pos, palette) {
    if (view.k <= 1.4 && data.nodes.length >= 60) return
    ctx.fillStyle = palette.text
    ctx.font = `${11 / Math.max(view.k, 0.6)}px system-ui`
    data.nodes.forEach((n, i) => { if (visible(n)) ctx.fillText(n.label, pos[i].x + 8, pos[i].y + 3) })
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!layout) return
    const pos = layout.positions()
    const palette = colors()
    ctx.setTransform(view.k * ratio, 0, 0, view.k * ratio, view.x * ratio, view.y * ratio)
    drawEdges(pos, palette)
    drawNodes(pos, palette)
    drawLabels(pos, palette)
  }

  function tick() {
    if (!layout) return
    temperature = layout.run(6, temperature)
    draw()
    frame = temperature > 0.4 ? requestAnimationFrame(tick) : 0
  }

  function resize() {
    ratio = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = Math.max(Math.round(rect.width * ratio), 1)
    canvas.height = Math.max(Math.round(rect.height * ratio), 1)
    draw()
  }

  function hit(sx, sy) {
    if (!layout) return null
    const wx = (sx - view.x) / view.k
    const wy = (sy - view.y) / view.k
    const pos = layout.positions()
    const reach = (NODE_R * 2.2 / view.k) ** 2
    let best = null
    let bestD = reach
    data.nodes.forEach((n, i) => {
      const d = (pos[i].x - wx) ** 2 + (pos[i].y - wy) ** 2
      if (visible(n) && d < bestD) { bestD = d; best = n.id }
    })
    return best
  }

  attachPanZoom(canvas, {
    getView: () => view,
    setView: (next) => { view = next; draw() },
    onClick: (x, y) => { const id = hit(x, y); if (id) onSelect(id) },
  })
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)

  return {
    setData(next) {
      cancelAnimationFrame(frame)
      data = next
      layout = createLayout(next.nodes, next.edges, { width: canvas.clientWidth || 1000, height: canvas.clientHeight || 700 })
      view = { x: 0, y: 0, k: 1 }
      temperature = 30
      frame = requestAnimationFrame(tick)
    },
    setSelected(id) { selected = id; draw() },
    setHighlight(ids) { highlight = new Set(ids); draw() },
    setHidden(next) { hidden = next; draw() },
    focus(id) {
      const i = layout?.index.get(id)
      if (i === undefined) return
      const p = layout.positions()[i]
      const rect = canvas.getBoundingClientRect()
      view = { ...view, x: rect.width / 2 - p.x * view.k, y: rect.height / 2 - p.y * view.k }
      draw()
    },
    has: (id) => layout?.index.has(id) ?? false,
    destroy() { cancelAnimationFrame(frame); observer.disconnect() },
  }
}
