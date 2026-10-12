import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import path from 'node:path'

import { parseArgs } from './args.ts'
import { createWebServer } from './server.ts'

const HOST = '127.0.0.1'

function openBrowser(address: string): void {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  spawn(opener, [address], { stdio: 'ignore', detached: true }).on('error', () => undefined).unref()
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const graphPath = path.resolve(args.graphPath)
  if (!(await stat(graphPath).catch(() => null))?.isFile()) {
    throw new Error(`graph.json bulunamadı: ${graphPath}\nÖnce Graphify ile bir grafik üretin veya --graph <yol> verin.`)
  }
  const token = randomBytes(24).toString('hex')
  const server = createWebServer({ graphPath, token })
  server.on('error', (error) => {
    console.error(`Sunucu başlatılamadı: ${error.message}`)
    process.exit(1)
  })
  server.listen(args.port, HOST, () => {
    const address = `http://${HOST}:${args.port}/#token=${token}`
    console.log(`Graphify Web hazır: ${address}\nGrafik: ${graphPath}\nDurdurmak için Ctrl+C.`)
    if (args.open) openBrowser(address)
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => process.exit(0)))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
