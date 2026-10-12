import fs from 'node:fs'
import path from 'node:path'

import type { Asset } from '../static.ts'

const URL_PREFIX = '/graphify-web'

/**
 * The Graphify view is served straight from the standalone graphify-web folder (one copy, not two): its scripts
 * and app.css, but not the standalone page. Empty when the folder is not there; the page then says so.
 */
export function graphifyWebAssets(webDir: string): readonly Asset[] {
  const jsDir = path.join(webDir, 'ui', 'js')
  const css = path.join(webDir, 'ui', 'css', 'app.css')
  if (!fs.existsSync(jsDir) || !fs.existsSync(css)) return []
  const scripts = fs.readdirSync(jsDir).filter((name) => name.endsWith('.js') && name !== 'main.js')
  return [
    ...scripts.map((name) => ({ url: `${URL_PREFIX}/js/${name}`, file: path.join(jsDir, name), type: 'text/javascript; charset=utf-8' })),
    { url: `${URL_PREFIX}/css/app.css`, file: css, type: 'text/css; charset=utf-8' },
  ]
}
