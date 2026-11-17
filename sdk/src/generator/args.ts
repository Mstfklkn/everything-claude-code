import { isValidModel, MODELS } from './spec.ts'

export type GeneratorCommand = 'help' | 'new' | 'edit' | 'improve' | 'validate' | 'list' | 'show'

export type Kind = 'agent' | 'skill' | 'command'
const KIND_NAMES: readonly string[] = ['agent', 'skill', 'command']

export interface GeneratorOptions {
  readonly kind: Kind
  readonly name?: string
  readonly description?: string
  readonly role?: string
  readonly purpose?: string
  readonly argumentHint?: string
  readonly responsibilities: readonly string[]
  readonly whenToUse: readonly string[]
  readonly process: readonly string[]
  readonly rules: readonly string[]
  readonly output?: string
  readonly tools?: string
  readonly model?: string
  readonly color?: string
  readonly from?: string
  readonly ai?: string
  readonly maxTurns?: string
  readonly effort?: string
  readonly disallowTools?: string
  readonly skills: readonly string[]
  readonly delegates: readonly string[]
  readonly unset: readonly string[]
  readonly lang?: 'en' | 'tr'
  readonly draftModel?: string
  readonly dir?: string
  readonly like?: string
  readonly write: boolean
  readonly json: boolean
  readonly strict: boolean
  readonly force: boolean
  readonly allowRisky: boolean
  readonly disableModelInvocation: boolean
}

export interface ParsedGeneratorArgs {
  readonly command: GeneratorCommand
  readonly options: GeneratorOptions
  /** Arguments after the command (for example the agent name of `show`). */
  readonly positionals: readonly string[]
}

export const USAGE = `Usage:
  npm run sdk:agent -- new [options]      Design something new (preview only unless --write)
  npm run sdk:agent -- edit <name> [options]   Change frontmatter fields only (preview unless --write)
  npm run sdk:agent -- improve <name> --ai "<request>"   Let a model rewrite the body (preview unless --write)
  npm run sdk:agent -- validate [name|--all]   Check one item, or all of them (--strict also fails on warnings)
  npm run sdk:agent -- list               List items
  npm run sdk:agent -- show <name>        Print a file

Add --kind agent|skill|command to any command (default: agent).

new options:
  --name <kebab-case>        Agent name (also the file name)
  --description <text>       What it does and when to use it ("Use PROACTIVELY when ...")
  --role <text>              Agents: completes "You are ...", e.g. "a senior API reviewer"
  --purpose <text>           Skills and commands: what it achieves
  --when <text>              Skills: a situation that should activate it, repeatable
  --argument-hint <text>     Commands: hint for the argument, e.g. "[issue-number]"
  --responsibility <text>    Repeatable
  --step <text>              Process step, repeatable and ordered
  --rule <text>              Guardrail, repeatable
  --output <text>            Output format description
  --tools <preset|list>      Agents: read-only (default) | edit | full, or e.g. Read,Grep
                             Skills and commands: tools pre-approved while it runs (default: none)
  --max-turns <n>            Agents: stop after this many turns
  --effort <level>           Agents: low medium high xhigh max
  --disallow-tools <list>    Agents: tools to remove, e.g. WebFetch
  --skill <name>             Agents: skill to preload, repeatable
  --delegate <agent>         Agents: an agent this one may call in parallel when run as an orchestrator, repeatable
  --unset <field>            edit: remove a field (model, color, maxTurns, ...), repeatable
  --model <name>             Agents default to sonnet; commands: sonnet | opus | haiku | inherit
  --color <name>             red blue green yellow purple orange pink cyan
  --from <file.json>         Read the spec from a JSON file
  --like <name>              Copy an existing item under --name (body kept); other flags override its fields
  --ai "<request>"           Let a model draft the text (tools are still yours to choose)
  --lang en|tr               With --ai: language of the drafted text (default: the request's)
  --draft-model <name>       With --ai: model for the draft (default sonnet; alias or claude-* id)
 --dir <path>               Target directory (default: the repo's agents/)
  --write                    Save the file (otherwise only a preview is shown)
  --json                     Machine-readable output for every command
  --strict                   validate: warnings also fail
  --force                    Replace an existing item (the preview shows a diff)
  --disable-model-invocation Skills: only run when the user asks by name
  --allow-risky-tools        Allow Write, Edit, Bash and network tools`

const VALUE_FLAGS: Readonly<Record<string, keyof GeneratorOptions>> = {
  '--name': 'name',
  '--description': 'description',
  '--role': 'role',
  '--purpose': 'purpose',
  '--argument-hint': 'argumentHint',
  '--output': 'output',
  '--tools': 'tools',
  '--model': 'model',
  '--color': 'color',
  '--from': 'from',
  '--like': 'like',
  '--ai': 'ai',
  '--max-turns': 'maxTurns',
  '--effort': 'effort',
  '--disallow-tools': 'disallowTools',
  '--lang': 'lang',
  '--draft-model': 'draftModel',
  '--kind': 'kind',
  '--dir': 'dir',
}
const LIST_FLAGS: Readonly<Record<string, 'responsibilities' | 'whenToUse' | 'process' | 'rules' | 'skills' | 'unset' | 'delegates'>> = {
  '--when': 'whenToUse',
  '--responsibility': 'responsibilities',
  '--step': 'process',
  '--rule': 'rules',
  '--skill': 'skills',
  '--delegate': 'delegates',
  '--unset': 'unset',
}
const BOOLEAN_FLAGS: Readonly<Record<string, 'write' | 'force' | 'allowRisky' | 'disableModelInvocation' | 'json' | 'strict'>> = {
  '--disable-model-invocation': 'disableModelInvocation',
  '--write': 'write',
  '--json': 'json',
  '--strict': 'strict',
  '--force': 'force',
  '--allow-risky-tools': 'allowRisky',
}
const COMMANDS: readonly string[] = ['new', 'edit', 'improve', 'validate', 'list', 'show']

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
  const options: Mutable = {
    kind: 'agent', responsibilities: [], whenToUse: [], process: [], rules: [], skills: [], delegates: [], unset: [],
    write: false, json: false, strict: false, force: false, allowRisky: false, disableModelInvocation: false,
  }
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

  if (options.lang !== undefined && options.lang !== 'en' && options.lang !== 'tr') throw new Error(`Unknown --lang: ${options.lang} (use en or tr)`)
  if (options.draftModel !== undefined && !isValidModel(options.draftModel)) {
    throw new Error(`Unknown --draft-model: ${options.draftModel} (use ${MODELS.join(', ')} or a claude-* id)`)
  }
  if (!KIND_NAMES.includes(options.kind)) throw new Error(`Unknown kind: ${options.kind} (use agent, skill or command)`)

  const [command, ...rest] = positionals
  if (help || command === undefined) return { command: 'help', options, positionals: [] }
  if (!COMMANDS.includes(command)) throw new Error(`Unknown command: ${command}`)
  if (['show', 'edit', 'improve'].includes(command) && rest.length === 0) throw new Error(`${command} needs a name`)

  return { command: command as GeneratorCommand, options, positionals: rest }
}
