import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildAgentGraph, commandReferences, type GraphAgent } from '../src/manage/graph.ts'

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

const NAMES = ['planner', 'architect', 'tdd-guide']

test('commandReferences finds explicit mentions of agents only', () => {
  const text = 'Uses the **planner** agent and `tdd-guide`, see agents/architect.md.'
  assert.deepEqual(commandReferences(text, NAMES), ['planner', 'architect', 'tdd-guide'])
})

test('commandReferences ignores ordinary words, other casing and longer names', () => {
  assert.deepEqual(commandReferences('Think like an architect. The Planner decides. A planner-pro tool.', NAMES), [])
  assert.deepEqual(commandReferences('the planner agent', NAMES), ['planner'])
})

test('commandReferences lists each agent once', () => {
  assert.deepEqual(commandReferences('`planner` and again **planner**', NAMES), ['planner'])
})

test('commands that call agents become nodes with edges, and mark those agents as called', () => {
  const graph = buildAgentGraph([agent('planner'), agent('solo')], [{ name: 'plan', description: 'Plan it', agents: ['planner'] }])
  const command = graph.nodes.find((n) => n.id === '/plan')
  assert.equal(command?.kind, 'command')
  assert.equal(command?.role, 'command')
  assert.deepEqual(command?.delegates, ['planner'])
  assert.deepEqual(graph.edges, [{ from: '/plan', to: 'planner' }])
  const planner = graph.nodes.find((n) => n.id === 'planner')
  assert.equal(planner?.role, 'subagent')
  assert.deepEqual(planner?.delegatedBy, ['/plan'])
  assert.equal(graph.nodes.find((n) => n.id === 'solo')?.role, 'agent')
})

test('a command with no existing agent is left out', () => {
  const graph = buildAgentGraph([agent('planner')], [{ name: 'ghost', description: 'x', agents: ['nobody'] }, { name: 'none', description: 'x', agents: [] }])
  assert.deepEqual(graph.nodes.map((n) => n.id), ['planner'])
})

test('agents keep kind agent', () => {
  assert.equal(buildAgentGraph([agent('a')]).nodes[0].kind, 'agent')
})
