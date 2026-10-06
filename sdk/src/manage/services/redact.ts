const PATTERNS: readonly RegExp[] = [/[0-9a-f]{32,}/gi, /sk-[A-Za-z0-9_-]{16,}/g, /Bearer\s+\S+/g]

/** Hides anything that looks like a key or token before text reaches a log view. */
export function redact(text: string): string {
  return PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '••••'), text)
}
