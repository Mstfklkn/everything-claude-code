import type { TaskState } from './types.ts'

const BLOCKING: readonly TaskState['status'][] = ['failed', 'skipped']

/** Pending tasks whose dependencies are all done. */
export function readyTasks(tasks: readonly TaskState[]): readonly TaskState[] {
  const done = new Set(tasks.filter((task) => task.status === 'done').map((task) => task.id))
  return tasks.filter((task) => task.status === 'pending' && task.dependsOn.every((id) => done.has(id)))
}

/** Marks pending tasks as skipped when something they depend on failed or was skipped (repeats until stable). */
export function skipBlocked(tasks: readonly TaskState[]): readonly TaskState[] {
  let current = tasks
  for (;;) {
    const blocked = new Set(current.filter((task) => BLOCKING.includes(task.status)).map((task) => task.id))
    const next = current.map((task): TaskState =>
      task.status === 'pending' && task.dependsOn.some((id) => blocked.has(id))
        ? { ...task, status: 'skipped', error: 'a task it depends on did not finish' }
        : task,
    )
    if (next.every((task, index) => task === current[index])) return current
    current = next
  }
}

export function applyPatch(tasks: readonly TaskState[], id: string, patch: Partial<Omit<TaskState, 'id'>>): readonly TaskState[] {
  if (!tasks.some((task) => task.id === id)) throw new Error(`Unknown task: ${id}`)
  return tasks.map((task) => (task.id === id ? { ...task, ...patch } : task))
}

export function isFinished(tasks: readonly TaskState[]): boolean {
  return tasks.every((task) => task.status !== 'pending' && task.status !== 'running')
}
