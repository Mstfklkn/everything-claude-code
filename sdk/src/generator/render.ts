import type { AgentSpec } from './spec.ts'

/** Plain YAML scalars break on these; quote the value instead. */
const NEEDS_QUOTING = /^[\s>|!&*?%@`'"{}[\],#-]|: |\s#|:$|\s$/

const quote = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const scalar = (value: string): string => (NEEDS_QUOTING.test(value) ? quote(value) : value)

/** Indents continuation lines so multi-line items stay inside their list entry. */
const indent = (item: string): string => item.replace(/\n/g, '\n  ')

const bullets = (items: readonly string[]): string => items.map((item) => `- ${indent(item)}`).join('\n')
const numbered = (items: readonly string[]): string => items.map((item, i) => `${i + 1}. ${indent(item)}`).join('\n')

function frontmatter(spec: AgentSpec): string {
  const lines = [
    `name: ${spec.name}`,
    `description: ${scalar(spec.description)}`,
    `tools: ${spec.tools.join(', ')}`,
    `model: ${spec.model}`,
    ...(spec.color ? [`color: ${spec.color}`] : []),
  ]
  return `---\n${lines.join('\n')}\n---`
}

function sections(spec: AgentSpec): string[] {
  const intro = `You are ${spec.role.replace(/\.+$/, '')}.`
  return [
    intro,
    spec.responsibilities.length > 0 ? `## Your Role\n\n${bullets(spec.responsibilities)}` : '',
    spec.process.length > 0 ? `## Process\n\n${numbered(spec.process)}` : '',
    spec.outputFormat ? `## Output Format\n\n${spec.outputFormat}` : '',
    spec.rules.length > 0 ? `## Rules\n\n${bullets(spec.rules)}` : '',
  ].filter(Boolean)
}

/** Renders a validated spec as an agent markdown file compatible with Claude Code and the SDK loader. */
export function renderAgent(spec: AgentSpec): string {
  return `${frontmatter(spec)}\n\n${sections(spec).join('\n\n')}\n`
}
