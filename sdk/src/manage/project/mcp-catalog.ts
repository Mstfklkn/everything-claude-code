import { NAME_PATTERN } from '../../generator/fields.ts'
import { newSecrets } from '../../generator/lint.ts'
import { CONTROL, isObject, optionalLine, type Built } from './file-io.ts'

/** Launchers the catalog may name. Everything else would be running an arbitrary program. */
export const MCP_COMMANDS: readonly string[] = ['npx', 'node', 'uvx', 'docker', 'python3', 'bunx']
export const MAX_SERVERS = 40

const PLACEHOLDER = /^YOUR_[A-Z0-9_]+_HERE$/
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
const KNOWN_KEYS = ['command', 'args', 'env', 'description', 'type', 'url']
const MASKED = '«gizli değer gösterilmiyor»'

export interface McpRow {
  readonly name: string
  readonly kind: 'stdio' | 'http'
  readonly command?: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
  readonly url?: string
  readonly description: string
  readonly problems: readonly string[]
}

function parse(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (!isObject(parsed)) throw new Error('mcp-servers.json must be a JSON object')
  return parsed
}

const serversOf = (file: Record<string, unknown>): [string, Record<string, unknown>][] =>
  Object.entries(isObject(file.mcpServers) ? file.mcpServers : {}).filter((e): e is [string, Record<string, unknown>] => isObject(e[1]))

/** The catalog as rows. A value that is not a placeholder is never returned; the row says it is there. */
export function mcpRows(text: string): readonly McpRow[] {
  return serversOf(parse(text)).map(([name, server]) => {
    const problems: string[] = []
    const env = Object.fromEntries(
      Object.entries(isObject(server.env) ? server.env : {}).map(([key, value]) => {
        if (typeof value === 'string' && PLACEHOLDER.test(value)) return [key, value]
        problems.push(`env ${key} holds a value that is not a placeholder (a real key in a committed file); it is hidden here and removed when you save`)
        return [key, MASKED]
      }),
    )
    if (newSecrets('', JSON.stringify({ args: server.args, url: server.url }))) problems.push('args or url look like they contain a secret')
    return {
      name,
      kind: server.type === 'http' || typeof server.url === 'string' ? 'http' : 'stdio',
      ...(typeof server.command === 'string' && { command: server.command }),
      args: Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === 'string') : [],
      env,
      ...(typeof server.url === 'string' && { url: server.url }),
      description: typeof server.description === 'string' ? server.description : '',
      problems,
    }
  })
}

function buildServer(raw: Record<string, unknown>, label: string, previous: Record<string, unknown> | undefined, errors: string[]): Record<string, unknown> {
  const description = optionalLine(raw.description, `${label}: description`, 200, errors)
  const extras = Object.fromEntries(Object.entries(previous ?? {}).filter(([key]) => !KNOWN_KEYS.includes(key)))

  if (raw.kind === 'http') {
    let url: string | undefined
    try {
      const parsed = new URL(String(raw.url))
      if (parsed.protocol !== 'https:') errors.push(`${label}: url must use https`)
      else if (parsed.username || parsed.password) errors.push(`${label}: url must not contain a user name or password`)
      else if (String(raw.url).length > 300) errors.push(`${label}: url may have at most 300 characters`)
      else url = parsed.toString()
    } catch {
      errors.push(`${label}: url must be a valid https address`)
    }
    return { ...extras, type: 'http', url, ...(description && { description }) }
  }
  if (raw.kind !== 'stdio') {
    errors.push(`${label}: kind must be stdio or http`)
    return {}
  }

  if (typeof raw.command !== 'string' || !MCP_COMMANDS.includes(raw.command)) errors.push(`${label}: command must be one of ${MCP_COMMANDS.join(', ')}`)
  const args = raw.args ?? []
  if (!Array.isArray(args) || args.length > 20 || args.some((a) => typeof a !== 'string' || a.length > 200 || CONTROL.test(a))) {
    errors.push(`${label}: args must be at most 20 single-line texts of at most 200 characters`)
  }
  const env = raw.env ?? {}
  const envEntries = isObject(env) ? Object.entries(env) : []
  if (!isObject(env) || envEntries.length > 10) errors.push(`${label}: env must be an object with at most 10 entries`)
  for (const [key, value] of envEntries) {
    if (!ENV_NAME.test(key)) errors.push(`${label}: env name ${JSON.stringify(key)} must be upper-case letters, digits and _`)
    else if (typeof value !== 'string' || !PLACEHOLDER.test(value)) errors.push(`${label}: env ${key} must be a placeholder like YOUR_${key}_HERE (real keys belong in your own config, never in this file)`)
  }
  return { ...extras, command: raw.command, args, ...(envEntries.length > 0 && { env: Object.fromEntries(envEntries) }), ...(description && { description }) }
}

/** Builds the new catalog from the list the page sends. Other top-level keys and unknown keys of kept servers survive. */
export function buildMcp(text: string, request: unknown): Built {
  const original = parse(text)
  const previous = new Map(serversOf(original))
  if (!Array.isArray(request)) return { ok: false, errors: ['"servers" must be a list'] }
  if (request.length > MAX_SERVERS) return { ok: false, errors: [`The catalog may have at most ${MAX_SERVERS} servers`] }

  const errors: string[] = []
  const seen = new Set<string>()
  const built: [string, Record<string, unknown>][] = []
  request.forEach((item: unknown, position) => {
    const label = `server ${position + 1}`
    if (!isObject(item)) return void errors.push(`${label} must be an object`)
    const name = item.name
    if (typeof name !== 'string' || !NAME_PATTERN.test(name) || name.length > 50) return void errors.push(`${label}: name must be lowercase kebab-case`)
    if (seen.has(name)) return void errors.push(`${label}: name "${name}" is used twice`)
    seen.add(name)
    built.push([name, buildServer(item, `${label} (${name})`, previous.get(name), errors)])
  })

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, content: `${JSON.stringify({ ...original, mcpServers: Object.fromEntries(built) }, null, 2)}\n` }
}
