import path from 'node:path'

export interface Args {
  readonly graphPath: string
  readonly port: number
  readonly open: boolean
}

export const DEFAULT_PORT = 8790

/** Reads the command line. Throws a readable error on anything it does not know. */
export function parseArgs(argv: readonly string[]): Args {
  let graphPath = path.join('graphify-out', 'graph.json')
  let port = DEFAULT_PORT
  let open = true
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--no-open') {
      open = false
    } else if (flag === '--graph' || flag === '--port') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`)
      i += 1
      if (flag === '--graph') {
        graphPath = value
      } else {
        port = Number(value)
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`port must be 1-65535, got "${value}"`)
      }
    } else {
      throw new Error(`unknown option ${flag}`)
    }
  }
  return { graphPath, port, open }
}
