import path from 'node:path'

import { createLogger, loggerOptionsFromEnv } from '../lib/logger.ts'
import { runCli } from './cli.ts'

// File only: the command prints its own output.
const log = createLogger({ ...loggerOptionsFromEnv('cli', path.resolve(import.meta.dirname, '../../..'), process.env), stderr: false })
log('info', 'client command', { command: process.argv[2] ?? '' })

// First Ctrl+C cancels the run on the server; a second one kills the process.
const interrupt = new AbortController()
process.once('SIGINT', () => interrupt.abort())

runCli(
  process.argv.slice(2),
  process.env,
  {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
  },
  interrupt.signal,
).then((code) => {
  log(code === 0 ? 'info' : 'warn', 'client command finished', { command: process.argv[2] ?? '', exitCode: code })
  process.exit(code)
})
