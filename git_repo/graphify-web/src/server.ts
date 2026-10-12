import { randomUUID } from 'node:crypto'
import { open, readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import path from 'node:path'

import { explainNode, parseGraph, searchNodes, shortestPath, summarize, type Graph } from './graph-store.ts'
import { isLocalHost, resolveInside, tokenMatches } from './security.ts'

export interface WebServerOptions {
  readonly graphPath: string
  readonly token: string
  readonly uiDir?: string
}

const MAX_GRAPH_BYTES = 100 * 1024 * 1024
const MAX_REPORT_BYTES = 2 * 1024 * 1024
const DEFAULT_NODE_LIMIT = 2000
const MAX_NODE_LIMIT = 20000

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
}

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function send(res: ServerResponse, status: number, body: string | Buffer, type: string): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': type })
  res.end(body)
}

const sendJson = (res: ServerResponse, status: number, body: unknown): void => send(res, status, JSON.stringify(body), MIME['.json'])

async function readGraphFile(graphPath: string): Promise<Graph> {
  const handle = await open(graphPath, 'r').catch(() => null)
  if (!handle) throw new HttpError(503, 'graph.json bulunamadı')
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new HttpError(503, 'graph.json bulunamadı')
    if (info.size > MAX_GRAPH_BYTES) throw new HttpError(413, 'graph.json çok büyük')
    return parseGraph(JSON.parse(await handle.readFile('utf8')))
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(422, error instanceof Error ? error.message : 'graph.json okunamadı')
  } finally {
    await handle.close()
  }
}

/** Parses graph.json once per file version. Parallel requests share one parse; a changed file is read again. */
function createGraphLoader(graphPath: string): () => Promise<Graph> {
  let cached: { readonly key: string; readonly promise: Promise<Graph> } | null = null
  return async () => {
    const info = await stat(graphPath).catch(() => null)
    if (!info?.isFile()) throw new HttpError(503, 'graph.json bulunamadı')
    const key = `${info.mtimeMs}:${info.size}`
    if (cached?.key !== key) cached = { key, promise: readGraphFile(graphPath) }
    return cached.promise
  }
}

function limitedGraph(graph: Graph, requested: number) {
  const limit = Math.min(Math.max(Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_NODE_LIMIT, 1), MAX_NODE_LIMIT)
  const truncated = graph.nodes.length > limit
  const nodes = truncated
    ? [...graph.nodes].sort((a, b) => (graph.adjacency.get(b.id)?.length ?? 0) - (graph.adjacency.get(a.id)?.length ?? 0)).slice(0, limit)
    : graph.nodes
  const kept = new Set(nodes.map((n) => n.id))
  const edges = graph.edges.filter((e) => kept.has(e.source) && kept.has(e.target))
  return { truncated, totalNodes: graph.nodes.length, nodes, edges }
}

async function handleApi(url: URL, graphPath: string, load: () => Promise<Graph>, res: ServerResponse): Promise<void> {
  if (url.pathname === '/api/report') {
    const reportPath = path.join(path.dirname(graphPath), 'GRAPH_REPORT.md')
    const reportInfo = await stat(reportPath).catch(() => null)
    if (!reportInfo?.isFile()) throw new HttpError(404, 'GRAPH_REPORT.md yok')
    if (reportInfo.size > MAX_REPORT_BYTES) throw new HttpError(413, 'GRAPH_REPORT.md çok büyük')
    const report = await readFile(reportPath, 'utf8')
    return send(res, 200, report, 'text/markdown; charset=utf-8')
  }
  const graph = await load()
  const q = url.searchParams
  switch (url.pathname) {
    case '/api/summary':
      return sendJson(res, 200, summarize(graph))
    case '/api/graph':
      return sendJson(res, 200, limitedGraph(graph, Number(q.get('limit') ?? DEFAULT_NODE_LIMIT)))
    case '/api/search':
      return sendJson(res, 200, { results: searchNodes(graph, q.get('q') ?? '') })
    case '/api/node': {
      const info = explainNode(graph, q.get('id') ?? '')
      if (!info) throw new HttpError(404, 'düğüm yok')
      return sendJson(res, 200, info)
    }
    case '/api/path': {
      const from = q.get('from')
      const to = q.get('to')
      if (!from || !to) throw new HttpError(400, 'from ve to gerekli')
      const found = shortestPath(graph, from, to)
      if (!found) throw new HttpError(404, 'yol yok')
      return sendJson(res, 200, found)
    }
    default:
      throw new HttpError(404, 'bilinmeyen uç')
  }
}

async function handleStatic(url: URL, uiDir: string, res: ServerResponse): Promise<void> {
  const file = resolveInside(uiDir, url.pathname === '/' ? '/index.html' : url.pathname)
  const type = file ? MIME[path.extname(file)] : undefined
  const body = file && type ? await readFile(file).catch(() => null) : null
  if (!body || !type) throw new HttpError(404, 'bulunamadı')
  send(res, 200, body, type)
}

/** A loopback-only, read-only server for one graph.json. The API needs the bearer token, the UI files do not. */
export function createWebServer(options: WebServerOptions): Server {
  const uiDir = path.resolve(options.uiDir ?? path.join(import.meta.dirname, '..', 'ui'))
  const load = createGraphLoader(options.graphPath)

  const route = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isLocalHost(req.headers.host)) throw new HttpError(403, 'yalnızca yerel erişim')
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'yalnızca GET')
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/api/')) return handleStatic(url, uiDir, res)
    if (!tokenMatches(req.headers.authorization, options.token)) throw new HttpError(401, 'yetkisiz')
    return handleApi(url, options.graphPath, load, res)
  }

  return createServer((req, res) => {
    route(req, res).catch((error: unknown) => {
      if (error instanceof HttpError) return sendJson(res, error.status, { error: error.message })
      const id = randomUUID()
      console.error(`[graphify-web] ${id}`, error)
      sendJson(res, 500, { error: `sunucu hatası (${id})` })
    })
  })
}
