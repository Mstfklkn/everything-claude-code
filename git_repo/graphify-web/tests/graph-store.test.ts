import assert from 'node:assert/strict'
import { test } from 'node:test'

import { explainNode, parseGraph, searchNodes, shortestPath, summarize } from '../src/graph-store.ts'

const raw = {
  directed: false,
  graph: { schema_version: 1 },
  nodes: [
    { id: 'a', label: 'Alpha()', community: 0, file_type: 'code', source_file: 'a.py', source_location: 'L1' },
    { id: 'b', label: 'Beta', community: 0, file_type: 'code' },
    { id: 'c', label: 'Gamma', community: 1, file_type: 'doc' },
    { id: 'd', label: 'Lonely', community: 2 },
  ],
  links: [
    { source: 'b', target: 'a', _src: 'a', _tgt: 'b', relation: 'calls', confidence: 'EXTRACTED' },
    { source: 'b', target: 'c', relation: 'uses', confidence: 'INFERRED' },
  ],
}

test('parseGraph keeps arc direction from _src/_tgt', () => {
  const g = parseGraph(raw)
  const edge = g.edges.find((e) => e.relation === 'calls')
  assert.equal(edge?.source, 'a')
  assert.equal(edge?.target, 'b')
})

test('parseGraph rejects malformed input', () => {
  assert.throws(() => parseGraph(null), /graph\.json/)
  assert.throws(() => parseGraph({ nodes: 'x', links: [] }), /nodes/)
  assert.throws(() => parseGraph({ nodes: [{ label: 'x' }], links: [] }), /id/)
})

test('parseGraph drops edges to unknown nodes and defaults confidence', () => {
  const g = parseGraph({ nodes: [{ id: 'a' }], links: [{ source: 'a', target: 'zzz' }, { source: 'a', target: 'a', relation: 'x' }] })
  assert.equal(g.edges.length, 1)
  assert.equal(g.edges[0].confidence, 'UNKNOWN')
})

test('parseGraph does not mutate its input', () => {
  const copy = structuredClone(raw)
  parseGraph(raw)
  assert.deepEqual(raw, copy)
})

test('searchNodes is case-insensitive, ranks prefix first and limits', () => {
  const g = parseGraph(raw)
  assert.deepEqual(searchNodes(g, 'ALP').map((n) => n.id), ['a'])
  assert.deepEqual(searchNodes(g, 'a', 2).length, 2)
  assert.deepEqual(searchNodes(g, '   '), [])
})

test('shortestPath finds hops over undirected links, null when disconnected', () => {
  const g = parseGraph(raw)
  assert.deepEqual(shortestPath(g, 'a', 'c')?.nodes, ['a', 'b', 'c'])
  assert.equal(shortestPath(g, 'a', 'd'), null)
  assert.equal(shortestPath(g, 'a', 'nope'), null)
})

test('explainNode lists connections with direction', () => {
  const g = parseGraph(raw)
  const info = explainNode(g, 'b')
  assert.equal(info?.degree, 2)
  assert.deepEqual(info?.connections.map((c) => c.direction).sort(), ['in', 'out'])
  assert.equal(explainNode(g, 'nope'), null)
})

test('summarize counts communities and confidence', () => {
  const s = summarize(parseGraph(raw))
  assert.equal(s.nodeCount, 4)
  assert.equal(s.edgeCount, 2)
  assert.deepEqual(s.communities.map((c) => c.size), [2, 1, 1])
  assert.equal(s.confidence.EXTRACTED, 1)
  assert.equal(s.confidence.INFERRED, 1)
})

test('an edge with only _src falls back to source/target together', () => {
  const g = parseGraph({ nodes: [{ id: 'a' }, { id: 'b' }], links: [{ source: 'a', target: 'b', _src: 'a' }] })
  assert.deepEqual([g.edges[0].source, g.edges[0].target], ['a', 'b'])
})
