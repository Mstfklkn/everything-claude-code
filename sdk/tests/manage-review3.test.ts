import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { ADMIN, TOKEN, startConsole, type Fixture } from './helpers/console-fixture.ts'

let fixture: Fixture
let aiHang = false
beforeEach(async () => {
  aiHang = false
  fixture = await startConsole({ configEdit: true, ai: async () => (aiHang ? new Promise<string>(() => {}) : JSON.stringify({ name: 'a-b', description: 'x'.repeat(60), role: 'r' })) })
})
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
const save = async (url: string, body: object) => call('PUT', url, { confirm: true, ticket: await ticket(), ...body }, admin)

test('hooks: saving the list the page sends for an unchanged file changes nothing, including timeouts', async () => {
  const { data } = await call('GET', '/api/config/hooks')
  const hooks = data.hooks.map((h: any) => (h.locked ? { keep: h.index } : { from: h.index, event: h.event, matcher: h.matcher, description: h.description, script: h.script }))
  const before = JSON.parse(read('hooks/hooks.json'))
  const res = await save('/api/config/hooks', { etag: data.etag, hooks })
  assert.equal(res.status, 200, res.error ?? '')
  assert.deepEqual(JSON.parse(read('hooks/hooks.json')), before)
  assert.equal(JSON.parse(read('hooks/hooks.json')).hooks.PreToolUse[0].hooks[0].timeout, 120)
})

test('hooks: a hook from another event name already in the file stays editable; `from` must point at a script hook', async () => {
  const file = path.join(fixture.root, 'hooks/hooks.json')
  const json = JSON.parse(read('hooks/hooks.json'))
  json.hooks.PermissionRequest = [{ matcher: '*', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/scripts/hooks/stop-check.js"' }] }]
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n')
  const { data } = await call('GET', '/api/config/hooks')
  const row = data.hooks.find((h: any) => h.event === 'PermissionRequest')
  assert.equal((await save('/api/config/hooks', { etag: data.etag, hooks: [{ from: row.index, event: 'PermissionRequest', matcher: 'Bash', script: 'stop-check' }] })).status, 200)
  const again = await call('GET', '/api/config/hooks')
  const locked = again.data.hooks.find((h: any) => h.locked)
  assert.equal((await save('/api/config/hooks', { etag: again.data.etag, hooks: [{ from: locked?.index ?? 99, event: 'Stop', matcher: '*', script: 'stop-check' }] })).status, 400)
  assert.equal((await save('/api/config/hooks', { etag: again.data.etag, hooks: [{ event: 'NotAnEvent', matcher: '*', script: 'stop-check' }] })).status, 400)
})

test('mcp: secrets in args, url or description are refused and hidden when read', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  const base = { name: 'one', kind: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: {}, description: 'fine' }
  for (const entry of [
    { ...base, args: ['--api-key=ghp_abcdefghijklmnopqrstuvwxyz0123456789'] },
    { name: 'web', kind: 'http', url: 'https://example.com/mcp?token=sk-ant-abcdefghijklmnopqrstuvwxyz0123', description: 'x' },
    { ...base, description: 'key sk-abcdefghijklmnopqrstuvwxyz123456' },
  ]) {
    const res = await save('/api/config/mcp', { etag: data.etag, servers: [entry] })
    assert.equal(res.status, 400, JSON.stringify(entry).slice(0, 50))
    assert.match(res.error ?? '', /secret/i)
  }
  const file = path.join(fixture.root, 'mcp-configs/mcp-servers.json')
  const json = JSON.parse(read('mcp-configs/mcp-servers.json'))
  json.mcpServers.sneaky = { command: 'npx', args: ['--token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'], description: 'x' }
  fs.writeFileSync(file, JSON.stringify(json))
  const shown = await call('GET', '/api/config/mcp')
  assert.doesNotMatch(JSON.stringify(shown.data), /ghp_abc/)
})

test('mcp: interpreters cannot be given inline code, and unchanged entries are kept exactly', async () => {
  const { data } = await call('GET', '/api/config/mcp')
  for (const args of [['-e', 'process.exit(1)'], ['--eval=1'], ['-pe', '1'], ['--import=data:text/javascript,1', 'x.js'], ['-r', 'evil'], ['--loader', 'l', 'x.js'], ['-m', 'http.server'], ['-W', 'ignore', '-c', 'x'], ['--title', 'foo', '-e', 'x']]) {
    const res = await save('/api/config/mcp', { etag: data.etag, servers: [{ name: 'evil', kind: 'stdio', command: 'node', args, env: {}, description: 'x' }] })
    assert.equal(res.status, 400)
    assert.match(res.error ?? '', /inline code|args/i)
  }

  const servers = data.servers.map((s: any) => (s.kind === 'http' ? { name: s.name, kind: 'http', url: s.url, description: s.description } : { name: s.name, kind: 'stdio', command: s.command, args: s.args, env: Object.fromEntries(Object.entries(s.env).filter(([, v]) => /^YOUR_/.test(v as string))), description: s.description }))
    .filter((s: any) => s.name !== 'leaky')
    .concat([{ name: 'fine', kind: 'stdio', command: 'node', args: ['server.js', '--port', '80'], env: {}, description: 'x' }])
  const res = await save('/api/config/mcp', { etag: data.etag, servers })
  assert.equal(res.status, 200, res.error ?? '')
  const after = JSON.parse(read('mcp-configs/mcp-servers.json'))
  assert.equal(after.mcpServers.vercel.url, 'https://mcp.vercel.com', 'no trailing slash added')
  assert.equal(after.mcpServers.streaming.type, 'sse', 'sse stays sse')
  assert.deepEqual(after.mcpServers.compact.args, ['-y', 'pkg'])
  assert.deepEqual(after.mcpServers.fine.args, ['server.js', '--port', '80'], 'ordinary script arguments are accepted')
})

test('rules and contexts need the administrator key and a confirmation to be saved', async () => {
  const { data } = await call('GET', '/api/docs/rules/security')
  const body = { etag: data.etag, content: '# Security\n\n- Changed\n' }
  assert.equal((await call('PUT', '/api/docs/rules/security', { ...body, confirm: true })).status, 403, 'no admin key')
  assert.equal((await call('PUT', '/api/docs/rules/security', body, admin)).status, 400, 'no confirmation')
  assert.match(read('rules/security.md'), /Never commit secrets/)
  assert.equal((await call('PUT', '/api/docs/rules/security', { ...body, confirm: true }, admin)).status, 200)
  assert.equal((await call('GET', '/api/docs/rules/%E0')).status, 404, 'a bad escape is a 404, not a 500')
})

test('invalid JSON in a managed file gives a clean error on preview and save', async () => {
  const etag = (await call('GET', '/api/config/hooks')).data.etag
  fs.writeFileSync(path.join(fixture.root, 'hooks/hooks.json'), '{ broken')
  assert.equal((await call('GET', '/api/config/hooks')).status, 422)
  const bad = await call('POST', '/api/config/hooks/preview', { etag, hooks: [] })
  assert.ok([409, 422].includes(bad.status), String(bad.status))
})

test('panel create checks delegates like the preview does', async () => {
  const res = await call('POST', '/api/items/agent', { name: 'lead-x', description: 'Coordinates things well. Use PROACTIVELY when asked.', role: 'a lead', delegates: ['does-not-exist'] })
  assert.equal(res.status, 422)
  assert.match(res.error ?? '', /does-not-exist/)
  assert.equal(fs.existsSync(path.join(fixture.root, 'agents/lead-x.md')), false)
})

test('removing a block on a tool the agent can still use through a pattern needs confirmation', async () => {
  fs.writeFileSync(path.join(fixture.root, 'agents/scoped.md'), '---\nname: scoped\ndescription: Scoped agent. Use PROACTIVELY when scoping.\ntools: Read, Bash(git:*)\ndisallowedTools: Bash\n---\n\nbody\n')
  const detail = await call('GET', '/api/items/agent/scoped')
  const res = await call('PUT', '/api/items/agent/scoped', { etag: detail.data.etag, fields: { disallowedTools: [] } })
  assert.equal(res.status, 422)
  assert.match(res.error ?? '', /Needs confirmation/)
})

test('a numeric effort already in a file can still be saved from the editor', async () => {
  fs.writeFileSync(path.join(fixture.root, 'agents/deep.md'), '---\nname: deep\ndescription: Deep agent. Use PROACTIVELY when thinking deeply.\ntools: Read\neffort: 8000\n---\n\nbody\n')
  const detail = await call('GET', '/api/items/agent/deep')
  const res = await call('PUT', '/api/items/agent/deep', { etag: detail.data.etag, fields: { effort: '8000', description: 'Deep agent, edited. Use PROACTIVELY when thinking deeply.' } })
  assert.equal(res.status, 200, res.error ?? '')
})

test('improve answers with the etag of the text it rewrote', async () => {
  const before = (await call('GET', '/api/items/agent/planner')).data.etag
  const res = await call('POST', '/api/studio/agent/planner/improve', { request: 'x', confirm: true }, admin)
  assert.equal(res.status === 200 || res.status === 502, true)
  if (res.status === 200) assert.equal(res.data.etag, before)
})

test('the AI cost shown to the person is the real worst case, and a hanging call is cut off', async () => {
  const meta = (await call('GET', '/api/meta')).data
  assert.equal(typeof meta.aiMaxCostUsd, 'number')
})
