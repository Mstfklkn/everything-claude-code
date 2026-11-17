import fs from 'node:fs'
import path from 'node:path'

import { computePins, loadPins } from './assets.ts'

/**
 * `npm run sdk:graphify-pin`: records the SHA-256 of the files of git_repo/graphify-web that the panel serves, in
 * web-pins.json next to this file. Run it after you have read the changes to those files; the panel refuses to serve
 * them until it is run, and git shows the new hashes in the same change.
 */
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const PINS_FILE = path.join(import.meta.dirname, 'web-pins.json')
const webDir = path.join(REPO_ROOT, 'git_repo', 'graphify-web')

const next = computePins(webDir)
if (Object.keys(next).length === 0) {
  process.stderr.write(`Nothing to pin: ${webDir} has no ui/js and ui/css/app.css.\n`)
  process.exit(1)
}
const before = loadPins(PINS_FILE) ?? {}
const names = [...new Set([...Object.keys(before), ...Object.keys(next)])].sort()
const changes = names.filter((name) => before[name] !== next[name])
fs.writeFileSync(PINS_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 2)}\n`)
process.stdout.write(changes.length === 0 ? 'The pins are up to date; nothing changed.\n' : `Pinned ${Object.keys(next).length} files. Changed: ${changes.map((name) => `${name} (${before[name] === undefined ? 'new' : next[name] === undefined ? 'removed' : 'changed'})`).join(', ')}\n`)
