export interface ClientEvent {
  readonly seq: number
  readonly type: 'status' | 'message'
  readonly data: Readonly<Record<string, unknown>>
}

/** Removes control characters (including ESC) so model output cannot drive the terminal. */
export const clean = (value: unknown): string =>
  String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')

/** One human-readable block for a run event, without a trailing newline. */
export function formatEvent(event: ClientEvent): string {
  const { type, data } = event

  if (type === 'status') {
    const error = typeof data.error === 'string' ? ` - ${clean(data.error)}` : ''
    return `[status] ${clean(data.status)}${error}`
  }
  if (data.kind === 'tool') return `[tool] ${clean(data.name)}${typeof data.detail === 'string' ? ` -> ${clean(data.detail)}` : ''}`
  if (data.kind === 'text') return `[text]\n${clean(data.text)}`
  return `[${type}] ${clean(JSON.stringify(data))}`
}
