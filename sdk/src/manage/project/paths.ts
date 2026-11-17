import path from 'node:path'

/** Where the project's own files live. The panel only ever touches these, never a path a caller sends. */
export interface ProjectPaths {
  readonly root: string
  readonly settingsFile: string
  readonly rulesDir: string
  readonly contextsDir: string
  readonly hooksFile: string
  readonly hookScriptsDir: string
  readonly mcpFile: string
}

export const projectPaths = (root: string): ProjectPaths => ({
  root,
  settingsFile: path.join(root, 'project-settings.json'),
  rulesDir: path.join(root, 'rules'),
  contextsDir: path.join(root, 'contexts'),
  hooksFile: path.join(root, 'hooks', 'hooks.json'),
  hookScriptsDir: path.join(root, 'scripts', 'hooks'),
  mcpFile: path.join(root, 'mcp-configs', 'mcp-servers.json'),
})
