import type { AiRunner } from './ai.ts'

export interface GeneratorIo {
  stdout(text: string): void
  stderr(text: string): void
}

export interface GeneratorDeps {
  /** Default directories per kind. A kind without one cannot be used unless --dir is given. */
  readonly agentsDir: string
  readonly skillsDir?: string
  readonly commandsDir?: string
  /** Enables --ai. Absent means the mode is not configured. */
  readonly ai?: AiRunner
}

export const EXIT_OK = 0
export const EXIT_FAILED = 1
export const EXIT_USAGE = 2

/** Thrown for configuration problems that map to the usage exit code. */
export class UsageError extends Error {}
