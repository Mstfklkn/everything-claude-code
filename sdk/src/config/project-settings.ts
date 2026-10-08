import fs from 'node:fs'
import path from 'node:path'

import { isValidModel } from '../generator/spec.ts'

// Limits that used to be constants in the code. They live in a committed, secret-free file
// (project-settings.json) the panel can edit. Every value has a hard range that the file cannot
// exceed, so editing it can never lift the sandbox: it only tunes how much a run may use.

export interface ProjectSettings {
  readonly runs: { readonly timeoutSeconds: number; readonly maxTurns: number; readonly maxBudgetUsd: number }
  readonly orchestrator: { readonly timeoutSeconds: number; readonly maxTurns: number; readonly maxBudgetUsd: number }
  readonly generator: { readonly draftModel: string; readonly draftBudgetUsd: number }
}

export type ProjectSettingsChange = { readonly [G in keyof ProjectSettings]?: Partial<ProjectSettings[G]> }

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = Object.freeze({
  runs: Object.freeze({ timeoutSeconds: 300, maxTurns: 20, maxBudgetUsd: 1 }),
  orchestrator: Object.freeze({ timeoutSeconds: 600, maxTurns: 30, maxBudgetUsd: 3 }),
  generator: Object.freeze({ draftModel: 'sonnet', draftBudgetUsd: 0.5 }),
})

/** Allowed range of every number, [min, max]. */
export const PROJECT_SETTING_LIMITS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  'runs.timeoutSeconds': [10, 1800],
  'runs.maxTurns': [1, 100],
  'runs.maxBudgetUsd': [0.1, 10],
  'orchestrator.timeoutSeconds': [30, 3600],
  'orchestrator.maxTurns': [1, 100],
  'orchestrator.maxBudgetUsd': [0.1, 20],
  'generator.draftBudgetUsd': [0.05, 2],
})

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: readonly string[] }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Checks one value; returns the value, or a problem. */
function check(group: string, name: string, value: unknown): { value: unknown } | { problem: string } {
  if (group === 'generator' && name === 'draftModel') {
    return typeof value === 'string' && isValidModel(value) ? { value } : { problem: 'generator.draftModel must be a model alias or a claude-* id' }
  }
  const range = PROJECT_SETTING_LIMITS[`${group}.${name}`]
  if (!range) return { problem: `Unknown setting: ${group}.${name}` }
  const whole = name === 'maxTurns' && typeof value === 'number' && !Number.isInteger(value)
  if (whole || typeof value !== 'number' || !Number.isFinite(value) || value < range[0] || value > range[1]) {
    return { problem: `${group}.${name} must be a number from ${range[0]} to ${range[1]}` }
  }
  return { value }
}

function merge(base: ProjectSettings, change: unknown, strict: boolean): { settings: ProjectSettings; problems: string[] } {
  const problems: string[] = []
  const next: Record<string, Record<string, unknown>> = Object.fromEntries(Object.entries(base).map(([group, values]) => [group, { ...values }]))
  if (!isObject(change)) return { settings: base, problems: change === undefined ? [] : ['Settings must be a JSON object'] }

  for (const [group, values] of Object.entries(change)) {
    if (group === 'version') continue
    if (!(group in next) || !isObject(values)) {
      if (strict) problems.push(`Unknown settings group: ${group}`)
      continue
    }
    for (const [name, value] of Object.entries(values)) {
      if (!(name in next[group])) {
        if (strict) problems.push(`Unknown setting: ${group}.${name}`)
        continue
      }
      const checked = check(group, name, value)
      if ('problem' in checked) problems.push(checked.problem)
      else next[group][name] = checked.value
    }
  }
  return { settings: next as unknown as ProjectSettings, problems }
}

/** Reads settings from parsed JSON. Bad values fall back to the defaults, with a note each; the server must still start. */
export function parseProjectSettings(input: unknown): { settings: ProjectSettings; problems: string[] } {
  return merge(DEFAULT_PROJECT_SETTINGS, input, false)
}

export function readProjectSettings(file: string): ProjectSettings {
  try {
    return parseProjectSettings(JSON.parse(fs.readFileSync(file, 'utf8'))).settings
  } catch {
    return DEFAULT_PROJECT_SETTINGS
  }
}

/** The settings as stored, plus what was ignored. Used by the panel to show problems. */
export function inspectProjectSettings(file: string): { settings: ProjectSettings; problems: string[] } {
  try {
    return parseProjectSettings(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    return { settings: DEFAULT_PROJECT_SETTINGS, problems: missing ? [] : ['The settings file could not be read; the defaults apply'] }
  }
}

/** Validates a change against the current file and writes the result atomically. Nothing is written if any value is bad. */
export function updateProjectSettings(file: string, change: ProjectSettingsChange): Result<ProjectSettings> {
  const current = readProjectSettings(file)
  const { settings, problems } = merge(current, change, true)
  if (problems.length > 0) return { ok: false, errors: problems }

  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, ...settings }, null, 2)}\n`, { flag: 'wx', mode: 0o644 })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return { ok: true, value: settings }
}
