import fs from 'node:fs'

import { NAME_PATTERN } from '../../generator/fields.ts'
import { isObject, optionalLine, type Built } from './file-io.ts'
import type { ProjectPaths } from './paths.ts'

export const HOOK_EVENTS: readonly string[] = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Notification', 'Stop', 'SubagentStop', 'PreCompact', 'SessionStart', 'SessionEnd']
export const MAX_HOOKS = 50

const MATCHER = /^[A-Za-z0-9_|*.:-]{1,100}$/
const COMMAND = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/hooks\/([a-z0-9-]+)\.js"$/

export interface HookRow {
  readonly index: number
  readonly event: string
  readonly matcher: string
  readonly description: string
  /** The chosen script, or null for a hand-written command, which the panel keeps but cannot edit. */
  readonly script: string | null
  readonly locked: boolean
  readonly command?: string
}

interface Entry {
  readonly matcher?: unknown
  readonly description?: unknown
  readonly hooks?: unknown
}

/** Every entry of hooks.json in file order, with the event it belongs to. */
function entries(file: Record<string, unknown>): { event: string; entry: Entry }[] {
  const hooks = isObject(file.hooks) ? file.hooks : {}
  return Object.entries(hooks).flatMap(([event, list]) => (Array.isArray(list) ? list.filter(isObject).map((entry) => ({ event, entry: entry as Entry })) : []))
}

function commandOf(entry: Entry): string | undefined {
  const list = Array.isArray(entry.hooks) ? entry.hooks : []
  const only = list.length === 1 && isObject(list[0]) && list[0].type === 'command' ? list[0].command : undefined
  return typeof only === 'string' ? only : undefined
}

export function parseHooksFile(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (!isObject(parsed)) throw new Error('hooks.json must be a JSON object')
  return parsed
}

export function hookRows(text: string): readonly HookRow[] {
  return entries(parseHooksFile(text)).map(({ event, entry }, index) => {
    const command = commandOf(entry)
    const script = command ? COMMAND.exec(command)?.[1] ?? null : null
    return {
      index,
      event,
      matcher: typeof entry.matcher === 'string' ? entry.matcher : '*',
      description: typeof entry.description === 'string' ? entry.description : '',
      script,
      locked: script === null,
      ...(script === null && { command: command ?? JSON.stringify(entry.hooks) }),
    }
  })
}

export function availableScripts(paths: ProjectPaths): string[] {
  return fs.existsSync(paths.hookScriptsDir)
    ? fs.readdirSync(paths.hookScriptsDir).filter((f) => f.endsWith('.js') && NAME_PATTERN.test(f.slice(0, -3))).map((f) => f.slice(0, -3)).sort()
    : []
}

const EDIT_KEYS = ['event', 'matcher', 'description', 'script', 'from']

/**
 * Builds the new hooks.json from the list the page sends. A command can only be a script that
 * exists in scripts/hooks; a hand-written command is kept untouched (`{ keep: index }`) or dropped.
 */
export function buildHooks(text: string, request: unknown, scripts: readonly string[]): Built {
  const original = parseHooksFile(text)
  const old = entries(original)
  if (!Array.isArray(request)) return { ok: false, errors: ['"hooks" must be a list'] }
  if (request.length > MAX_HOOKS) return { ok: false, errors: [`A hook list may have at most ${MAX_HOOKS} entries`] }

  const knownEvents = [...new Set([...HOOK_EVENTS, ...old.map((o) => o.event)])]
  const rows = hookRows(text)
  const errors: string[] = []
  const kept = new Set<number>()
  const usedFrom = new Set<number>()
  const grouped = new Map<string, unknown[]>()
  const add = (event: string, entry: unknown): void => void grouped.set(event, [...(grouped.get(event) ?? []), entry])

  request.forEach((item: unknown, position) => {
    const label = `hook ${position + 1}`
    if (!isObject(item)) return void errors.push(`${label} must be an object`)

    if ('keep' in item) {
      const index = item.keep
      const target = typeof index === 'number' ? old[index] : undefined
      if (!target) return void errors.push(`${label}: keep points to no such hook`)
      if (rows[index as number].script !== null) return void errors.push(`${label}: only a hand-written (locked) hook can be kept as it is`)
      if (kept.has(index as number)) return void errors.push(`${label}: keep is used twice`)
      kept.add(index as number)
      return add(target.event, target.entry)
    }

    for (const key of Object.keys(item).filter((k) => !EDIT_KEYS.includes(k))) errors.push(`${label}: Unknown field: ${key} (a command cannot be written here, only a script chosen)`)
    const { event, matcher, script } = item
    if (typeof event !== 'string' || !knownEvents.includes(event)) errors.push(`${label}: event must be one of ${knownEvents.join(', ')}`)
    if (typeof matcher !== 'string' || !MATCHER.test(matcher)) errors.push(`${label}: matcher may only use letters, digits and _ | * . : - (up to 100 characters)`)
    if (typeof script !== 'string' || !scripts.includes(script)) errors.push(`${label}: script must be one of the files in scripts/hooks (${scripts.join(', ')})`)
    const description = optionalLine(item.description, `${label}: description`, 200, errors)
    // An edited hook keeps every key the page does not show (a timeout, for example).
    const origin = typeof item.from === 'number' ? old[item.from] : undefined
    if (item.from !== undefined && (!origin || rows[item.from as number].script === null || usedFrom.has(item.from as number))) {
      errors.push(`${label}: from must point at a script hook of the current file, once`)
    } else if (typeof item.from === 'number') usedFrom.add(item.from)
    if (errors.length === 0 || errors.every((e) => !e.startsWith(label))) {
      const { matcher: _m, hooks: oldHooks, description: _d, ...entryExtras } = (origin?.entry ?? {}) as Record<string, unknown>
      const innerExtras = Array.isArray(oldHooks) && isObject(oldHooks[0]) ? Object.fromEntries(Object.entries(oldHooks[0]).filter(([k]) => k !== 'type' && k !== 'command')) : {}
      add(event as string, { ...entryExtras, matcher, hooks: [{ type: 'command', command: `node "\${CLAUDE_PLUGIN_ROOT}/scripts/hooks/${script}.js"`, ...innerExtras }], ...(description && { description }) })
    }
  })

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, content: `${JSON.stringify({ ...original, hooks: Object.fromEntries(grouped) }, null, 2)}\n` }
}
