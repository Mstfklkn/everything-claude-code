import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { ADMIN, TOKEN, startConsole, type Fixture } from './helpers/console-fixture.ts'

let fixture: Fixture
let aiCalls: { prompt: string; model?: string }[]
let aiReply: () => Promise<string>

const DESC = 'Reviews SQL migrations for locking problems. Use PROACTIVELY when a migration file changes.'
const spec = { name: 'sql-reviewer', description: DESC, role: 'a migration reviewer', process: ['Read the migration'] }

beforeEach(async () => {
  aiCalls = []
  aiReply = async () => JSON.stringify({ ...spec, tools: ['Bash'] })
  fixture = await startConsole({ ai: async (prompt, options) => (aiCalls.push({ prompt, model: options?.model }), aiReply()) })
})
afterEach(() => fixture.close())

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}, token: string | null = TOKEN) {
  const res = await fetch(fixture.base + url, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = (await res.json()) as { data?: any; error?: string }
  return { status: res.status, data: json.data, error: json.error }
}
const admin = { 'x-admin-key': ADMIN }
const agentFile = (name: string) => path.join(fixture.root, 'agents', `${name}.md`)

test('preview renders, lints and reports problems without writing anything', async () => {
  const ok = await call('POST', '/api/studio/agent/preview', { spec })
  assert.equal(ok.status, 200)
  assert.equal(ok.data.ok, true)
  assert.equal(ok.data.name, 'sql-reviewer')
  assert.match(ok.data.content, /name: sql-reviewer/)
  assert.equal(fs.existsSync(agentFile('sql-reviewer')), false)

  const bad = await call('POST', '/api/studio/agent/preview', { spec: { ...spec, name: 'Bad Name' } })
  assert.equal(bad.status, 200)
  assert.equal(bad.data.ok, false)
  assert.ok(bad.data.errors.length > 0)

  const taken = await call('POST', '/api/studio/agent/preview', { spec: { ...spec, name: 'planner' } })
  assert.match(taken.data.errors.join(' '), /already exists/)
})

test('the panel never previews or creates more power than read-only', async () => {
  const preview = await call('POST', '/api/studio/agent/preview', { spec: { ...spec, tools: ['Bash', 'Write'] } })
  assert.match(preview.data.content, /\ntools: Read, Grep, Glob\n/)
  const skill = await call('POST', '/api/studio/skill/preview', { spec: { name: 'a-skill', description: 'Use this skill when asked.', purpose: 'p', allowedTools: ['Bash'], steps: ['s'] } })
  assert.doesNotMatch(skill.data.content, /allowed-tools/)
})

test('preview needs the panel key and a known kind', async () => {
  assert.equal((await call('POST', '/api/studio/agent/preview', { spec }, {}, null)).status, 401)
  assert.equal((await call('POST', '/api/studio/robot/preview', { spec })).status, 404)
  assert.equal((await call('POST', '/api/studio/agent/preview', 'x' as never)).status, 400)
})

test('clone copies an item under a new name and keeps the original', async () => {
  const before = fs.readFileSync(agentFile('planner'), 'utf8')
  const res = await call('POST', '/api/studio/agent/clone', { from: 'planner', name: 'planner-two', description: 'A second planner for other work. Use PROACTIVELY when asked.' })
  assert.equal(res.status, 201, res.error ?? '')
  assert.equal(res.data.name, 'planner-two')
  const copy = fs.readFileSync(agentFile('planner-two'), 'utf8')
  assert.match(copy, /^---\nname: planner-two\n/)
  assert.match(copy, /You are a planner\./)
  assert.equal(fs.readFileSync(agentFile('planner'), 'utf8'), before)

  assert.equal((await call('POST', '/api/studio/agent/clone', { from: 'planner', name: 'planner-two' })).status, 409)
  assert.equal((await call('POST', '/api/studio/agent/clone', { from: 'ghost', name: 'x-copy' })).status, 404)
  assert.equal((await call('POST', '/api/studio/agent/clone', { from: 'planner', name: 'Bad Name' })).status, 422)
})

test('cloning an item with risky powers needs confirmation', async () => {
  fs.writeFileSync(agentFile('runner'), '---\nname: runner\ndescription: Runs things. Use PROACTIVELY when asked to run.\ntools: Read, Bash\n---\n\nYou run things.\n')
  const refused = await call('POST', '/api/studio/agent/clone', { from: 'runner', name: 'runner-two' })
  assert.equal(refused.status, 422)
  assert.match(refused.error ?? '', /Bash/)
  assert.equal(fs.existsSync(agentFile('runner-two')), false)
  assert.equal((await call('POST', '/api/studio/agent/clone', { from: 'runner', name: 'runner-two', confirmRisky: true })).status, 201)
})

test('the AI features are off unless the panel was started with them', async () => {
  fixture.close()
  fixture = await startConsole()
  assert.equal((await call('GET', '/api/meta')).data.aiEnabled, false)
  const res = await call('POST', '/api/studio/agent/draft', { request: 'x', confirm: true }, admin)
  assert.equal(res.status, 404)
  assert.match(res.error ?? '', /--allow-ai/)
})

test('the AI draft needs the administrator key and a confirmation, and returns only what the model may set', async () => {
  assert.equal((await call('GET', '/api/meta')).data.aiEnabled, true)
  assert.equal((await call('POST', '/api/studio/agent/draft', { request: 'review sql', confirm: true })).status, 403)
  assert.equal((await call('POST', '/api/studio/agent/draft', { request: 'review sql' }, admin)).status, 400)
  assert.equal(aiCalls.length, 0)

  const res = await call('POST', '/api/studio/agent/draft', { request: 'review sql migrations', confirm: true, language: 'tr', model: 'haiku' }, admin)
  assert.equal(res.status, 200, res.error ?? '')
  assert.equal(res.data.draft.name, 'sql-reviewer')
  assert.ok(!('tools' in res.data.draft), 'the model cannot choose tools')
  assert.equal(aiCalls.length, 1)
  assert.match(aiCalls[0].prompt, /Turkish/)
  assert.equal(aiCalls[0].model, 'haiku')
  assert.equal(fs.existsSync(agentFile('sql-reviewer')), false, 'a draft is never saved')
})

test('the AI draft validates its input and gives the model one chance to repair a name clash', async () => {
  assert.equal((await call('POST', '/api/studio/agent/draft', { request: '  ', confirm: true }, admin)).status, 400)
  assert.equal((await call('POST', '/api/studio/agent/draft', { request: 'x', confirm: true, model: 'gpt-4' }, admin)).status, 400)
  assert.equal((await call('POST', '/api/studio/agent/draft', { request: 'x', confirm: true, language: 'fr' }, admin)).status, 400)

  const replies = [{ ...spec, name: 'planner' }, spec]
  aiReply = async () => JSON.stringify(replies.shift())
  const res = await call('POST', '/api/studio/agent/draft', { request: 'review sql', confirm: true }, admin)
  assert.equal(res.data.draft.name, 'sql-reviewer')
  assert.equal(aiCalls.length, 2)
})

test('only one AI call runs at a time', async () => {
  let release = () => {}
  aiReply = () => new Promise<string>((resolve) => { release = () => resolve(JSON.stringify(spec)) })
  const first = call('POST', '/api/studio/agent/draft', { request: 'one', confirm: true }, admin)
  await new Promise((r) => setTimeout(r, 50))
  const second = await call('POST', '/api/studio/agent/draft', { request: 'two', confirm: true }, admin)
  assert.equal(second.status, 429)
  release()
  assert.equal((await first).status, 200)
})

test('improve returns the new description and body with a diff and the etag, and writes nothing', async () => {
  aiReply = async () => JSON.stringify({ description: 'Plans things very carefully. Use PROACTIVELY when a plan is needed.', body: 'You are a careful planner.\n\n- Be thorough', tools: ['Bash'] })
  const before = fs.readFileSync(agentFile('planner'), 'utf8')
  const res = await call('POST', '/api/studio/agent/planner/improve', { request: 'be more careful', confirm: true }, admin)
  assert.equal(res.status, 200, res.error ?? '')
  assert.equal(res.data.body, 'You are a careful planner.\n\n- Be thorough')
  assert.match(res.data.description, /very carefully/)
  assert.match(res.data.diff, /^\+- Be thorough$/m)
  assert.ok(!/^\+tools/m.test(res.data.diff))
  assert.equal(typeof res.data.etag, 'string')
  assert.equal(fs.readFileSync(agentFile('planner'), 'utf8'), before)

  assert.equal((await call('POST', '/api/studio/agent/ghost/improve', { request: 'x', confirm: true }, admin)).status, 404)
  assert.equal((await call('POST', '/api/studio/agent/planner/improve', { request: 'x' }, admin)).status, 400)
})

test('the editor accepts the newer agent fields and checks delegates', async () => {
  const detail = await call('GET', '/api/items/agent/planner')
  const save = (fields: object, extra: object = {}) => call('PUT', '/api/items/agent/planner', { etag: detail.data.etag, fields, ...extra })

  const ok = await save({ maxTurns: '12', effort: 'high', skills: ['tdd-flow'] })
  assert.equal(ok.status, 200, ok.error ?? '')
  assert.equal(ok.data.fields.maxTurns, '12')
  assert.equal(ok.data.fields.effort, 'high')

  const again = await call('GET', '/api/items/agent/planner')
  const put = (fields: object) => call('PUT', '/api/items/agent/planner', { etag: again.data.etag, fields })
  assert.equal((await put({ maxTurns: 'lots' })).status, 422)
  assert.equal((await put({ effort: 'extreme' })).status, 400)
  const unknown = await put({ delegates: ['ghost'] })
  assert.equal(unknown.status, 422)
  assert.match(unknown.error ?? '', /ghost/)
})

test('removing a deny-list entry for a risky tool needs confirmation, like granting the tool', async () => {
  fs.writeFileSync(agentFile('guarded'), '---\nname: guarded\ndescription: Guarded agent. Use PROACTIVELY when guarding.\ndisallowedTools: Bash, Write\n---\n\nbody\n')
  const detail = await call('GET', '/api/items/agent/guarded')
  const refused = await call('PUT', '/api/items/agent/guarded', { etag: detail.data.etag, fields: { disallowedTools: [] } })
  assert.equal(refused.status, 422)
  assert.match(refused.error ?? '', /Needs confirmation/)
  const allowed = await call('PUT', '/api/items/agent/guarded', { etag: detail.data.etag, fields: { disallowedTools: [] }, confirmRisky: true })
  assert.equal(allowed.status, 200, allowed.error ?? '')
})

test('improve of a file without frontmatter answers with the new body, not a server error', async () => {
  fs.writeFileSync(agentFile('plain'), 'Old plain text.\n')
  aiReply = async () => JSON.stringify({ body: 'New plain text.' })
  const res = await call('POST', '/api/studio/agent/plain/improve', { request: 'tidy', confirm: true }, admin)
  assert.equal(res.status, 200, res.error ?? '')
  assert.equal(res.data.body, 'New plain text.')
  assert.equal(res.data.description, undefined)
})
