import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildAgentGraph, type GraphAgent } from '../src/manage/graph.ts'

const agent = (name: string, extra: Partial<GraphAgent> = {}): GraphAgent => ({ name, description: `${name} agent`, tools: ['Read', 'Grep'], ...extra })

test('an empty roster gives an empty graph', () => {
  assert.deepEqual(buildAgentGraph([]), { nodes: [], edges: [], missing: [] })
})

test('agents without delegates are plain agents with no edges', () => {
  const graph = buildAgentGraph([agent('planner'), agent('architect')])
  assert.deepEqual(graph.nodes.map((n) => [n.id, n.role]), [['planner', 'agent'], ['architect', 'agent']])
  assert.deepEqual(graph.edges, [])
})

test('delegates become edges, orchestrators and subagents', () => {
  const graph = buildAgentGraph([
    agent('review-board', { delegates: ['architect', 'code-reviewer'] }),
    agent('architect'),
    agent('code-reviewer'),
    agent('planner'),
  ])
  assert.deepEqual(graph.edges, [{ from: 'review-board', to: 'architect' }, { from: 'review-board', to: 'code-reviewer' }])
  const roles = Object.fromEntries(graph.nodes.map((n) => [n.id, n.role]))
  assert.deepEqual(roles, { 'review-board': 'orchestrator', architect: 'subagent', 'code-reviewer': 'subagent', planner: 'agent' })
  const board = graph.nodes.find((n) => n.id === 'review-board')
  assert.deepEqual(board?.delegates, ['architect', 'code-reviewer'])
  assert.deepEqual(graph.nodes.find((n) => n.id === 'architect')?.delegatedBy, ['review-board'])
})

test('a delegate that does not exist is reported, not drawn', () => {
  const graph = buildAgentGraph([agent('boss', { delegates: ['ghost', 'worker'] }), agent('worker')])
  assert.deepEqual(graph.edges, [{ from: 'boss', to: 'worker' }])
  assert.deepEqual(graph.missing, [{ from: 'boss', to: 'ghost' }])
  assert.deepEqual(graph.nodes.find((n) => n.id === 'boss')?.delegates, ['worker'])
})

test('self-delegation and duplicate delegates make one edge at most', () => {
  const graph = buildAgentGraph([agent('a', { delegates: ['a', 'b', 'b'] }), agent('b')])
  assert.deepEqual(graph.edges, [{ from: 'a', to: 'b' }])
})

test('an agent that is both delegated to and delegating stays an orchestrator', () => {
  const graph = buildAgentGraph([agent('top', { delegates: ['mid'] }), agent('mid', { delegates: ['leaf'] }), agent('leaf')])
  assert.equal(graph.nodes.find((n) => n.id === 'mid')?.role, 'orchestrator')
  assert.deepEqual(graph.nodes.find((n) => n.id === 'mid')?.delegatedBy, ['top'])
})

test('a delegation cycle does not crash and keeps both edges', () => {
  const graph = buildAgentGraph([agent('x', { delegates: ['y'] }), agent('y', { delegates: ['x'] })])
  assert.equal(graph.edges.length, 2)
})

test('risky tools and undeclared tools are flagged', () => {
  const graph = buildAgentGraph([agent('safe'), agent('writer', { tools: ['Read', 'Write'] }), agent('open', { tools: undefined })])
  const risky = Object.fromEntries(graph.nodes.map((n) => [n.id, n.risky]))
  assert.deepEqual(risky, { safe: false, writer: true, open: true })
})

test('the input is not mutated', () => {
  const input = [agent('a', { delegates: ['b'] }), agent('b')]
  const copy = structuredClone(input)
  buildAgentGraph(input)
  assert.deepEqual(input, copy)
})
