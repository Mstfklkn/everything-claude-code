import fs from 'node:fs'
import path from 'node:path'

import type { Route } from '../server/router.ts'

export interface Asset {
  readonly url: string
  /** File name inside the UI folder, or an absolute path for vendor files. */
  readonly file: string
  readonly type: string
}

// A fixed list: request paths are never mapped to files.
const ASSETS: readonly Asset[] = [
  { url: '/', file: 'index.html', type: 'text/html; charset=utf-8' },
  { url: '/commands.js', file: 'commands.js', type: 'text/javascript; charset=utf-8' },
  { url: '/app.js', file: 'app.js', type: 'text/javascript; charset=utf-8' },
  { url: '/app.css', file: 'app.css', type: 'text/css; charset=utf-8' },
]

/** Public GET routes that serve the panel's own files, read once at startup. */
export function staticRoutes(uiDir: string, extra: readonly Asset[] = []): readonly Route[] {
  return [...ASSETS, ...extra].map((asset) => {
    const body = fs.readFileSync(path.isAbsolute(asset.file) ? asset.file : path.join(uiDir, asset.file))
    return {
      method: 'GET',
      pattern: new RegExp(`^${asset.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      public: true,
      handler: ({ res }) => {
        res.writeHead(200, { 'content-type': asset.type })
        res.end(body)
        return 'handled'
      },
    }
  })
}
