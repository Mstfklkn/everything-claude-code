export interface SseMessage {
  readonly id: string | undefined
  readonly event: string | undefined
  readonly data: string
}

function parseBlock(block: string): SseMessage | undefined {
  let id: string | undefined
  let event: string | undefined
  const data: string[] = []

  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')

    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return event === undefined && data.length === 0 ? undefined : { id, event, data: data.join('\n') }
}

/**
 * Parses a Server-Sent Events byte stream. Events may be split across chunks
 * (even in the middle of a multi-byte character); an incomplete trailing
 * event is dropped.
 */
export async function* parseSse(source: AsyncIterable<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder()
  let buffer = ''

  for await (const chunk of source) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n')

    for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
      const message = parseBlock(buffer.slice(0, end))
      buffer = buffer.slice(end + 2)
      if (message) yield message
    }
  }
}
