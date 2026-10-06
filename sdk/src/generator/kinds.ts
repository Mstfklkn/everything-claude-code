import fs from 'node:fs'
import path from 'node:path'

import { parseAgentMarkdown, splitFrontmatter } from '../subagents/load-md.ts'
import { validateCommandSpec, validateSkillSpec } from './doc-spec.ts'
import type { Result } from './fields.ts'
import { lintAgentFile, lintCommandFile, lintCommandSpec, lintSkillFile, lintSkillSpec, lintSpec } from './lint.ts'
import type { LintOptions, LintReport } from './lint.ts'
import { renderAgent, renderCommand, renderSkill } from './render.ts'
import { validateSpec } from './spec.ts'
import { writeAgentFile, writeSkillFile, type WriteOptions } from './write.ts'

export type KindName = 'agent' | 'skill' | 'command'

/** Everything the CLI needs to treat agents, skills and commands the same way. */
export interface Kind {
  readonly label: string
  /** Validates untrusted input; the spec is opaque to the CLI apart from its name. */
  validate(input: unknown): Result<{ readonly name: string }>
  lint(spec: never, options: LintOptions): LintReport
  render(spec: never): string
  write(options: WriteOptions): string
  lintFile(name: string, content: string): LintReport
  names(dir: string): string[]
  filePath(dir: string, name: string): string
  summarize(content: string, name: string): string
}

const mdNames = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort() : []

const skillNames = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'SKILL.md'))).sort()
    : []

const mdPath = (dir: string, name: string): string => path.join(dir, `${name}.md`)

function summarizeAgent(content: string, name: string): string {
  const { definition } = parseAgentMarkdown(content)
  return `${name}  [${definition.model ?? 'default'}]  ${definition.tools?.join(', ') ?? '(all)'}\n    ${definition.description}\n`
}

const summarizeDoc = (content: string, name: string): string =>
  `${name}\n    ${splitFrontmatter(content).meta.description ?? '(no description)'}\n`

// The generic Kind interface erases spec types; each entry's own functions stay fully typed.
export const KINDS: Readonly<Record<KindName, Kind>> = {
  agent: {
    label: 'agent',
    validate: validateSpec,
    lint: lintSpec as Kind['lint'],
    render: renderAgent as Kind['render'],
    write: writeAgentFile,
    lintFile: lintAgentFile,
    names: mdNames,
    filePath: mdPath,
    summarize: summarizeAgent,
  },
  skill: {
    label: 'skill',
    validate: validateSkillSpec,
    lint: lintSkillSpec as Kind['lint'],
    render: renderSkill as Kind['render'],
    write: writeSkillFile,
    lintFile: lintSkillFile,
    names: skillNames,
    filePath: (dir, name) => path.join(dir, name, 'SKILL.md'),
    summarize: summarizeDoc,
  },
  command: {
    label: 'command',
    validate: validateCommandSpec,
    lint: lintCommandSpec as Kind['lint'],
    render: renderCommand as Kind['render'],
    write: writeAgentFile,
    lintFile: lintCommandFile,
    names: mdNames,
    filePath: mdPath,
    summarize: summarizeDoc,
  },
}
