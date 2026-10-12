import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import { ApiError } from '../../server/errors.ts'
import { redact } from '../services/redact.ts'
import { createGraphCache } from './graph-cache.ts'
import type { Graph } from './model.ts'
import { graphFolder, listCatalog, ownFile, type CatalogEntry } from './paths.ts'

const MAX_REPORT_BYTES = 2 * 1024 * 1024
const MAX_CACHED_GRAPHS = 2

/** Read-only access to the graphs under `home`: the panel and the MCP bridge both use it. Ids pass a strict pattern, and links are refused (see `ownFile`). */
export interface GraphReader {
  catalog(): readonly CatalogEntry[]
  load(id: string): Promise<Graph>
  report(id: string): Promise<string>
}

export function createGraphReader(home: string): GraphReader {
  const graphs = createGraphCache(MAX_CACHED_GRAPHS)
  const notFound = (): ApiError => new ApiError(404, 'Grafik bulunamadı')

  return {
    catalog: () => listCatalog(home),
    load(id) {
      const folder = graphFolder(home, id)
      return folder ? graphs.load(id, path.join(folder, 'graph.json')) : Promise.reject(notFound())
    },
    async report(id) {
      const folder = graphFolder(home, id)
      const file = folder ? ownFile(home, folder, 'GRAPH_REPORT.md') : undefined
      if (!file) throw new ApiError(404, 'GRAPH_REPORT.md yok')
      // Opened without following links and never blocking, then judged by the open handle, so a swap after the checks changes nothing.
      const handle = await fsp.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK).catch(() => null)
      if (!handle) throw new ApiError(404, 'GRAPH_REPORT.md yok')
      try {
        const info = await handle.stat()
        if (!info.isFile()) throw new ApiError(404, 'GRAPH_REPORT.md yok')
        if (info.size > MAX_REPORT_BYTES) throw new ApiError(413, 'GRAPH_REPORT.md çok büyük')
        return redact(await handle.readFile('utf8'))
      } finally {
        await handle.close()
      }
    },
  }
}
