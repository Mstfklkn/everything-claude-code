import fs from 'node:fs'
import path from 'node:path'
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk'

import { BOARD_TOOL_NAMES } from '../lib/board-tools.ts'
import { FILE_TOOL_NAMES } from '../lib/file-tool-names.ts'
import { defaultLog, type LogFn } from '../lib/logger.ts'

/** Tools that carry no file path. Every other tool is denied (fail closed). */
const PATHLESS_TOOLS: readonly string[] = ['Agent', 'Task', ...BOARD_TOOL_NAMES]

const SENSITIVE_NAMES: readonly RegExp[] = [
  /^\.env/, // .env, .env.local, .env-local, .env~, .envrc
  /\.env(\.(?!(?:[cm]?[jt]s|d\.ts|tsx|jsx)$)|$)/, // prod.env, prod.env.bak, config.env.local (not source files such as app.env.ts)
  /\.(pem|key|p12|pfx|jks|keystore|tfvars)$/,
  /^\.(pgpass|htpasswd)$/,
  /service[-_]?account.*\.json$/,
  /^secrets?\.(json|ya?ml|toml)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  /^\.(npmrc|netrc|pypirc|git-credentials)$/,
  /^credentials/,
]
const EXAMPLE_FILE = /\.(example|sample|template)$/
const SENSITIVE_DIRS: readonly string[] = ['.git', '.ssh', '.aws', '.gnupg', '.kube', '.docker']
const GLOB_CHARS = /[*?[\]{}]/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

type Input = Readonly<Record<string, unknown>>

/** Lowercased NFKC form, so look-alikes (Kelvin sign, long s) fold to plain letters. */
const fold = (value: string): string => value.normalize('NFKC').toLowerCase()

/** Resolves symlinks; for paths that do not exist yet, resolves the nearest existing parent. */
function realpathLoose(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    const parent = path.dirname(target)
    if (parent === target) return target
    return path.join(realpathLoose(parent), path.basename(target))
  }
}

function isInside(realRoot: string, candidate: string): boolean {
  const relative = path.relative(realRoot, candidate)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function isSensitiveName(name: string): boolean {
  const folded = fold(name)
  return !EXAMPLE_FILE.test(folded) && SENSITIVE_NAMES.some((re) => re.test(folded))
}

/** Checks the resolved target (after symlinks and normalisation), segment by segment. */
function checkSensitive(realRoot: string, resolved: string): string | undefined {
  const segments = path.relative(realRoot, resolved).split(path.sep).filter(Boolean)
  if (segments.some((s) => SENSITIVE_DIRS.includes(fold(s)))) {
    return `Access to sensitive directory denied: ${path.basename(resolved)}`
  }
  const folded = segments.map(fold)
  if (folded.some((s, i) => s === '.config' && folded[i + 1] === 'gcloud')) return 'Access to sensitive directory denied: gcloud'
  const name = segments.at(-1)
  return name !== undefined && isSensitiveName(name) ? `Access to sensitive file denied: ${name}` : undefined
}

/** Returns a deny reason, or undefined when `raw` (relative to `base`) stays inside the root. */
function checkPath(realRoot: string, base: string, raw: unknown, sensitive = true): string | undefined {
  if (typeof raw !== 'string' || raw === '') return 'Path must be a non-empty string'
  if (CONTROL_CHARS.test(raw)) return 'Path contains control characters'
  if (raw.startsWith('~')) return 'Home-relative paths are not allowed'

  const resolved = realpathLoose(path.resolve(base, raw))
  if (!isInside(realRoot, resolved)) return `Path is outside the allowed directory: ${raw}`
  return sensitive ? checkSensitive(realRoot, resolved) : undefined
}

/** Longest leading part of a glob that contains no wildcard characters. */
function staticPrefix(pattern: string): string {
  const segments = pattern.split(/[\\/]/)
  const firstGlob = segments.findIndex((s) => GLOB_CHARS.test(s))
  const fixed = firstGlob === -1 ? segments : segments.slice(0, firstGlob)
  const joined = fixed.join('/')
  return pattern.startsWith('/') && joined === '' ? '/' : joined
}

/** A Grep `glob` filter must not name secret files (ripgrep matches them even when ignored). */
function checkGrepGlob(glob: unknown): string | undefined {
  if (glob === undefined) return undefined
  if (typeof glob !== 'string') return 'Grep glob must be a string'

  const names = glob.split(/[\\/,{}]/).map((part) => part.replace(/^!/, ''))
  const hit = names.find((part) => part !== '' && (isSensitiveName(part.replace(/\*/g, 'x')) || isSensitiveName(part)))
  return hit ? `Grep glob targets sensitive files: ${hit}` : undefined
}

function checkRead(realRoot: string, input: Input): string | undefined {
  return checkPath(realRoot, realRoot, input.file_path)
}

function checkGrep(realRoot: string, input: Input): string | undefined {
  const pathReason = input.path === undefined ? undefined : checkPath(realRoot, realRoot, input.path)
  return pathReason ?? checkGrepGlob(input.glob)
}

function checkGlob(realRoot: string, input: Input): string | undefined {
  const { pattern } = input
  if (typeof pattern !== 'string' || pattern === '') return 'Glob pattern must be a non-empty string'
  if (CONTROL_CHARS.test(pattern) || pattern.includes('..')) return 'Glob pattern contains ".." or control characters'
  if (/\{[^}]*[/~][^}]*\}/.test(pattern)) return 'Glob brace alternatives may not contain paths'

  const baseReason = input.path === undefined ? undefined : checkPath(realRoot, realRoot, input.path, false)
  if (baseReason) return baseReason

  const base = typeof input.path === 'string' ? path.resolve(realRoot, input.path) : realRoot
  return checkPath(realRoot, base, staticPrefix(pattern) || '.', false)
}

/** Folders no agent may write into, wherever they are: they run by themselves, hold the server's code, tests or other people's clones. */
const WRITE_DENIED_DIRS: readonly string[] = [
  '.git', '.github', 'node_modules', 'hooks', 'scripts', '.claude', '.claude-plugin', 'agents', 'connectors', 'mcp-configs', 'commands', 'rules', 'contexts',
  'sdk', 'tests', 'git_repo', 'skills', 'plugins', 'teams', 'logs',
]
/** Files that decide what `npm run`, the compiler or a tool does. */
const WRITE_DENIED_FILES: readonly string[] = ['package.json', 'package-lock.json', 'tsconfig.json', '.npmrc', 'project-settings.json', 'model-catalog.json', 'connector-settings.json', 'start.sh', 'makefile', 'agents.md']
/** Files that run by themselves wherever they are. */
const WRITE_DENIED_SUFFIXES: readonly string[] = ['.sh', '.bash', '.zsh', '.command', '.ps1', '.bat', '.cmd', '.pth']
const CONFIG_JS = /\.config\.[a-z]+$/
const CLAUDE_FILE = /^claude[^/]*\.md$/

/** Why a path (as folded segments below the root) may never be written, whatever the list of folders says. */
function writeDeniedReason(segments: readonly string[]): string | undefined {
  if (segments.length === 0) return 'Path must name a file'
  if (segments.some((segment) => segment.startsWith('.'))) return 'Writing is not allowed to hidden files and folders'
  if (segments.some((segment) => WRITE_DENIED_DIRS.includes(segment))) return `Writing is not allowed in: ${segments.join('/')}`
  const name = segments.at(-1) ?? ''
  const risky = WRITE_DENIED_FILES.includes(name) || WRITE_DENIED_SUFFIXES.some((suffix) => name.endsWith(suffix)) || CONFIG_JS.test(name) || CLAUDE_FILE.test(name)
  return risky ? `Writing is not allowed to: ${name}` : undefined
}

const segmentsOf = (relative: string): string[] => relative.split(/[\\/]/).filter(Boolean).map(fold)

/** Why `dir` cannot be a writable folder (for AGENT_WRITE_DIRS), or undefined when it can. */
export function writeDirProblem(dir: string): string | undefined {
  const segments = segmentsOf(dir)
  if (dir.trim() === '' || path.isAbsolute(dir) || segments.length === 0 || segments.some((segment) => segment === '..' || segment === '.')) return 'must be a folder below the repository'
  return writeDeniedReason([...segments, 'x'])
}

/** Resolves symlinks of the part that exists; the rest is kept as written. */
export function resolveReal(target: string): string {
  return realpathLoose(target)
}

/**
 * Returns a deny reason, or undefined when `raw` (relative to `root`) may be written: inside the root, below one of the
 * listed folders, not a secret, not a hidden, executable or configuration file. Symlinks are resolved first. With no
 * folders listed nothing is writable.
 */
export function checkWriteTarget(root: string, raw: unknown, writeDirs: readonly string[] = []): string | undefined {
  try {
    const realRoot = fs.realpathSync(root)
    const reason = checkPath(realRoot, realRoot, raw)
    if (reason) return reason
    const segments = segmentsOf(path.relative(realRoot, realpathLoose(path.resolve(realRoot, raw as string))))
    const denied = writeDeniedReason(segments)
    if (denied) return denied
    const listed = writeDirs.some((dir) => {
      const prefix = segmentsOf(dir)
      return prefix.length > 0 && segments.length > prefix.length && prefix.every((segment, i) => segments[i] === segment)
    })
    return listed ? undefined : `Writing is not allowed outside the folders the server lists: ${raw as string}`
  } catch {
    return 'Path check failed'
  }
}

/**
 * Decides whether a tool call may run. Returns a deny reason, or undefined
 * when allowed. Unknown tools and malformed input are denied.
 */
export function checkToolAccess(root: string, toolName: string, toolInput: unknown, writeDirs: readonly string[] = []): string | undefined {
  if (PATHLESS_TOOLS.includes(toolName)) return undefined

  try {
    const realRoot = fs.realpathSync(root)
    const input: Input = typeof toolInput === 'object' && toolInput !== null ? (toolInput as Input) : {}

    switch (toolName) {
      case 'Read': return checkRead(realRoot, input)
      case 'Grep': return checkGrep(realRoot, input)
      case 'Glob': return checkGlob(realRoot, input)
      case 'mcp__files__file_claim':
      case 'mcp__files__file_edit':
      case 'mcp__files__file_write':
      case 'mcp__files__file_release': return checkWriteTarget(root, input.path, writeDirs)
      default: return `Tool not allowed: ${toolName}`
    }
  } catch {
    return 'Path check failed'
  }
}

/**
 * PreToolUse hook that confines tools to `root`. A deny here is resolved
 * before permission rules, so `allowedTools` cannot override it. Denials are
 * logged (tool name and reason only, never tool input).
 */
export function createPathGuard(root: string, log: LogFn = defaultLog, writeDirs: readonly string[] = []): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {}

    const reason = checkToolAccess(root, input.tool_name, input.tool_input, writeDirs)
    if (!reason) return {}

    log('warn', 'tool call denied', { tool: input.tool_name, reason })
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }
  }
}
