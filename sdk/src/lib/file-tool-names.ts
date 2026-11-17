export const FILE_SERVER_NAME = 'files'
/** The MCP tools of a run that may change files. They are the only way it can: Write and Edit stay denied. */
export const FILE_TOOL_NAMES: readonly string[] = ['file_claim', 'file_edit', 'file_write', 'file_release'].map((tool) => `mcp__${FILE_SERVER_NAME}__${tool}`)
