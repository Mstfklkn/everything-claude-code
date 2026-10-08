import { test } from 'node:test'
import assert from 'node:assert/strict'

import { buildAgentGraph, commandReferences, type GraphAgent, type GraphBuiltin, type GraphSkill } from '../src/manage/graph.ts'

const agent = (name: string, extra: Partial<GraphAgent> = {}): GraphAgent => ({ name, description: `${name} agent`, tools: ['Read', 'Grep'], ...extra })

test('an empty roster gives an empty graph', () => {
  assert.deepEqual(buildAgentGraph([]), { nodes: [], edges: [], missing: [], skills: [] })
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

// ---- built-ins, skills and who may gain sub-agents ------------------------------------

const builtins: GraphBuiltin[] = [
  { name: 'builtin-explore', description: 'Explore', available: true },
  { name: 'web-fetch', description: 'Fetch pages', available: false, note: 'needs the web' },
]
const skillCatalog: GraphSkill[] = [{ name: 'tdd-flow', description: 'Tests first' }, { name: 'security-review', description: 'Security' }]
const build = (agents: GraphAgent[], options: Parameters<typeof buildAgentGraph>[2] = {}) => buildAgentGraph(agents, [], { builtins, skills: skillCatalog, ...options })
const nodeOf = (graph: ReturnType<typeof buildAgentGraph>, id: string) => graph.nodes.find((n) => n.id === id)

test('built-ins are nodes: callable ones as builtin, the rest as unavailable', () => {
  const graph = build([agent('a')])
  assert.equal(nodeOf(graph, 'builtin-explore')?.kind, 'builtin')
  assert.equal(nodeOf(graph, 'web-fetch')?.kind, 'unavailable')
  assert.match(nodeOf(graph, 'web-fetch')?.description ?? '', /needs the web/)
})

test('an agent can delegate to a built-in, which then counts as a subagent', () => {
  const graph = build([agent('boss', { delegates: ['builtin-explore'] })])
  assert.deepEqual(graph.edges, [{ from: 'boss', to: 'builtin-explore' }])
  assert.equal(nodeOf(graph, 'builtin-explore')?.role, 'subagent')
  assert.equal(nodeOf(graph, 'boss')?.role, 'orchestrator')
  assert.deepEqual(graph.missing, [])
})

test('an unavailable built-in cannot be delegated to', () => {
  const graph = build([agent('boss', { delegates: ['web-fetch'] })])
  assert.deepEqual(graph.edges, [])
  assert.deepEqual(graph.missing, [{ from: 'boss', to: 'web-fetch' }])
})

test('the skill catalog is always returned; skill nodes only when asked for', () => {
  const agents = [agent('scout', { skills: ['tdd-flow'] })]
  const off = build(agents)
  assert.deepEqual(off.skills, skillCatalog)
  assert.ok(!off.nodes.some((n) => n.kind === 'skill'))
  assert.deepEqual(off.edges, [])

  const on = build(agents, { showSkills: true })
  assert.equal(nodeOf(on, 'skill:tdd-flow')?.kind, 'skill')
  assert.equal(nodeOf(on, 'skill:tdd-flow')?.role, 'skill')
  assert.ok(!on.nodes.some((n) => n.id === 'skill:security-review'), 'only assigned skills are drawn')
  assert.deepEqual(on.edges, [{ from: 'scout', to: 'skill:tdd-flow' }])
  assert.equal(nodeOf(on, 'scout')?.role, 'agent', 'a skill does not make an agent an orchestrator')
  assert.deepEqual(nodeOf(on, 'scout')?.skills, ['tdd-flow'])
})

test('a skill without a skills/ folder is reported as missing', () => {
  const graph = build([agent('scout', { skills: ['ghost-skill'] })], { showSkills: true })
  assert.deepEqual(graph.missing, [{ from: 'scout', to: 'skill:ghost-skill' }])
  assert.ok(!graph.nodes.some((n) => n.id === 'skill:ghost-skill'))
})

test('a free agent may gain any leaf agent or callable built-in as a subagent, but not itself or an orchestrator', () => {
  const graph = build([agent('free'), agent('leaf'), agent('boss', { delegates: ['worker'] }), agent('worker')])
  const free = nodeOf(graph, 'free')
  assert.deepEqual([...(free?.candidates ?? [])].sort(), ['builtin-explore', 'leaf', 'worker'])
  assert.equal(free?.blockedReason, undefined)
})

test('an orchestrator offers only agents it does not call yet', () => {
  const graph = build([agent('boss', { delegates: ['worker'] }), agent('worker'), agent('other')])
  assert.deepEqual([...(nodeOf(graph, 'boss')?.candidates ?? [])].sort(), ['builtin-explore', 'other'])
})

test('an agent that is called by another agent cannot gain subagents, and says why', () => {
  const graph = build([agent('boss', { delegates: ['worker'] }), agent('worker'), agent('other')])
  const worker = nodeOf(graph, 'worker')
  assert.deepEqual(worker?.candidates, [])
  assert.match(worker?.blockedReason ?? '', /boss/)
})

test('being named by a command does not block gaining subagents', () => {
  const graph = buildAgentGraph([agent('planner'), agent('leaf')], [{ name: 'plan', description: 'x', agents: ['planner'] }], { builtins, skills: skillCatalog })
  assert.ok((nodeOf(graph, 'planner')?.candidates ?? []).includes('leaf'))
})

test('an orchestrator at the limit is blocked', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f']
  const graph = build([agent('boss', { delegates: names }), ...names.map((n) => agent(n)), agent('extra')])
  assert.deepEqual(nodeOf(graph, 'boss')?.candidates, [])
  assert.match(nodeOf(graph, 'boss')?.blockedReason ?? '', /6/)
})

test('only agents get candidates; the other kinds have none', () => {
  const graph = build([agent('a')])
  assert.deepEqual(nodeOf(graph, 'builtin-explore')?.candidates, [])
  assert.deepEqual(nodeOf(graph, 'web-fetch')?.candidates, [])
})

// ---- review fixes ------------------------------------------------------------------------

test('a file agent with the name of an unavailable built-in replaces it instead of making a second node', () => {
  const graph = build([agent('web-fetch'), agent('free')])
  assert.equal(graph.nodes.filter((n) => n.id === 'web-fetch').length, 1)
  assert.equal(nodeOf(graph, 'web-fetch')?.kind, 'agent')
})

test('a candidate is listed once even if a file agent shares a built-in name', () => {
  const graph = build([agent('free'), agent('builtin-explore')])
  const candidates = nodeOf(graph, 'free')?.candidates ?? []
  assert.equal(candidates.filter((c) => c === 'builtin-explore').length, 1)
  assert.equal(graph.nodes.filter((n) => n.id === 'builtin-explore').length, 1)
})

test('an agent whose file lists delegates that do not resolve is still an orchestrator, so it is not offered as a subagent', () => {
  const graph = build([agent('free'), agent('d', { delegates: ['ghost'] })])
  assert.ok(!(nodeOf(graph, 'free')?.candidates ?? []).includes('d'))
})
