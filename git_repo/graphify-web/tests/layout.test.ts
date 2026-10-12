import assert from 'node:assert/strict'
import { test } from 'node:test'

// The layout is a browser module but has no DOM dependency, so it is tested here directly.
// @ts-expect-error plain JS module without types
import { createLayout } from '../ui/js/layout.js'

const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}` }))
const edges = nodes.slice(1).map((n, i) => ({ source: `n${i}`, target: n.id }))

test('layout returns finite positions for every node and ignores bad edges', () => {
  const layout = createLayout(nodes, [...edges, { source: 'x', target: 'n1' }, { source: 'n1', target: 'n1' }])
  layout.run(40, 30)
  const pos = layout.positions()
  assert.equal(pos.length, 30)
  assert.ok(pos.every((p: { x: number; y: number }) => Number.isFinite(p.x) && Number.isFinite(p.y)))
})

test('layout does not mutate its inputs and separates overlapping nodes', () => {
  const frozen = Object.freeze(nodes.map((n) => Object.freeze({ ...n })))
  const layout = createLayout(frozen, Object.freeze(edges))
  const before = layout.positions()
  layout.run(20, 30)
  assert.notEqual(layout.positions(), before)
  const [a, b] = layout.positions()
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 1)
})

test('empty graph is fine', () => {
  const layout = createLayout([], [])
  layout.run(5, 10)
  assert.deepEqual(layout.positions(), [])
})
