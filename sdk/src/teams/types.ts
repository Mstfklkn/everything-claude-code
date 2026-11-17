export interface Team {
  readonly name: string
  readonly description: string
  /** The agent that plans the work and writes the final report (for example project-manager). */
  readonly leader: string
  /** The agents that can be given tasks. */
  readonly members: readonly string[]
}

export interface PlanTask {
  readonly id: string
  readonly title: string
  readonly agent: string
  readonly instructions: string
  readonly dependsOn: readonly string[]
}

export interface Plan {
  readonly summary: string
  readonly tasks: readonly PlanTask[]
}

export type TaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface TaskState extends PlanTask {
  readonly status: TaskStatus
  readonly attempts: number
  readonly runId?: string
  readonly output?: string
  readonly error?: string
}

export type TeamRunStatus = 'planning' | 'planned' | 'running' | 'done' | 'failed' | 'cancelled'

export interface TeamRun {
  readonly id: string
  readonly team: string
  readonly goal: string
  readonly status: TeamRunStatus
  readonly createdAt: number
  readonly updatedAt: number
  readonly summary?: string
  readonly tasks: readonly TaskState[]
  readonly report?: string
  readonly error?: string
}
