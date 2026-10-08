import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

/** SDK-independent view of an agent message, safe to store and send to clients. */
export type AgentMessage =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'tool'; readonly name: string; /** For the Agent tool: which subagent was asked. */ readonly detail?: string }
  | { readonly kind: 'result'; readonly ok: boolean; readonly text: string }

const SUBAGENT_NAME = /^[a-z][a-z0-9-]{0,49}$/

/** Tool inputs stay private, except the name of the subagent an Agent call asks for, and only if it looks like an agent name. */
function toolMessage(name: string, input: unknown): AgentMessage {
  const asked = name === 'Agent' && typeof input === 'object' && input !== null ? (input as { subagent_type?: unknown }).subagent_type : undefined
  return typeof asked === 'string' && SUBAGENT_NAME.test(asked) ? { kind: 'tool', name, detail: asked } : { kind: 'tool', name }
}

/**
 * Reduces an SDK message to the parts clients may see. Tool inputs are
 * deliberately dropped: they can contain file contents and paths.
 */
export function summarizeMessage(message: SDKMessage): readonly AgentMessage[] {
  if (message.type === 'assistant') {
    return message.message.content.flatMap((block): AgentMessage[] => {
      if (block.type === 'text') return [{ kind: 'text', text: block.text }]
      if (block.type === 'tool_use') return [toolMessage(block.name, block.input)]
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
