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

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

function toNode(value: unknown, index: number): GraphNode {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id === '') {
    throw new Error(`graph.json: nodes[${index}] has no string id`)
  }
  return {
    id: value.id,
    label: str(value.label, value.id),
    community: typeof value.community === 'number' ? value.community : -1,
    fileType: str(value.file_type),
    sourceFile: str(value.source_file),
    sourceLocation: str(value.source_location),
  }
}

function toEdge(value: unknown, ids: ReadonlySet<string>): GraphEdge | null {
  if (!isRecord(value)) return null
  // graph.json is written undirected, but arc order is carried by _src/_tgt where present.
  const arcFrom = str(value._src)
  const arcTo = str(value._tgt)
  const useArc = ids.has(arcFrom) && ids.has(arcTo)
  const source = useArc ? arcFrom : str(value.source)
  const target = useArc ? arcTo : str(value.target)
  if (!ids.has(source) || !ids.has(target)) return null
  const confidence = CONFIDENCES.find((c) => c === value.confidence) ?? 'UNKNOWN'
  return { source, target, relation: str(value.relation, 'related'), confidence }
}

function buildAdjacency(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Map<string, string[]> {
  const adjacency = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  for (const e of edges) {
    adjacency.get(e.source)?.push(e.target)
    adjacency.get(e.target)?.push(e.source)
  }
  return adjacency
}

/** Validates a parsed graph.json and returns an immutable model. The input is never changed. */
export function parseGraph(raw: unknown): Graph {
  if (!isRecord(raw)) throw new Error('graph.json: top level must be an object')
  if (!Array.isArray(raw.nodes)) throw new Error('graph.json: "nodes" must be an array')
  const rawEdges = raw.links ?? raw.edges ?? []
  if (!Array.isArray(rawEdges)) throw new Error('graph.json: "links" must be an array')
  const nodes = raw.nodes.map(toNode)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const ids = new Set(byId.keys())
  const edges = rawEdges.map((e) => toEdge(e, ids)).filter((e): e is GraphEdge => e !== null)
  return { nodes, edges, byId, adjacency: buildAdjacency(nodes, edges) }
}

export function searchNodes(graph: Graph, query: string, limit = 20): readonly GraphNode[] {
  const q = query.trim().toLowerCase()
  if (q === '') return []
  const ranked = graph.nodes
    .map((node) => ({ node, label: node.label.toLowerCase() }))
    .filter(({ label, node }) => label.includes(q) || node.id.toLowerCase().includes(q))
    .map(({ node, label }) => ({ node, rank: label.startsWith(q) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.node.label.localeCompare(b.node.label))
  return ranked.slice(0, limit).map((r) => r.node)
}

export interface PathResult {
  readonly nodes: readonly string[]
  readonly hops: number
}

/** Breadth-first shortest path, ignoring edge direction. */
export function shortestPath(graph: Graph, from: string, to: string): PathResult | null {
  if (!graph.byId.has(from) || !graph.byId.has(to)) return null
  const previous = new Map<string, string | null>([[from, null]])
  const queue: string[] = [from]
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]
    if (current === to) break
    for (const next of graph.adjacency.get(current) ?? []) {
      if (previous.has(next)) continue
      previous.set(next, current)
      queue.push(next)
    }
  }
  if (!previous.has(to)) return null
  const nodes: string[] = []
  for (let at: string | null | undefined = to; at !== null && at !== undefined; at = previous.get(at)) nodes.unshift(at)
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
  readonly degree: number
  readonly connections: readonly Connection[]
}

export function explainNode(graph: Graph, id: string): NodeInfo | null {
  const node = graph.byId.get(id)
  if (!node) return null
  const connections: Connection[] = []
  for (const e of graph.edges) {
    const other = e.source === id ? graph.byId.get(e.target) : e.target === id ? graph.byId.get(e.source) : undefined
    if (other) connections.push({ direction: e.source === id ? 'out' : 'in', relation: e.relation, confidence: e.confidence, node: other })
  }
  return { node, degree: connections.length, connections }
}

export interface Summary {
  readonly nodeCount: number
  readonly edgeCount: number
  readonly communities: readonly { readonly id: number; readonly size: number }[]
  readonly confidence: Readonly<Record<Confidence, number>>
}

export function summarize(graph: Graph): Summary {
  const sizes = new Map<number, number>()
  for (const n of graph.nodes) sizes.set(n.community, (sizes.get(n.community) ?? 0) + 1)
  const communities = [...sizes].map(([id, size]) => ({ id, size })).sort((a, b) => b.size - a.size || a.id - b.id)
  const confidence: Record<Confidence, number> = { EXTRACTED: 0, INFERRED: 0, AMBIGUOUS: 0, UNKNOWN: 0 }
  for (const e of graph.edges) confidence[e.confidence] += 1
  return { nodeCount: graph.nodes.length, edgeCount: graph.edges.length, communities, confidence }
}
