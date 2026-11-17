import fs from 'node:fs'
import fsp from 'node:fs/promises'

import { ApiError } from '../../server/errors.ts'
import { parseGraph, type Graph } from './model.ts'

const MAX_GRAPH_BYTES = 50 * 1024 * 1024

async function readGraph(file: string): Promise<Graph> {
  const handle = await fsp.open(file, 'r')
  try {
    if ((await handle.stat()).size > MAX_GRAPH_BYTES) throw new ApiError(413, 'graph.json çok büyük')
    return parseGraph(JSON.parse(await handle.readFile('utf8')))
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(422, error instanceof Error ? error.message : 'graph.json okunamadı')
  } finally {
    await handle.close()
  }
}

export interface GraphCache {
  /** The parsed graph of a file. A file that changed (time or size) is read again; a missing one is a 404. */
  load(id: string, file: string): Promise<Graph>
}

/** Keeps the most recent few graphs, and forgets a failed read so the next call tries again. */
export function createGraphCache(maxCached: number): GraphCache {
  let cache = new Map<string, { readonly key: string; readonly graph: Promise<Graph> }>()
  return {
    load(id, file) {
      const info = fs.statSync(file, { throwIfNoEntry: false })
      if (!info) return Promise.reject(new ApiError(404, 'Grafik bulunamadı'))
      const key = `${info.mtimeMs}:${info.size}`
      const cached = cache.get(id)
      if (cached?.key === key) return cached.graph
      const graph = readGraph(file)
      cache = new Map([...cache.entries()].filter(([otherId]) => otherId !== id).slice(-(maxCached - 1)).concat([[id, { key, graph }]]))
      graph.catch(() => {
        if (cache.get(id)?.graph === graph) cache = new Map([...cache].filter(([otherId]) => otherId !== id))
      })
      return graph
    },
  }
}
