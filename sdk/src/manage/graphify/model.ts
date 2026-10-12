export type Confidence = 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS' | 'UNKNOWN'

export interface GraphNode {
  readonly id: string
  readonly label: string
  readonly community: number
  readonly fileType: string
  readonly sourceFile: string
  readonly sourceLocation: string
}

export interface GraphEdge {
  readonly source: string
  readonly target: string
  readonly relation: string
  readonly confidence: Confidence
}

export interface Graph {
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
  readonly byId: ReadonlyMap<string, GraphNode>
  readonly adjacency: ReadonlyMap<string, readonly string[]>
}

const CONFIDENCES: readonly Confidence[] = ['EXTRACTED', 'INFERRED', 'AMBIGUOUS']
const DEFAULT_NODE_LIMIT = 2000
const MAX_NODE_LIMIT = 20000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const MAX_FIELD_CHARS = 1000
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value.slice(0, MAX_FIELD_CHARS) : fallback)

function toNode(value: unknown, index: number): GraphNode {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '') throw new Error(`graph.json: nodes[${index}] için metin türünde id yok`)
  if (value.id.length > MAX_FIELD_CHARS) throw new Error(`graph.json: nodes[${index}] id çok uzun`)
  return {
    id: value.id,
    label: text(value.label, value.id),
    community: typeof value.community === 'number' ? value.community : -1,
    fileType: text(value.file_type),
    sourceFile: text(value.source_file),
    sourceLocation: text(value.source_location),
  }
}

function toEdge(value: unknown, ids: ReadonlySet<string>): GraphEdge | null {
  if (!isRecord(value)) return null
  // graph.json is written undirected, but the arc order lives in _src/_tgt where both are present.
  const arcFrom = text(value._src)
  const arcTo = text(value._tgt)
  const useArc = ids.has(arcFrom) && ids.has(arcTo)
  const source = useArc ? arcFrom : text(value.source)
  const target = useArc ? arcTo : text(value.target)
  if (!ids.has(source) || !ids.has(target)) return null
  return { source, target, relation: text(value.relation, 'related'), confidence: CONFIDENCES.find((c) => c === value.confidence) ?? 'UNKNOWN' }
}

/** Validates a parsed graph.json and returns an immutable model. The input is never changed. */
export function parseGraph(raw: unknown): Graph {
  if (!isRecord(raw)) throw new Error('graph.json: en üst düzey değer bir nesne olmalı')
  if (!Array.isArray(raw.nodes)) throw new Error('graph.json: "nodes" bir dizi olmalı')
  const rawEdges = raw.links ?? raw.edges ?? []
  if (!Array.isArray(rawEdges)) throw new Error('graph.json: "links" bir dizi olmalı')
  const nodes = raw.nodes.map(toNode)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const ids = new Set(byId.keys())
  const edges = rawEdges.map((edge) => toEdge(edge, ids)).filter((edge): edge is GraphEdge => edge !== null)
  const adjacency = new Map<string, string[]>(nodes.map((node) => [node.id, []]))
  for (const edge of edges) {
    adjacency.get(edge.source)?.push(edge.target)
    adjacency.get(edge.target)?.push(edge.source)
  }
  return { nodes, edges, byId, adjacency }
}

export function searchNodes(graph: Graph, query: string, limit = 20): readonly GraphNode[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  return graph.nodes
    .map((node) => ({ node, label: node.label.toLowerCase() }))
    .filter(({ node, label }) => label.includes(needle) || node.id.toLowerCase().includes(needle))
    .map(({ node, label }) => ({ node, rank: label.startsWith(needle) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.node.label.localeCompare(b.node.label))
    .slice(0, limit)
    .map((entry) => entry.node)
}

export interface PathResult {
  readonly nodes: readonly string[]
  readonly hops: number
}

/** Breadth-first shortest path; edge direction is ignored. */
export function shortestPath(graph: Graph, from: string, to: string): PathResult | null {
  if (!graph.byId.has(from) || !graph.byId.has(to)) return null
  const previous = new Map<string, string | null>([[from, null]])
  const queue: string[] = [from]
  for (let head = 0; head < queue.length && queue[head] !== to; head += 1) {
    for (const next of graph.adjacency.get(queue[head]) ?? []) {
      if (previous.has(next)) continue
      previous.set(next, queue[head])
      queue.push(next)
    }
  }
  if (!previous.has(to)) return null
  const nodes: string[] = []
  for (let at: string | null | undefined = to; at !== null && at !== undefined; at = previous.get(at)) nodes.push(at)
  nodes.reverse()
  return { nodes, hops: nodes.length - 1 }
}

export interface Connection {
  readonly direction: 'in' | 'out'
  readonly relation: string
  readonly confidence: Confidence
  readonly node: GraphNode
}

export interface NodeInfo {
  readonly node: GraphNode
  /** All connections, even when `connections` is shortened. */
  readonly degree: number
  readonly connections: readonly Connection[]
}

const MAX_CONNECTIONS = 200

export function explainNode(graph: Graph, id: string, maxConnections = MAX_CONNECTIONS): NodeInfo | null {
  const node = graph.byId.get(id)
  if (!node) return null
  const all: Connection[] = []
  for (const edge of graph.edges) {
    const otherId = edge.source === id ? edge.target : edge.target === id ? edge.source : undefined
    const other = otherId === undefined ? undefined : graph.byId.get(otherId)
    if (other) all.push({ direction: edge.source === id ? 'out' : 'in', relation: edge.relation, confidence: edge.confidence, node: other })
  }
  return { node, degree: all.length, connections: all.slice(0, maxConnections) }
}

export interface Summary {
  readonly nodeCount: number
  readonly edgeCount: number
  readonly communities: readonly { readonly id: number; readonly size: number }[]
  readonly confidence: Readonly<Record<Confidence, number>>
}

export function summarize(graph: Graph): Summary {
  const sizes = new Map<number, number>()
  for (const node of graph.nodes) sizes.set(node.community, (sizes.get(node.community) ?? 0) + 1)
  const confidence: Record<Confidence, number> = { EXTRACTED: 0, INFERRED: 0, AMBIGUOUS: 0, UNKNOWN: 0 }
  for (const edge of graph.edges) confidence[edge.confidence] += 1
  return {
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    communities: [...sizes].map(([id, size]) => ({ id, size })).sort((a, b) => b.size - a.size || a.id - b.id),
    confidence,
  }
}

export interface LimitedGraph {
  readonly truncated: boolean
  readonly totalNodes: number
  readonly nodes: readonly GraphNode[]
  readonly edges: readonly GraphEdge[]
}

/** The most connected nodes (up to `requested`) and the edges between them. */
export function limitedGraph(graph: Graph, requested: number): LimitedGraph {
  const wanted = Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_NODE_LIMIT
  const limit = Math.min(Math.max(wanted, 1), MAX_NODE_LIMIT)
  const truncated = graph.nodes.length > limit
  const degree = (node: GraphNode): number => graph.adjacency.get(node.id)?.length ?? 0
  const nodes = truncated ? [...graph.nodes].sort((a, b) => degree(b) - degree(a)).slice(0, limit) : graph.nodes
  const kept = new Set(nodes.map((node) => node.id))
  return { truncated, totalNodes: graph.nodes.length, nodes, edges: graph.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)) }
}
