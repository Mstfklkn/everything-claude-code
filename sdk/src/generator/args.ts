export type GeneratorCommand = 'help' | 'new' | 'validate' | 'list' | 'show'

export interface GeneratorOptions {
  readonly name?: string
  readonly description?: string
  readonly role?: string
  readonly responsibilities: readonly string[]
  readonly process: readonly string[]
  readonly rules: readonly string[]
  readonly output?: string
  readonly tools?: string
  readonly model?: string
  readonly color?: string
  readonly from?: string
  readonly ai?: string
  readonly dir?: string
  readonly write: boolean
  readonly force: boolean
  readonly allowRisky: boolean
}

export interface ParsedGeneratorArgs {
  readonly command: GeneratorCommand
  readonly options: GeneratorOptions
  /** Arguments after the command (for example the agent name of `show`). */
  readonly positionals: readonly string[]
}

export const USAGE = `Usage:
  npm run sdk:agent -- new [options]      Design a new agent (preview only unless --write)
  npm run sdk:agent -- validate [name]    Check one agent, or all agents when no name is given
  npm run sdk:agent -- list               List agents
  npm run sdk:agent -- show <name>        Print an agent file

new options:
  --name <kebab-case>        Agent name (also the file name)
  --description <text>       What it does and when to use it ("Use PROACTIVELY when ...")
  --role <text>              Completes "You are ...", e.g. "a senior API reviewer"
  --responsibility <text>    Repeatable
  --step <text>              Process step, repeatable and ordered
  --rule <text>              Guardrail, repeatable
  --output <text>            Output format description
  --tools <preset|list>      read-only (default) | edit | full, or e.g. Read,Grep
  --model <name>             sonnet (default) | opus | haiku | inherit
  --color <name>             red blue green yellow purple orange pink cyan
  --from <file.json>         Read the spec from a JSON file
  --ai "<request>"           Let a model draft the text (tools are still yours to choose)
  --dir <path>               Target directory (default: the repo's agents/)
  --write                    Save the file (otherwise only a preview is shown)
  --force                    Replace an existing agent
  --allow-risky-tools        Allow Write, Edit, Bash and network tools`

const VALUE_FLAGS: Readonly<Record<string, keyof GeneratorOptions>> = {
  '--name': 'name',
  '--description': 'description',
  '--role': 'role',
  '--output': 'output',
  '--tools': 'tools',
  '--model': 'model',
  '--color': 'color',
  '--from': 'from',
  '--ai': 'ai',
  '--dir': 'dir',
}
const LIST_FLAGS: Readonly<Record<string, 'responsibilities' | 'process' | 'rules'>> = {
  '--responsibility': 'responsibilities',
  '--step': 'process',
  '--rule': 'rules',
}
const BOOLEAN_FLAGS: Readonly<Record<string, 'write' | 'force' | 'allowRisky'>> = {
  '--write': 'write',
  '--force': 'force',
  '--allow-risky-tools': 'allowRisky',
}
const COMMANDS: readonly string[] = ['new', 'validate', 'list', 'show']

type Mutable = {
  -readonly [K in keyof GeneratorOptions]: GeneratorOptions[K] extends readonly string[] ? string[] : GeneratorOptions[K]
}

/** Splits `--flag=value` into its parts; leaves everything else alone. */
function splitEquals(arg: string): [string, string | undefined] {
  const index = arg.indexOf('=')
  return arg.startsWith('--') && index !== -1 ? [arg.slice(0, index), arg.slice(index + 1)] : [arg, undefined]
}

/** Parses generator CLI arguments. Throws an Error with a usage-friendly message. */
export function parseGeneratorArgs(argv: readonly string[]): ParsedGeneratorArgs {
  const options: Mutable = { responsibilities: [], process: [], rules: [], write: false, force: false, allowRisky: false }
  const positionals: string[] = []
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = splitEquals(argv[i])
    const takeValue = (): string => {
      const value = inline ?? argv[++i]
      if (value === undefined) throw new Error(`${flag} needs a value`)
      return value
    }

    if (flag === '--help' || flag === '-h') help = true
    else if (flag === '--all') continue
    else if (flag in VALUE_FLAGS) (options[VALUE_FLAGS[flag]] as string) = takeValue()
    else if (flag in LIST_FLAGS) options[LIST_FLAGS[flag]].push(takeValue())
    else if (flag in BOOLEAN_FLAGS) options[BOOLEAN_FLAGS[flag]] = true
    else if (flag.startsWith('-') && flag.length > 1) throw new Error(`Unknown option: ${flag}`)
    else positionals.push(argv[i])
  }

  const [command, ...rest] = positionals
  if (help || command === undefined) return { command: 'help', options, positionals: [] }
  if (!COMMANDS.includes(command)) throw new Error(`Unknown command: ${command}`)
  if (command === 'show' && rest.length === 0) throw new Error('show needs an agent name')

  return { command: command as GeneratorCommand, options, positionals: rest }
}
