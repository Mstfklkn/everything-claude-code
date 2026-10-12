import type { BoardAccess } from './board.ts'
import type { FileAccess } from './workspace.ts'

/** What a run of a batch may share with the others: a notice board, and files it may change. */
export interface Collaboration {
  readonly board?: BoardAccess
  readonly files?: FileAccess
}
