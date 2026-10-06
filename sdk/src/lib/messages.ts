import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

/** SDK-independent view of an agent message, safe to store and send to clients. */
export type AgentMessage =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tool'; readonly name: string }
  | { readonly kind: 'result'; readonly ok: boolean; readonly text: string }

/**
 * Reduces an SDK message to the parts clients may see. Tool inputs are
 * deliberately dropped: they can contain file contents and paths.
 */
export function summarizeMessage(message: SDKMessage): readonly AgentMessage[] {
  if (message.type === 'assistant') {
    return message.message.content.flatMap((block): AgentMessage[] => {
      if (block.type === 'text') return [{ kind: 'text', text: block.text }]
      if (block.type === 'tool_use') return [{ kind: 'tool', name: block.name }]
      return []
    })
  }

  if (message.type === 'result') {
    return message.subtype === 'success'
      ? [{ kind: 'result', ok: true, text: message.result }]
      : [{ kind: 'result', ok: false, text: `Agent stopped: ${message.subtype}` }]
  }

  return []
}
