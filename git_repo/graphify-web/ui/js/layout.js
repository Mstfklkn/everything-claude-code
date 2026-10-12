// Force-directed layout with grid-bucketed repulsion, so cost stays near O(n) instead of O(n^2).
// Positions are replaced each step; the input arrays are never touched.
const CELL = 70

function buildGrid(pos) {
  const grid = new Map()
  pos.forEach((p, i) => {
    const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(i)
    else grid.set(key, [i])
  })
  return grid
}

function repel(pos, force) {
  const grid = buildGrid(pos)
  pos.forEach((p, i) => {
    const cx = Math.floor(p.x / CELL)
    const cy = Math.floor(p.y / CELL)
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j <= i) continue
          const vx = p.x - pos[j].x || (i - j) * 0.01
          const vy = p.y - pos[j].y || 0.01
          const push = 1800 / Math.max(vx * vx + vy * vy, 1)
          force[i].x += vx * push; force[i].y += vy * push
          force[j].x -= vx * push; force[j].y -= vy * push
        }
      }
    }
  })
}

function attract(pos, pairs, force) {
  const pull = 0.02
  for (const [a, b] of pairs) {
    const vx = pos[b].x - pos[a].x
    const vy = pos[b].y - pos[a].y
    force[a].x += vx * pull; force[a].y += vy * pull
    force[b].x -= vx * pull; force[b].y -= vy * pull
  }
}

function initialPositions(count, width, height) {
  const radius = Math.sqrt(count) * 18 + 60
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / Math.max(count, 1)) * Math.PI * 2 * 7
    const r = radius * Math.sqrt((i + 1) / Math.max(count, 1))
    return { x: width / 2 + Math.cos(angle) * r, y: height / 2 + Math.sin(angle) * r }
  })
}

export function createLayout(nodes, edges, { width = 1000, height = 700 } = {}) {
  const index = new Map(nodes.map((n, i) => [n.id, i]))
  const pairs = edges
    .map((e) => [index.get(e.source), index.get(e.target)])
    .filter(([a, b]) => a !== undefined && b !== undefined && a !== b)
  let pos = initialPositions(nodes.length, width, height)

  const step = (temperature) => {
    const force = pos.map(() => ({ x: 0, y: 0 }))
    repel(pos, force)
    attract(pos, pairs, force)
    pos = pos.map((p, i) => {
      const fx = force[i].x + (width / 2 - p.x) * 0.002
      const fy = force[i].y + (height / 2 - p.y) * 0.002
      const len = Math.hypot(fx, fy) || 1
      const move = Math.min(len, temperature)
      return { x: p.x + (fx / len) * move, y: p.y + (fy / len) * move }
    })
  }

  return {
    index,
    positions: () => pos,
    // Runs `iterations` steps with cooling; returns the remaining temperature.
    run(iterations, startTemperature) {
      let t = startTemperature
      for (let i = 0; i < iterations; i += 1) { step(t); t *= 0.97 }
      return t
    },
  }
}
