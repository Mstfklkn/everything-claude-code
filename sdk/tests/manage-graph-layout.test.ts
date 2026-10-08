import { test, before } from 'node:test'
import assert from 'node:assert/strict'

interface Node { id: string; role: 'orchestrator' | 'subagent' | 'agent' | 'command' | 'skill' }
interface Edge { from: string; to: string }
type Layout = { positions: Record<string, { x: number; y: number }>; width: number; height: number; soloLabelY: number | null }
let layout: (graph: { nodes: Node[]; edges: Edge[] }, options?: object) => Layout

before(async () => {
  ;(globalThis as { Panel?: object }).Panel = {}
  const script = '../src/manage/ui/js/graph-layout.js' // a browser script: no type declarations
  await import(script)
  layout = (globalThis as unknown as { Panel: { graphLayout: typeof layout } }).Panel.graphLayout
})

const node = (id: string, role: Node['role'] = 'agent'): Node => ({ id, role })

test('an empty graph has a size but no positions', () => {
  const result = layout({ nodes: [], edges: [] })
  assert.deepEqual(result.positions, {})
  assert.ok(result.width > 0 && result.height > 0)
  assert.equal(result.soloLabelY, null)
})

test('subagents sit below their orchestrator and are centred under it', () => {
  const result = layout({
    nodes: [node('board', 'orchestrator'), node('a', 'subagent'), node('b', 'subagent')],
    edges: [{ from: 'board', to: 'a' }, { from: 'board', to: 'b' }],
  })
  const { board, a, b } = result.positions
  assert.ok(a.y > board.y && b.y > board.y)
  assert.equal(a.y, b.y)
  assert.notEqual(a.x, b.x)
  assert.equal(Math.round((a.x + b.x) / 2), Math.round(board.x))
})

test('a chain gets one level per hop', () => {
  const { positions } = layout({
    nodes: [node('top', 'orchestrator'), node('mid', 'orchestrator'), node('leaf', 'subagent')],
    edges: [{ from: 'top', to: 'mid' }, { from: 'mid', to: 'leaf' }],
  })
  assert.ok(positions.top.y < positions.mid.y && positions.mid.y < positions.leaf.y)
})

test('standalone agents are gathered in a grid below the tree, under a label', () => {
  const result = layout({
    nodes: [node('board', 'orchestrator'), node('a', 'subagent'), ...['s1', 's2', 's3', 's4', 's5'].map((id) => node(id))],
    edges: [{ from: 'board', to: 'a' }],
  })
  const treeBottom = Math.max(result.positions.board.y, result.positions.a.y)
  assert.ok(result.soloLabelY !== null && result.soloLabelY > treeBottom)
  for (const id of ['s1', 's2', 's3', 's4', 's5']) assert.ok(result.positions[id].y > (result.soloLabelY as number), id)
})

test('only standalone agents: no tree, no overlap', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const result = layout({ nodes: ids.map((id) => node(id)), edges: [] })
  const spots = ids.map((id) => `${result.positions[id].x},${result.positions[id].y}`)
  assert.equal(new Set(spots).size, ids.length)
})

test('a delegation cycle still places every node once', () => {
  const result = layout({
    nodes: [node('x', 'orchestrator'), node('y', 'orchestrator')],
    edges: [{ from: 'x', to: 'y' }, { from: 'y', to: 'x' }],
  })
  assert.deepEqual(Object.keys(result.positions).sort(), ['x', 'y'])
  for (const { x, y } of Object.values(result.positions)) assert.ok(Number.isFinite(x) && Number.isFinite(y))
})

test('every position stays inside the reported size', () => {
  const nodes = [node('board', 'orchestrator'), node('a', 'subagent'), node('b', 'subagent'), node('c', 'subagent'), node('solo')]
  const result = layout({ nodes, edges: ['a', 'b', 'c'].map((to) => ({ from: 'board', to })) })
  for (const { x, y } of Object.values(result.positions)) {
    assert.ok(x >= 0 && x <= result.width, `x ${x}`)
    assert.ok(y >= 0 && y <= result.height, `y ${y}`)
  }
})

test('the input graph is not mutated', () => {
  const graph = { nodes: [node('a', 'orchestrator'), node('b', 'subagent')], edges: [{ from: 'a', to: 'b' }] }
  const copy = structuredClone(graph)
  layout(graph)
  assert.deepEqual(graph, copy)
})

test('an agent that has skills joins the tree above its skills instead of the standalone grid', () => {
  const result = layout({
    nodes: [node('scout'), node('skill:tdd', 'skill'), node('lonely')],
    edges: [{ from: 'scout', to: 'skill:tdd' }],
  })
  assert.ok(result.positions.scout.y < result.positions['skill:tdd'].y)
  assert.ok((result.soloLabelY as number) > result.positions['skill:tdd'].y, 'only the unconnected agent is in the grid')
  assert.ok(result.positions.lonely.y > (result.soloLabelY as number))
})

test('a subagent with skills sits two levels below its orchestrator', () => {
  const result = layout({
    nodes: [node('boss', 'orchestrator'), node('worker', 'subagent'), node('skill:s', 'skill')],
    edges: [{ from: 'boss', to: 'worker' }, { from: 'worker', to: 'skill:s' }],
  })
  assert.ok(result.positions.boss.y < result.positions.worker.y && result.positions.worker.y < result.positions['skill:s'].y)
})
