/**
 * Hand-written SDK message sequences shaped like Claude Agent SDK output.
 * They let the whole stack be tested offline, so no model call (and no spend)
 * is ever needed. Tool inputs and thinking blocks carry markers that must
 * never reach API clients.
 */

export const SECRET_MARKER = 'TOP_SECRET_TOOL_INPUT_42'
export const THINKING_MARKER = 'PRIVATE_THINKING_77'

const base = { session_id: 'session-1', parent_tool_use_id: null }

const toolUse = (id: string, name: string, input: Record<string, unknown>) => ({
  ...base,
  type: 'assistant',
  uuid: `uuid-${id}`,
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
})

const result = (subtype: string, extra: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype,
  uuid: 'uuid-result',
  session_id: 'session-1',
  is_error: subtype !== 'success',
  duration_ms: 1200,
  duration_api_ms: 1000,
  num_turns: 3,
  total_cost_usd: 0.01,
  ...extra,
})

const init = {
  type: 'system',
  subtype: 'init',
  uuid: 'uuid-init',
  session_id: 'session-1',
  tools: ['Read', 'Grep', 'Glob', 'Agent'],
}

/** Delegates to a subagent, reads files, then answers. */
export const successRun: readonly unknown[] = [
  init,
  toolUse('t1', 'Agent', { prompt: SECRET_MARKER }),
  toolUse('t2', 'Read', { file_path: `/repo/${SECRET_MARKER}` }),
  {
    ...base,
    type: 'user',
    uuid: 'uuid-tool-result',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't2', content: `file body ${SECRET_MARKER}` }],
    },
  },
  {
    ...base,
    type: 'assistant',
    uuid: 'uuid-text',
    message: {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: THINKING_MARKER },
        { type: 'text', text: 'Plan: step one, step two' },
      ],
    },
  },
  result('success', { result: 'Final plan text' }),
]

export const maxTurnsRun: readonly unknown[] = [
  init,
  toolUse('t1', 'Read', { file_path: '/repo/a.ts' }),
  result('error_max_turns'),
]

export const executionErrorRun: readonly unknown[] = [init, result('error_during_execution')]

/** Ends without a result message. */
export const noResultRun: readonly unknown[] = [init, toolUse('t1', 'Read', { file_path: '/repo/a.ts' })]
