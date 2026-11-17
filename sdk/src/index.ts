import { pathToFileURL } from 'node:url'

import { runExampleAgent } from './agents/example.ts'

export { runAgent, buildOptions } from './lib/run-agent.ts'
export { loadAgentDefinitions } from './subagents/load-md.ts'
export { DEFAULT_OPTIONS } from './config/defaults.ts'

// CLI: npm run sdk:run -- "task description"
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const task = process.argv.slice(2).join(' ').trim()
  if (!task) {
    process.stderr.write('Usage: npm run sdk:run -- "task description"\n')
    process.exit(1)
  }
  runExampleAgent(task)
    .then((result) => process.stdout.write(`${result}\n`))
    .catch((error: Error) => {
      process.stderr.write(`${error.message}\n`)
      process.exit(1)
    })
}
