import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { checkToolAccess, createPathGuard } from '../src/hooks/path-guard.ts'

let sandbox: string
let root: string
let outside: string

before(() => {
  sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-')))
  root = path.join(sandbox, 'repo')
  outside = path.join(sandbox, 'outside')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(outside)
  fs.mkdirSync(path.join(sandbox, 'repo-evil'))
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'x')
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'top secret')
  fs.writeFileSync(path.join(sandbox, 'repo-evil', 'f.txt'), 'x')
  fs.symlinkSync(outside, path.join(root, 'link-out'))
  fs.writeFileSync(path.join(root, '.env'), 'API_KEY=abc')
  fs.symlinkSync(path.join(root, '.env'), path.join(root, 'notes.txt'))
  fs.mkdirSync(path.join(root, '.git'))
  fs.mkdirSync(path.join(root, '.github'))
})

after(() => fs.rmSync(sandbox, { recursive: true, force: true }))

const allowed = (tool: string, input: unknown) =>
  assert.equal(checkToolAccess(root, tool, input), undefined)
const denied = (tool: string, input: unknown, why?: RegExp) => {
  const reason = checkToolAccess(root, tool, input)
  assert.ok(reason, `expected deny for ${tool} ${JSON.stringify(input)}`)
  if (why) assert.match(reason, why)
}

test('Read: files inside the root are allowed, including new files', () => {
  allowed('Read', { file_path: path.join(root, 'src', 'a.ts') })
  allowed('Read', { file_path: 'src/a.ts' })
  allowed('Read', { file_path: path.join(root, 'src', 'not-yet.ts') })
})

test('Read: paths outside the root are denied', () => {
  denied('Read', { file_path: path.join(outside, 'secret.txt') }, /outside/i)
  denied('Read', { file_path: '/etc/passwd' })
  denied('Read', { file_path: '../outside/secret.txt' })
  denied('Read', { file_path: 'src/../../outside/secret.txt' })
})

test('Read: a sibling directory sharing the root prefix is denied', () => {
  denied('Read', { file_path: path.join(sandbox, 'repo-evil', 'f.txt') })
})

test('Read: symlinks that escape the root are denied', () => {
  denied('Read', { file_path: path.join(root, 'link-out', 'secret.txt') })
})

test('Read: home-relative paths are denied', () => {
  denied('Read', { file_path: '~/.ssh/id_rsa' })
})

test('Read: secret-looking files inside the root are denied', () => {
  for (const name of ['.env', '.env.local', 'server.pem', 'api.key', 'secrets.json']) {
    denied('Read', { file_path: path.join(root, name) }, /sensitive/i)
  }
  allowed('Read', { file_path: path.join(root, '.env.example') })
})

test('Read: missing or non-string file_path fails closed', () => {
  denied('Read', {})
  denied('Read', { file_path: 42 })
  denied('Read', null)
})

test('Grep: defaults to the root, rejects outside paths', () => {
  allowed('Grep', { pattern: 'x' })
  allowed('Grep', { pattern: 'x', path: path.join(root, 'src') })
  denied('Grep', { pattern: 'x', path: outside })
  denied('Grep', { pattern: 'x', path: '/' })
})

test('Glob: relative patterns inside the root are allowed', () => {
  allowed('Glob', { pattern: 'src/**/*.ts' })
  allowed('Glob', { pattern: '**/*.md', path: path.join(root, 'src') })
})

test('Glob: absolute, traversing, or outside-base patterns are denied', () => {
  denied('Glob', { pattern: '/etc/*' })
  denied('Glob', { pattern: '/*' })
  denied('Glob', { pattern: '../**/*' })
  denied('Glob', { pattern: 'src/**/../../*' })
  denied('Glob', { pattern: '**/*.txt', path: outside })
  denied('Glob', {})
})

test('only the subagent tool is exempt from path checks; every other tool is denied', () => {
  allowed('Agent', { prompt: 'hi' })
  allowed('Task', { prompt: 'hi' })
  for (const tool of ['Bash', 'Write', 'Edit', 'WebFetch', 'NotebookEdit', 'Mystery']) {
    denied(tool, { command: 'cat .env' }, /not allowed/i)
  }
})

test('Grep: sensitive files are denied by path and by glob filter', () => {
  denied('Grep', { pattern: '.', path: '.env' }, /sensitive/i)
  denied('Grep', { pattern: '.', path: path.join(root, '.env') })
  denied('Grep', { pattern: 'KEY', glob: '.env*' })
  denied('Grep', { pattern: 'KEY', glob: '*.pem' })
  allowed('Grep', { pattern: 'x', glob: '*.ts' })
})

test('Read: the check uses the resolved target, not the requested name', () => {
  denied('Read', { file_path: 'notes.txt' }, /sensitive/i) // symlink -> .env
  denied('Read', { file_path: '.env/.' })
  denied('Read', { file_path: './.env/./' })
})

test('Read: unicode look-alikes of sensitive names are denied (NFKC + case folding)', () => {
  denied('Read', { file_path: path.join(root, 'server.\u212Aey') }) // Kelvin sign
  denied('Read', { file_path: path.join(root, '\u017Fecrets.json') }) // long s
  denied('Read', { file_path: path.join(root, '.ENV') })
})

test('Read: NUL and control characters are rejected', () => {
  denied('Read', { file_path: path.join(root, '.env\0') })
  denied('Read', { file_path: 'src/a.ts\n' })
})

test('Read: common credential files and secret directories are denied', () => {
  for (const name of [
    '.env-local', '.env~', 'prod.env', '.envrc', 'id_rsa', 'id_ed25519', '.npmrc', '.netrc',
    '.git-credentials', '.pypirc', 'credentials.json', 'prod.tfvars', 'store.p12', 'cert.pfx', 'keys.jks',
  ]) {
    denied('Read', { file_path: path.join(root, name) }, /sensitive/i)
  }
  denied('Read', { file_path: '.git/config' }, /sensitive/i)
  denied('Read', { file_path: '.ssh/anything' }, /sensitive/i)
  allowed('Read', { file_path: '.github/workflows/ci.yml' })
})

test('Read: more credential files and directories are denied; examples stay readable', () => {
  for (const name of ['prod.env.bak', 'config.env.local', '.pgpass', '.htpasswd', 'gcp-service-account.json', 'x.keystore', 'service_account.json']) {
    denied('Read', { file_path: path.join(root, name) }, /sensitive/i)
  }
  for (const dir of ['.kube/config', '.docker/config.json', '.config/gcloud/credentials.db']) {
    denied('Read', { file_path: dir }, /sensitive/i)
  }
  allowed('Read', { file_path: path.join(root, '.env.example') })
  allowed('Read', { file_path: path.join(root, 'prod.env.sample') })
  allowed('Read', { file_path: path.join(root, 'environment.md') })
  allowed('Read', { file_path: path.join(root, 'app.env.ts') })
  denied('Read', { file_path: path.join(root, 'app.env.json') }, /sensitive/i)
})

test('Glob: brace alternatives and ".." substrings cannot smuggle paths', () => {
  denied('Glob', { pattern: '{/etc,src}/*' })
  denied('Glob', { pattern: '{~,x}/.ssh/*' })
  denied('Glob', { pattern: '{..,x}/*' })
  denied('Glob', { pattern: 'src/**/*..ts' })
  allowed('Glob', { pattern: 'src/**/*.{ts,tsx}' })
})

test('createPathGuard returns a deny decision for escaping reads', async () => {
  const hook = createPathGuard(root)
  const out = await hook(
    { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/etc/passwd' } } as never,
    'id',
    { signal: new AbortController().signal },
  )

  const specific = (out as any).hookSpecificOutput
  assert.equal(specific.hookEventName, 'PreToolUse')
  assert.equal(specific.permissionDecision, 'deny')
  assert.match(specific.permissionDecisionReason, /outside/i)
})

test('createPathGuard stays silent for allowed calls and other events', async () => {
  const hook = createPathGuard(root)
  const signal = new AbortController().signal

  const ok = await hook(
    { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'src/a.ts' } } as never,
    'id',
    { signal },
  )
  const other = await hook({ hook_event_name: 'Stop' } as never, 'id', { signal })

  assert.deepEqual(ok, {})
  assert.deepEqual(other, {})
})

test('createPathGuard logs every denial without logging tool input', async () => {
  const logged: Array<{ level: string; message: string; context: unknown }> = []
  const hook = createPathGuard(root, (level, message, context) => logged.push({ level, message, context }))

  await hook(
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat .env' } } as never,
    'id',
    { signal: new AbortController().signal },
  )

  assert.equal(logged.length, 1)
  assert.equal(logged[0].level, 'warn')
  assert.match(JSON.stringify(logged[0].context), /Bash/)
  assert.doesNotMatch(JSON.stringify(logged[0].context), /cat \.env/)
})
