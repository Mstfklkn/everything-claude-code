import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

import type { FileAccess } from '../services/workspace.ts'
import { FILE_SERVER_NAME } from './file-tool-names.ts'

const reply = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], ...(isError && { isError: true }) })

/** Runs one file action. Every refusal (locked file, bad path, text not found) is returned as text the agent can act on. */
async function attempt(action: () => string) {
  try {
    return reply(action())
  } catch (error) {
    return reply(error instanceof Error ? error.message : 'The file action failed.', true)
  }
}

const filePath = z.string().min(1).max(500).describe('Path relative to the repository.')

/** An in-process MCP server with the file tools for one run. All checks happen in the workspace, not here. */
export function fileServer(files: FileAccess): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: FILE_SERVER_NAME,
    tools: [
      tool('file_claim', 'Claims a file so the other agents leave it alone while you work on it. Editing or writing a file claims it for you too. A claim ends by itself after two minutes without a change.', { path: filePath }, async ({ path }) => attempt(() => files.claim(path))),
      tool(
        'file_edit',
        'Replaces one exact piece of text in an existing file. The text must occur once (or set replace_all). Read the file first and edit what you read; if the text is not found, read the file again.',
        { path: filePath, old_text: z.string().min(1).max(100_000), new_text: z.string().max(100_000), replace_all: z.boolean().optional() },
        async ({ path, old_text, new_text, replace_all }) => attempt(() => files.edit(path, old_text, new_text, replace_all === true)),
      ),
      tool('file_write', 'Creates a file or replaces it completely. Prefer file_edit for existing files.', { path: filePath, content: z.string().max(200_000) }, async ({ path, content }) => attempt(() => files.write(path, content))),
      tool('file_release', 'Gives a claimed file back so another agent can change it. Do this when you are done with it.', { path: filePath }, async ({ path }) => attempt(() => files.release(path))),
    ],
  })
}
