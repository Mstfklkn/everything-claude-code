import fs from 'node:fs'
import path from 'node:path'
import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk'

export interface ParsedAgent {
  readonly name: string
  readonly definition: AgentDefinition
  /** Agents this one may call as an orchestrator. Not part of the SDK definition; the registry reads it. */
  readonly delegates: readonly string[]
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

/** Strips one pair of matching surrounding quotes. Multi-line YAML values are not supported. */
function unquote(value: string): string {
  const quoted = /^(['"])(.*)\1$/.exec(value)
  if (!quoted) return value
  return quoted[1] === '"' ? quoted[2].replace(/\\(["\\])/g, '$1') : quoted[2]
}

function parseFrontmatter(block: string): Record<string, string> {
  return Object.fromEntries(
    block
      .split(/\r?\n/)
      .map((line) => line.match(/^([\w-]+):\s*(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], unquote(m[2].trim())]),
  )
}

function splitList(value: string | undefined): string[] | undefined {
  if (!value) return undefined
  const items = value.split(',').map((item) => item.trim()).filter(Boolean)
  return items.length > 0 ? items : undefined
}

function positiveInt(value: string | undefined): number | undefined {
  return value !== undefined && /^\d+$/.test(value) && Number(value) >= 1 ? Number(value) : undefined
}

const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const isEffort = (value: string | undefined): value is (typeof EFFORT_LEVELS)[number] =>
  (EFFORT_LEVELS as readonly string[]).includes(value ?? '')

/** Splits a markdown file into its frontmatter key/value pairs and body. Throws without frontmatter. */
export function splitFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const match = content.match(FRONTMATTER)
  if (!match) throw new Error('File is missing YAML frontmatter')
  return { meta: parseFrontmatter(match[1]), body: match[2].trim() }
}

/** Converts a Claude Code agent markdown file into an SDK AgentDefinition. */
export function parseAgentMarkdown(content: string): ParsedAgent {
  const match = content.match(FRONTMATTER)
  if (!match) {
    throw new Error('Agent file is missing YAML frontmatter')
  }

  const meta = parseFrontmatter(match[1])
  if (!meta.name) throw new Error('Agent frontmatter is missing "name"')
  if (!meta.description) {
    throw new Error(`Agent "${meta.name}" frontmatter is missing "description"`)
  }

  const definition: AgentDefinition = {
    description: meta.description,
    prompt: match[2].trim(),
    ...(splitList(meta.tools) && { tools: splitList(meta.tools) }),
    ...(meta.model && { model: meta.model }),
    ...(splitList(meta.disallowedTools) && { disallowedTools: splitList(meta.disallowedTools) }),
    ...(splitList(meta.skills) && { skills: splitList(meta.skills) }),
    ...(positiveInt(meta.maxTurns) !== undefined && { maxTurns: positiveInt(meta.maxTurns) }),
    ...(isEffort(meta.effort) && { effort: meta.effort }),
  }

  return { name: meta.name, definition, delegates: splitList(meta.delegates) ?? [] }
}

const AGENT_FILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Loads one agent from `<dir>/<name>.md`. The name in the file must match, so a file defines only its own agent. */
export function loadAgentDefinition(dir: string, name: string): AgentDefinition {
  if (!AGENT_FILE_NAME.test(name)) throw new Error(`Unknown subagent: ${name}`)
  const file = path.join(dir, `${name}.md`)
  if (!fs.existsSync(file)) throw new Error(`Unknown subagent: ${name}`)
  const parsed = parseAgentMarkdown(fs.readFileSync(file, 'utf8'))
  if (parsed.name !== name) throw new Error(`Agent file ${name}.md declares the name "${parsed.name}"`)
  return parsed.definition
}

/** Loads every *.md agent in a directory, keyed by agent name. */
export function loadAgentDefinitions(
  dir: string,
): Readonly<Record<string, AgentDefinition>> {
  if (!fs.existsSync(dir)) {
    throw new Error(`Agents directory not found: ${dir}`)
  }

  const entries = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => {
      try {
        return parseAgentMarkdown(fs.readFileSync(path.join(dir, file), 'utf8'))
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`Failed to load agent ${file}: ${reason}`)
      }
    })

  return Object.fromEntries(entries.map((e) => [e.name, e.definition]))
}
