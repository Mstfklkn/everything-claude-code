import type { CommandSpec, SkillSpec } from './doc-spec.ts'
import type { AgentSpec } from './spec.ts'

/** Plain YAML scalars break on these; quote the value instead. */
const NEEDS_QUOTING = /^[\s>|!&*?%@`'"{}[\],#-]|: |\s#|:$|\s$/

const quote = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
export const scalar = (value: string): string => (NEEDS_QUOTING.test(value) ? quote(value) : value)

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
    ...(spec.disallowedTools.length > 0 ? [`disallowedTools: ${spec.disallowedTools.join(', ')}`] : []),
    ...(spec.maxTurns !== undefined ? [`maxTurns: ${spec.maxTurns}`] : []),
    ...(spec.skills.length > 0 ? [`skills: ${spec.skills.join(', ')}`] : []),
    ...(spec.effort ? [`effort: ${spec.effort}`] : []),
    ...(spec.delegates.length > 0 ? [`delegates: ${spec.delegates.join(', ')}`] : []),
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

const titleCase = (name: string): string => name.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

const section = (heading: string, body: string): string => (body ? `## ${heading}\n\n${body}` : '')

const joinDocument = (head: string, blocks: readonly string[]): string =>
  `${head}\n\n${blocks.filter(Boolean).join('\n\n')}\n`

/** Renders a skill as skills/<name>/SKILL.md. */
export function renderSkill(spec: SkillSpec): string {
  const head = [
    '---',
    `name: ${spec.name}`,
    `description: ${scalar(spec.description)}`,
    ...(spec.allowedTools.length > 0 ? [`allowed-tools: ${spec.allowedTools.join(', ')}`] : []),
    ...(spec.disableModelInvocation ? ['disable-model-invocation: true'] : []),
    '---',
  ].join('\n')

  return joinDocument(head, [
    `# ${titleCase(spec.name)}`,
    spec.purpose,
    section('When to Use', bullets(spec.whenToUse)),
    section('Steps', numbered(spec.steps)),
    section('Rules', bullets(spec.rules)),
  ])
}

/** Renders a slash command as commands/<name>.md (the repo's style: no name in the frontmatter). */
export function renderCommand(spec: CommandSpec): string {
  const head = [
    '---',
    `description: ${scalar(spec.description)}`,
    ...(spec.argumentHint ? [`argument-hint: ${scalar(spec.argumentHint)}`] : []),
    ...(spec.allowedTools.length > 0 ? [`allowed-tools: ${spec.allowedTools.join(', ')}`] : []),
    ...(spec.model ? [`model: ${spec.model}`] : []),
    '---',
  ].join('\n')

  return joinDocument(head, [
    `# ${titleCase(spec.name)} Command`,
    spec.purpose,
    spec.argumentHint ? 'Request: $ARGUMENTS' : '',
    section('Steps', numbered(spec.steps)),
    section('Rules', bullets(spec.rules)),
  ])
}
