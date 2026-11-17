import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkToolAccess } from '../src/hooks/path-guard.ts'
import { buildOptions } from '../src/lib/run-agent.ts'
import { BOARD_TOOL_NAMES, boardServer } from '../src/lib/board-tools.ts'
import { boardAccess, createBoard } from '../src/services/board.ts'

test('without a board the run gets no extra tool and no MCP server', () => {
  const options = buildOptions({})
  assert.deepEqual(options.mcpServers, {})
  assert.ok(!options.allowedTools?.some((name) => name.startsWith('mcp__')))
})

test('with a board the run gets exactly the two board tools', () => {
  const options = buildOptions({}, undefined, { board: boardAccess(createBoard(), 'alpha') })
  assert.deepEqual(Object.keys(options.mcpServers ?? {}), ['board'])
  for (const name of BOARD_TOOL_NAMES) assert.ok(options.allowedTools?.includes(name), name)
  assert.equal(options.strictMcpConfig, true)
  assert.ok(options.disallowedTools?.includes('Write'))
})

test('the path guard lets the board tools through and still denies other MCP tools', () => {
  for (const name of BOARD_TOOL_NAMES) assert.equal(checkToolAccess('/tmp', name, {}), undefined, name)
  assert.match(checkToolAccess('/tmp', 'mcp__other__thing', {}) ?? '', /not allowed/)
})

test('the board server writes under the run\'s own agent name and reads what others posted', async () => {
  const board = createBoard()
  board.post('beta', 'api is v2')
  const server = boardServer(boardAccess(board, 'alpha'))
  assert.equal(server.name, 'board')
  const tools = (server.instance as unknown as { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }> }> })._registeredTools
  const read = await tools.board_read.handler({}, {})
  assert.match(read.content[0].text, /beta/)
  assert.match(read.content[0].text, /api is v2/)
  const post = await tools.board_post.handler({ text: 'hello' }, {})
  assert.equal(post.isError, undefined)
  assert.equal(board.read().at(-1)?.agent, 'alpha')
  const empty = await tools.board_post.handler({ text: '  ' }, {})
  assert.equal(empty.isError, true)
})

test('a subagent never gets an MCP tool, even when the board is on', async () => {
  const { clampSubagent } = await import('../src/lib/run-agent.ts')
  const clamped = clampSubagent({ description: 'd', prompt: 'p', tools: ['Read', ...BOARD_TOOL_NAMES] })
  assert.deepEqual(clamped.tools, ['Read'])
})
