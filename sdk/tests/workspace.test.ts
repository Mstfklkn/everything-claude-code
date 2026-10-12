import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createLocks } from '../src/services/file-locks.ts'
import { createWorkspace, MAX_FILE_CHARS, type FileChange } from '../src/services/workspace.ts'

let sandbox: string
let root: string

before(() => {
  sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')))
  root = path.join(sandbox, 'repo')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'hooks'))
  fs.mkdirSync(path.join(sandbox, 'outside'))
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'one two two')
  fs.writeFileSync(path.join(root, 'package.json'), '{}')
  fs.writeFileSync(path.join(root, '.env'), 'K=1')
  fs.writeFileSync(path.join(sandbox, 'outside', 'x.txt'), 'x')
  fs.symlinkSync(path.join(sandbox, 'outside'), path.join(root, 'link-out'))
  fs.symlinkSync(path.join(root, 'src', 'a.ts'), path.join(root, 'src', 'alias.ts'))
})
after(() => fs.rmSync(sandbox, { recursive: true, force: true }))

function make(now = () => 0) {
  const changes: FileChange[] = []
  const workspace = createWorkspace({ root, locks: createLocks({ now, ttlMs: 1000 }), now, onChange: (c) => changes.push(c) })
  return { workspace, changes }
}
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')

test('edit replaces one exact piece of text and reports the change', () => {
  const { workspace, changes } = make()
  workspace.access('alpha').edit('src/a.ts', 'one', 'ONE')
  assert.equal(read('src/a.ts'), 'ONE two two')
  assert.deepEqual(changes, [{ path: 'src/a.ts', agent: 'alpha', kind: 'edit', at: 0 }])
  assert.deepEqual(workspace.changes(), changes)
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'one two two')
})

test('edit needs exactly one match unless told to replace all', () => {
  const { workspace } = make()
  const alpha = workspace.access('alpha')
  assert.throws(() => alpha.edit('src/a.ts', 'two', 'X'), /2 times/)
  assert.throws(() => alpha.edit('src/a.ts', 'missing', 'X'), /not found/)
  assert.throws(() => alpha.edit('src/a.ts', '', 'X'), /empty/)
  alpha.edit('src/a.ts', 'two', 'X', true)
  assert.equal(read('src/a.ts'), 'one X X')
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'one two two')
})

test('write creates a new file, even in a new folder, and replaces an existing one', () => {
  const { workspace } = make()
  const alpha = workspace.access('alpha')
  alpha.write('src/new/b.ts', 'hello')
  assert.equal(read('src/new/b.ts'), 'hello')
  alpha.write('src/new/b.ts', 'again')
  assert.equal(read('src/new/b.ts'), 'again')
})

test('a file claimed by another agent cannot be changed, and release frees it', () => {
  const { workspace } = make()
  const alpha = workspace.access('alpha')
  const beta = workspace.access('beta')
  alpha.write('src/c.ts', 'a')
  assert.throws(() => beta.write('src/c.ts', 'b'), /alpha/)
  assert.throws(() => beta.edit('src/c.ts', 'a', 'b'), /alpha/)
  assert.equal(read('src/c.ts'), 'a')
  alpha.release('src/c.ts')
  beta.edit('src/c.ts', 'a', 'b')
  assert.equal(read('src/c.ts'), 'b')
})

test('the same file under another spelling or case is the same claim', () => {
  const { workspace } = make()
  workspace.access('alpha').claim('src/d.ts')
  assert.throws(() => workspace.access('beta').write('./src/../src/d.ts', 'x'), /alpha/)
  assert.throws(() => workspace.access('beta').write('SRC/D.ts', 'x'), /alpha/)
})

test('a claim runs out, so a stuck agent cannot hold a file for ever', () => {
  let now = 0
  const { workspace } = make(() => now)
  workspace.access('alpha').write('src/e.ts', 'a')
  now = 2000
  workspace.access('beta').write('src/e.ts', 'b')
  assert.equal(read('src/e.ts'), 'b')
})

test('paths outside the repo, secrets, run-on-their-own files and links are refused', () => {
  const { workspace } = make()
  const alpha = workspace.access('alpha')
  for (const bad of ['../outside/x.txt', '/etc/passwd', '~/x', 'link-out/x.txt', '.env', '.git/config', 'hooks/h.sh', 'package.json', 'node_modules/x.js', 'agents/planner.md', 'connectors/x.json', 'sdk/src/lib/run-agent.ts', 'sdk/src/hooks/path-guard.ts', 'tools/run.sh', 'project-settings.json', 'src/alias.ts', 'src', '', 'a\u0000b']) {
    assert.throws(() => alpha.write(bad, 'x'), Error, JSON.stringify(bad))
  }
  assert.equal(read('.env'), 'K=1')
  assert.equal(read('package.json'), '{}')
  assert.equal(fs.readFileSync(path.join(sandbox, 'outside', 'x.txt'), 'utf8'), 'x')
})

test('a file may not grow past the limit', () => {
  const { workspace } = make()
  assert.throws(() => workspace.access('alpha').write('src/big.ts', 'x'.repeat(MAX_FILE_CHARS + 1)), /at most/)
  assert.ok(!fs.existsSync(path.join(root, 'src', 'big.ts')))
})

test('a failed change is not recorded', () => {
  const { workspace, changes } = make()
  assert.throws(() => workspace.access('alpha').edit('src/a.ts', 'nope', 'x'))
  assert.deepEqual(changes, [])
})
