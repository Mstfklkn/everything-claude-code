import { runCli } from './cli.ts'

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
).then((code) => process.exit(code))
