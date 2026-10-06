import fs from 'node:fs'
import path from 'node:path'

import type { Route } from '../server/router.ts'

export interface Asset {
  readonly url: string
  /** File name inside the UI folder, or an absolute path for vendor files. */
  readonly file: string
  readonly type: string
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

/** Every page file under the UI folder, found once at startup. Request paths are never mapped to files. */
function scanAssets(uiDir: string): readonly Asset[] {
  return (fs.readdirSync(uiDir, { recursive: true }) as string[])
    .map((entry) => entry.split(path.sep).join('/'))
    .filter((entry) => TYPES[path.extname(entry)] && !entry.split('/').some((part) => part.startsWith('.')))
    .sort()
    .map((entry) => ({ url: entry === 'index.html' ? '/' : `/${entry}`, file: entry, type: TYPES[path.extname(entry)] }))
}

/** Public GET routes that serve the panel's own files, read once at startup. */
export function staticRoutes(uiDir: string, extra: readonly Asset[] = []): readonly Route[] {
  return [...scanAssets(uiDir), ...extra].map((asset) => {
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
