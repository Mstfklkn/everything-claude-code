import { test } from 'node:test'
import assert from 'node:assert/strict'

import { explainNode, limitedGraph, parseGraph, searchNodes, shortestPath, summarize } from '../src/manage/graphify/model.ts'

const raw = {
  nodes: [
    { id: 'a', label: 'Alpha()', community: 0, file_type: 'code', source_file: 'a.py', source_location: 'L1' },
    { id: 'b', label: 'Beta', community: 0 },
    { id: 'c', label: 'Gamma', community: 1 },
    { id: 'd', label: 'Lonely', community: 2 },
  ],
  links: [
    { source: 'b', target: 'a', _src: 'a', _tgt: 'b', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 'b', target: 'c', relation: 'uses', confidence: 'INFERRED' },
  ],
}

test('parseGraph keeps arc direction from _src/_tgt and falls back to source/target together', () => {
  const g = parseGraph(raw)
  assert.deepEqual([g.edges[0].source, g.edges[0].target], ['a', 'b'])
  const half = parseGraph({ nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'a', target: 'b', _src: 'a' }] })
  assert.deepEqual([half.edges[0].source, half.edges[0].target], ['a', 'b'])
})

test('parseGraph rejects malformed input and drops dangling edges', () => {
  assert.throws(() => parseGraph(null), /graph\.json/)
  assert.throws(() => parseGraph({ nodes: 'x', links: [] }), /nodes/)
  assert.throws(() => parseGraph({ nodes: [{ label: 'x' }], links: [] }), /id/)
  const g = parseGraph({ nodes: [{ id: 'a' }], links: [{ source: 'a', target: 'zzz' }, { source: 'a', target: 'a' }] })
  assert.equal(g.edges.length, 1)
  assert.equal(g.edges[0].confidence, 'UNKNOWN')
})

test('parseGraph does not change its input', () => {
  const copy = structuredClone(raw)
  parseGraph(raw)
  assert.deepEqual(raw, copy)
})

test('searchNodes ranks prefix matches first, ignores case, limits and ignores blank queries', () => {
  const g = parseGraph(raw)
  assert.deepEqual(searchNodes(g, 'ALP').map((n) => n.id), ['a'])
  assert.equal(searchNodes(g, 'a', 2).length, 2)
  assert.deepEqual(searchNodes(g, '  '), [])
})

test('shortestPath ignores direction, null when disconnected or unknown', () => {
  const g = parseGraph(raw)
  assert.deepEqual(shortestPath(g, 'a', 'c')?.nodes, ['a', 'b', 'c'])
  assert.equal(shortestPath(g, 'a', 'd'), null)
  assert.equal(shortestPath(g, 'a', 'nope'), null)
})

test('explainNode shows direction and caps the list while keeping the real degree', () => {
  const g = parseGraph(raw)
  const info = explainNode(g, 'b')
  assert.equal(info?.degree, 2)
  assert.deepEqual(info?.connections.map((c) => c.direction).sort(), ['in', 'out'])
  assert.equal(explainNode(g, 'b', 1)?.connections.length, 1)
  assert.equal(explainNode(g, 'b', 1)?.degree, 2)
  assert.equal(explainNode(g, 'nope'), null)
})

test('summarize counts communities and confidence', () => {
  const s = summarize(parseGraph(raw))
  assert.equal(s.nodeCount, 4)
  assert.deepEqual(s.communities.map((c) => c.size), [2, 1, 1])
  assert.equal(s.confidence.EXTRACTED, 1)
  assert.equal(s.confidence.INFERRED, 1)
})

test('limitedGraph keeps the best connected nodes and only edges between them', () => {
  const g = parseGraph(raw)
  const cut = limitedGraph(g, 2)
  assert.equal(cut.truncated, true)
  assert.equal(cut.totalNodes, 4)
  assert.equal(cut.nodes[0].id, 'b')
  assert.ok(cut.edges.every((e) => cut.nodes.some((n) => n.id === e.source) && cut.nodes.some((n) => n.id === e.target)))
  assert.equal(limitedGraph(g, 100).truncated, false)
  assert.equal(limitedGraph(g, Number.NaN).nodes.length, 4)
})
