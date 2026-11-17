import { z } from 'zod'

import type { Plan, Team } from './types.ts'

export const MAX_TASKS = 12
export const MAX_INSTRUCTIONS = 2000
export const MAX_SUMMARY = 1000

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
/** Model text must not carry terminal escape codes into the approval screen. */
const plain = (text: string): string => text.replace(CONTROL, '?')

const TaskSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, 'id must be lowercase letters, digits and dashes'),
  title: z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u007f-\u009f]*$/, 'title must not contain control characters'),
  agent: z.string().trim().min(1),
  instructions: z.string().trim().min(1).max(MAX_INSTRUCTIONS).transform(plain),
  dependsOn: z.array(z.string()).max(MAX_TASKS).default([]),
})

const PlanSchema = z.object({
  summary: z.string().trim().min(1).max(MAX_SUMMARY).transform(plain),
  tasks: z.array(TaskSchema).min(1, 'the plan needs at least one task').max(MAX_TASKS, `at most ${MAX_TASKS} tasks`),
})

export type PlanResult = { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly errors: readonly string[] }

const FENCE = /```(?:json)?\s*([\s\S]*?)```/i

function outermostBraces(text: string): string | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return start !== -1 && end > start ? text.slice(start, end + 1) : undefined
}

/** The JSON object in a model answer: a fenced block, else the outermost braces. */
export function extractJson(text: string): string | undefined {
  const fenced = FENCE.exec(text)?.[1]?.trim()
  if (fenced?.startsWith('{')) return fenced
  return outermostBraces(text)
}

function findCycle(tasks: Plan['tasks']): boolean {
  const deps = new Map(tasks.map((task) => [task.id, task.dependsOn]))
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (id: string): boolean => {
    if (state.get(id) === 'done') return false
    if (state.get(id) === 'visiting') return true
    state.set(id, 'visiting')
    const cyclic = (deps.get(id) ?? []).some(visit)
    state.set(id, 'done')
    return cyclic
  }
  return tasks.some((task) => visit(task.id))
}

/** Everything wrong with a plan beyond its shape: unknown members, duplicate ids, bad dependencies, cycles. */
export function planErrors(plan: Plan, team: Team): string[] {
  const ids = plan.tasks.map((task) => task.id)
  const known = new Set(ids)
  const errors: string[] = []
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index)
  if (duplicates.length > 0) errors.push(`duplicate task ids: ${[...new Set(duplicates)].join(', ')}`)
  for (const task of plan.tasks) {
    if (!team.members.includes(task.agent)) errors.push(`task ${task.id}: agent "${task.agent}" is not a member of the team`)
    for (const dep of task.dependsOn) {
      if (dep === task.id) errors.push(`task ${task.id} depends on itself`)
      else if (!known.has(dep)) errors.push(`task ${task.id} depends on unknown task "${dep}"`)
    }
  }
  if (errors.length === 0 && findCycle(plan.tasks)) errors.push('the dependencies contain a cycle')
  return errors
}

/** Turns the leader's answer into a checked plan, or lists everything that is wrong with it. */
export function parsePlan(text: string, team: Team): PlanResult {
  const candidates = [extractJson(text), outermostBraces(text)].filter((value, index, all): value is string => value !== undefined && all.indexOf(value) === index)
  if (candidates.length === 0) return { ok: false, errors: ['the answer contains no JSON object'] }

  let raw: unknown
  for (const candidate of candidates) {
    try {
      raw = JSON.parse(candidate)
      break
    } catch {
      // try the next candidate: a fenced block can be cut short by backticks inside a string
    }
  }
  if (raw === undefined) return { ok: false, errors: ['the JSON could not be parsed'] }

  const parsed = PlanSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'plan'}: ${issue.message}`) }
  }

  const plan: Plan = parsed.data
  const errors = planErrors(plan, team)
  return errors.length > 0 ? { ok: false, errors } : { ok: true, plan }
}
