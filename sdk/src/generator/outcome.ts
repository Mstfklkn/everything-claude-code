import { EXIT_FAILED, EXIT_OK, type GeneratorIo } from './io.ts'

/** What a command that creates or changes a file did (or would do). Printed as text or as JSON. */
export interface Outcome {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
  readonly file?: string
  readonly written: boolean
  /** The full text that was or would be saved (JSON output only). */
  readonly content?: string
  /** What changes in an existing file (JSON output only). */
  readonly diff?: string
  /** What the text output prints on success. */
  readonly text: string
}

export const failed = (errors: readonly string[]): Outcome => ({ ok: false, errors, warnings: [], written: false, text: '' })

export const warningLines = (warnings: readonly string[]): string => warnings.map((w) => `[warning] ${w}\n`).join('')

/** Prints an outcome and returns the exit code. JSON mode puts everything, errors included, on stdout. */
export function emit(outcome: Outcome, json: boolean, io: GeneratorIo): number {
  if (json) {
    const { text: _text, ...data } = outcome
    io.stdout(`${JSON.stringify(data, null, 2)}\n`)
  } else if (!outcome.ok) {
    outcome.errors.forEach((e) => io.stderr(`error: ${e}\n`))
  } else {
    io.stdout(outcome.text)
  }
  return outcome.ok ? EXIT_OK : EXIT_FAILED
}
