export type ParsedArgs =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'batch'
      readonly agents: readonly string[]
      readonly task: string
      readonly wait: boolean
      readonly json: boolean
      readonly url: string | undefined
    }
  | { readonly kind: 'list'; readonly json: boolean; readonly url: string | undefined }
  | {
      readonly kind: 'run'
      readonly agent: string
      readonly task: string
      readonly wait: boolean
      readonly json: boolean
      readonly url: string | undefined
    }

export const USAGE = `Usage:
  npm run sdk:client -- <agent> "<task>" [--wait] [--json] [--url <url>]
  npm run sdk:client -- batch <agent,agent,...> "<task>" [--wait] [--json] [--url <url>]
  npm run sdk:client -- --list [--json] [--url <url>]

Options:
  --wait       Wait for the run and print only the final result
  --json       Machine-readable output (one JSON object per line)
  batch        Run several agents on the same task at once (an agent literally named "batch" needs a task of one word or more)
  --list       List the agents the server offers
  --url <url>  Server address (default: AGENT_API_URL or http://127.0.0.1:8787)
  --help       Show this help

The token is read from AGENT_API_TOKEN (the .env file is loaded automatically).
Press Ctrl+C to cancel a running task.`

interface Collected {
  readonly positionals: readonly string[]
  readonly flags: ReadonlySet<string>
  readonly url: string | undefined
}

function collect(argv: readonly string[]): Collected {
  const positionals: string[] = []
  const flags = new Set<string>()
  let url: string | undefined

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--url') {
      url = argv[++i]
      if (!url) throw new Error('--url needs a value')
    } else if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length)
    } else if (['--wait', '--json', '--list', '--help', '-h'].includes(arg)) {
      flags.add(arg === '-h' ? '--help' : arg)
    } else if (arg.startsWith('-') && arg.length > 1) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      positionals.push(arg)
    }
  }
  return { positionals, flags, url }
}

/** Parses CLI arguments. Throws an Error with a usage-friendly message. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const { positionals, flags, url } = collect(argv)
  const json = flags.has('--json')

  if (flags.has('--help') || (argv.length === 0)) return { kind: 'help' }
  if (flags.has('--list')) return { kind: 'list', json, url }

  if (positionals[0] === 'batch' && positionals.length >= 3) {
    const agents = positionals[1].split(',').map((name) => name.trim())
    if (agents.some((name) => name === '')) throw new Error('batch needs agent names separated by commas, for example: batch planner,architect "task"')
    return { kind: 'batch', agents, task: positionals.slice(2).join(' '), wait: flags.has('--wait'), json, url }
  }
  if (positionals[0] === 'batch' && positionals.length === 2 && !positionals[1].includes(' ')) {
    throw new Error('batch needs a task after the agent names')
  }

  const [agent, ...rest] = positionals
  if (!agent) throw new Error('Missing agent name')
  if (rest.length === 0) throw new Error('Missing task: give the agent something to do')

  return { kind: 'run', agent, task: rest.join(' '), wait: flags.has('--wait'), json, url }
}
