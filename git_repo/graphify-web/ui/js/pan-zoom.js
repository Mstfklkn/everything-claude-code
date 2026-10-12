// Pan, zoom and click detection in CSS pixels. The view object is replaced, never mutated.
const CLICK_SLOP = 3

export function attachPanZoom(canvas, { getView, setView, onClick }) {
  let drag = null
  const end = () => { drag = null }

  canvas.addEventListener('pointerdown', (e) => {
    drag = { startX: e.offsetX, startY: e.offsetY, x: e.offsetX, y: e.offsetY, moved: false }
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.buttons === 0) { end(); return }
    const view = getView()
    const moved = drag.moved || Math.abs(e.offsetX - drag.startX) + Math.abs(e.offsetY - drag.startY) > CLICK_SLOP
    setView({ ...view, x: view.x + e.offsetX - drag.x, y: view.y + e.offsetY - drag.y })
    drag = { ...drag, x: e.offsetX, y: e.offsetY, moved }
  })
  canvas.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) onClick(e.offsetX, e.offsetY)
    end()
  })
  canvas.addEventListener('pointercancel', end)
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    const view = getView()
    const k = Math.min(Math.max(view.k * Math.exp(-e.deltaY * 0.0015), 0.1), 8)
    setView({ k, x: e.offsetX - ((e.offsetX - view.x) / view.k) * k, y: e.offsetY - ((e.offsetY - view.y) / view.k) * k })
  }, { passive: false })
}
