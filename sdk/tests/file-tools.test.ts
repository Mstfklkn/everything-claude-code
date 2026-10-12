import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { checkToolAccess } from '../src/hooks/path-guard.ts'
import { FILE_TOOL_NAMES } from '../src/lib/file-tool-names.ts'
import { fileServer } from '../src/lib/file-tools.ts'
import { buildOptions } from '../src/lib/run-agent.ts'
import { createLocks } from '../src/services/file-locks.ts'
import { createWorkspace } from '../src/services/workspace.ts'

let sandbox: string
let root: string
before(() => {
  sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ft-')))
  root = path.join(sandbox, 'repo')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'hello world')
})
after(() => fs.rmSync(sandbox, { recursive: true, force: true }))

type Handler = (args: unknown, extra: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>
const handlers = (access: ReturnType<ReturnType<typeof createWorkspace>['access']>) =>
  (fileServer(access).instance as unknown as { _registeredTools: Record<string, { handler: Handler }> })._registeredTools

test('the file tools edit, write, claim and release under the run\'s own name', async () => {
  const workspace = createWorkspace({ root, writeDirs: ['src'], locks: createLocks() })
  const tools = handlers(workspace.access('alpha'))
  assert.deepEqual(Object.keys(tools).sort(), ['file_claim', 'file_edit', 'file_release', 'file_write'])
  assert.equal((await tools.file_edit.handler({ path: 'src/a.ts', old_text: 'world', new_text: 'there' }, {})).isError, undefined)
  assert.equal(fs.readFileSync(path.join(root, 'src', 'a.ts'), 'utf8'), 'hello there')
  assert.equal((await tools.file_write.handler({ path: 'src/b.ts', content: 'x' }, {})).isError, undefined)
  assert.equal((await tools.file_claim.handler({ path: 'src/c.ts' }, {})).isError, undefined)
  assert.equal((await tools.file_release.handler({ path: 'src/c.ts' }, {})).isError, undefined)
  assert.deepEqual(workspace.changes().map((c) => [c.agent, c.path]), [['alpha', 'src/a.ts'], ['alpha', 'src/b.ts']])
})

test('a refusal comes back as a tool error the agent can read, not as a crash', async () => {
  const workspace = createWorkspace({ root, writeDirs: ['src'], locks: createLocks() })
  workspace.access('beta').claim('src/a.ts')
  const tools = handlers(workspace.access('alpha'))
  const locked = await tools.file_write.handler({ path: 'src/a.ts', content: 'x' }, {})
  assert.equal(locked.isError, true)
  assert.match(locked.content[0].text, /beta/)
  const outside = await tools.file_write.handler({ path: '../x', content: 'x' }, {})
  assert.equal(outside.isError, true)
})

test('the path guard checks the path of every file tool before it runs', () => {
  for (const name of FILE_TOOL_NAMES) {
    assert.equal(checkToolAccess(root, name, { path: 'src/ok.ts' }, ['src']), undefined, name)
    assert.ok(checkToolAccess(root, name, { path: '../x' }, ['src']), name)
    assert.ok(checkToolAccess(root, name, { path: 'src/ok.ts' }), `${name}: no folder is listed, so none is writable`)
    assert.ok(checkToolAccess(root, name, { path: 'docs/ok.md' }, ['src']), `${name}: docs is not listed`)
    assert.ok(checkToolAccess(root, name, { path: '.env' }, ['src']), name)
    assert.ok(checkToolAccess(root, name, { path: 'hooks/x.sh' }, ['src']), name)
    assert.ok(checkToolAccess(root, name, {}, ['src']), name)
  }
})

test('file tools exist only for a run that was given file access, and Write/Edit stay denied', () => {
  const plain = buildOptions({})
  assert.ok(!plain.allowedTools?.some((name) => FILE_TOOL_NAMES.includes(name)))
  const workspace = createWorkspace({ root, writeDirs: ['src'], locks: createLocks() })
  const options = buildOptions({}, undefined, { files: workspace.access('alpha') })
  assert.ok(Object.keys(options.mcpServers ?? {}).includes('files'))
  for (const name of FILE_TOOL_NAMES) assert.ok(options.allowedTools?.includes(name), name)
  for (const name of ['Write', 'Edit', 'Bash', 'NotebookEdit']) assert.ok(options.disallowedTools?.includes(name), name)
  assert.ok(!options.allowedTools?.some((name) => ['Write', 'Edit', 'Bash'].includes(name)))
})
