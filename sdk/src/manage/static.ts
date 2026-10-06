import fs from 'node:fs'
import path from 'node:path'

import type { Route } from '../server/router.ts'

interface Asset {
  readonly url: string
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
export function staticRoutes(uiDir: string): readonly Route[] {
  return ASSETS.map((asset) => {
    const body = fs.readFileSync(path.join(uiDir, asset.file))
    return {
      method: 'GET',
      pattern: new RegExp(`^${asset.url === '/' ? '/' : asset.url.replace('.', '\\.')}$`),
      public: true,
      handler: ({ res }) => {
        res.writeHead(200, { 'content-type': asset.type })
        res.end(body)
        return 'handled'
      },
    }
  })
}
