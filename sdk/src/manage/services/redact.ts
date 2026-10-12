import { redactText } from '../../lib/log-redact.ts'

/** Hides anything that looks like a key or token before text reaches a log view. */
export const redact = redactText
