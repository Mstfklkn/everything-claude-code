import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { SETTINGS } from '../src/manage/settings/schema.ts'
import { parseEnv, serializeEnv, setValue, removeValue, getValue } from '../src/manage/settings/env-file.ts'
import { createSettingsStore, type SettingsStore } from '../src/manage/settings/store.ts'
import { ApiError } from '../src/server/errors.ts'

const TOKEN = 'a'.repeat(32)
const status = async (promise: Promise<unknown>): Promise<number | string> =>
  promise.then(() => 'ok', (e: unknown) => (e instanceof ApiError ? e.statusCode : 'other'))

test('every setting has validation, a label and says which services need a restart', () => {
  assert.deepEqual(SETTINGS.map((s) => s.key), ['AGENT_API_TOKEN', 'AGENT_API_PORT', 'AGENT_MAX_CONCURRENT', 'AGENT_MAX_QUEUED', 'AGENT_MAX_BATCH_USD', 'AGENT_API_URL', 'MANAGE_PORT', 'ANTHROPIC_API_KEY'])
  for (const setting of SETTINGS) {
    assert.ok(setting.label && setting.description, setting.key)
    assert.ok(setting.restarts.length > 0, setting.key)
  }
  assert.deepEqual(SETTINGS.filter((s) => s.secret).map((s) => s.key), ['AGENT_API_TOKEN', 'ANTHROPIC_API_KEY'])
})

test('validation per setting', () => {
  const check = (key: string, value: string) => SETTINGS.find((s) => s.key === key)!.validate(value)
  assert.equal(check('AGENT_API_TOKEN', TOKEN), undefined)
  assert.match(check('AGENT_API_TOKEN', 'short') ?? '', /32/)
  assert.match(check('AGENT_API_TOKEN', 'a'.repeat(31) + ' ') ?? '', /karakter/i)
  assert.equal(check('AGENT_API_PORT', '8787'), undefined)
  for (const bad of ['0', '80', '70000', 'abc', '8787.5', '-1', '']) assert.ok(check('AGENT_API_PORT', bad), bad)
  assert.equal(check('AGENT_API_URL', 'http://127.0.0.1:8787'), undefined)
  assert.equal(check('AGENT_API_URL', 'http://localhost:9000'), undefined)
  for (const bad of ['http://example.com:8787', 'ftp://127.0.0.1', 'http://user:pw@127.0.0.1:8787', 'http://127.0.0.1:8787 x', '127.0.0.1:8787']) assert.ok(check('AGENT_API_URL', bad), bad)
  assert.equal(check('ANTHROPIC_API_KEY', 'sk-ant-' + 'x'.repeat(30)), undefined)
  for (const bad of ['short', 'has space ' + 'x'.repeat(30), 'quote"' + 'x'.repeat(30), 'x'.repeat(400)]) assert.ok(check('ANTHROPIC_API_KEY', bad), bad)
})

test('the env parser keeps comments, blank lines, unknown keys and order', () => {
  const text = '# comment\nFOO=bar\n\nAGENT_API_PORT=8787\n# AGENT_API_URL=http://127.0.0.1:8787\n'
  assert.equal(serializeEnv(parseEnv(text)), text)
  assert.equal(getValue(parseEnv(text), 'AGENT_API_PORT'), '8787')
  assert.equal(getValue(parseEnv(text), 'AGENT_API_URL'), undefined, 'a commented line is not a value')
  assert.equal(getValue(parseEnv('A="quoted value"\nB=\'single\'\nC=plain # not a comment here\n'), 'A'), 'quoted value')
})

test('set replaces in place, appends when missing, and collapses duplicates', () => {
  const lines = parseEnv('A=1\nB=2\nA=3\n')
  assert.equal(serializeEnv(setValue(lines, 'A', '9')), 'A=9\nB=2\n')
  assert.equal(serializeEnv(setValue(parseEnv('A=1\n'), 'Z', 'x')), 'A=1\nZ=x\n')
  assert.equal(serializeEnv(setValue(parseEnv('A=1'), 'Z', 'x')), 'A=1\nZ=x\n')
  assert.equal(serializeEnv(removeValue(parseEnv('A=1\n# A=2\nB=2\n'), 'A')), '# A=2\nB=2\n')
})

test('the env parser does not mutate its input', () => {
  const lines = parseEnv('A=1\n')
  const frozen = JSON.stringify(lines)
  setValue(lines, 'A', '2')
  removeValue(lines, 'A')
  assert.equal(JSON.stringify(lines), frozen)
})

let dir: string
let envPath: string
let store: SettingsStore

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-'))
  envPath = path.join(dir, '.env')
  fs.writeFileSync(envPath, `# local\nAGENT_API_TOKEN=${TOKEN}\nAGENT_API_PORT=8787\nOTHER=keep-me\n`, { mode: 0o644 })
  store = createSettingsStore({ envPath, isIgnored: async () => true, generate: () => 'g'.repeat(48), log: () => {} })
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('read never returns a secret value, only whether it is set', async () => {
  const { settings } = await store.read()
  const token = settings.find((s) => s.key === 'AGENT_API_TOKEN')!
  assert.equal(token.isSet, true)
  assert.equal(token.value, undefined)
  assert.doesNotMatch(JSON.stringify(settings), new RegExp(TOKEN))
  assert.equal(settings.find((s) => s.key === 'AGENT_API_PORT')!.value, '8787')
  assert.equal(settings.find((s) => s.key === 'MANAGE_PORT')!.isSet, false)
  assert.equal(settings.find((s) => s.key === 'ANTHROPIC_API_KEY')!.isSet, false)
})

test('read reports whether git ignores the file', async () => {
  assert.equal((await store.read()).ignoredByGit, true)
  const unsure = createSettingsStore({ envPath, isIgnored: async () => { throw new Error('no git') }, log: () => {} })
  assert.equal((await unsure.read()).ignoredByGit, undefined)
})

test('write sets, removes and generates, keeps everything else, and the file stays private', async () => {
  const result = await store.write({
    AGENT_API_PORT: { set: '9100' },
    MANAGE_PORT: { set: '9200' },
    AGENT_API_TOKEN: { generate: true },
    ANTHROPIC_API_KEY: { remove: true },
  })
  const text = fs.readFileSync(envPath, 'utf8')
  assert.match(text, /^# local$/m)
  assert.match(text, /^OTHER=keep-me$/m)
  assert.match(text, /^AGENT_API_PORT=9100$/m)
  assert.match(text, /^MANAGE_PORT=9200$/m)
  assert.match(text, new RegExp(`^AGENT_API_TOKEN=${'g'.repeat(48)}$`, 'm'))
  assert.deepEqual(result.changed.map((c) => `${c.key}:${c.action}`).sort(), ['AGENT_API_PORT:set', 'AGENT_API_TOKEN:generated', 'ANTHROPIC_API_KEY:removed', 'MANAGE_PORT:set'])
  assert.deepEqual([...result.restart].sort(), ['api', 'mcp', 'panel'])
  assert.equal(fs.statSync(envPath).mode & 0o777, 0o600)
  assert.doesNotMatch(JSON.stringify(result), /g{48}/, 'a generated secret is never returned')
})

test('write keeps the previous version as a private backup', async () => {
  await store.write({ AGENT_API_PORT: { set: '9100' } })
  const backup = fs.readFileSync(path.join(dir, '.env.bak'), 'utf8')
  assert.match(backup, /AGENT_API_PORT=8787/)
  assert.equal(fs.statSync(path.join(dir, '.env.bak')).mode & 0o777, 0o600)
})

test('write validates everything before touching the file', async () => {
  const before = fs.readFileSync(envPath, 'utf8')
  const bad: unknown[] = [
    { AGENT_API_PORT: { set: '80' } },
    { AGENT_API_PORT: { set: '9100' }, MANAGE_PORT: { set: 'abc' } },
    { NOT_A_SETTING: { set: 'x' } },
    { AGENT_API_PORT: { generate: true } },
    { AGENT_API_PORT: { set: '9100', remove: true } },
    { AGENT_API_PORT: {} },
    { AGENT_API_PORT: '9100' },
    {},
    null,
    [],
    'text',
  ]
  for (const changes of bad) assert.equal(await status(store.write(changes)), 400, JSON.stringify(changes))
  assert.equal(fs.readFileSync(envPath, 'utf8'), before)
  assert.equal(fs.existsSync(path.join(dir, '.env.bak')), false)
})

test('an invalid value says what is wrong and mentions the setting', async () => {
  await assert.rejects(store.write({ AGENT_API_TOKEN: { set: 'short' } }), /AGENT_API_TOKEN.*32/)
})

test('write creates the file when it does not exist, with private permissions', async () => {
  fs.rmSync(envPath)
  await store.write({ AGENT_API_PORT: { set: '9100' } })
  assert.equal(fs.readFileSync(envPath, 'utf8'), 'AGENT_API_PORT=9100\n')
  assert.equal(fs.statSync(envPath).mode & 0o777, 0o600)
})

test('a symlinked env file is refused and its target is untouched', async () => {
  const target = path.join(dir, 'elsewhere')
  fs.writeFileSync(target, 'X=1\n')
  fs.rmSync(envPath)
  fs.symlinkSync(target, envPath)
  assert.equal(await status(store.write({ AGENT_API_PORT: { set: '9100' } })), 422)
  assert.equal(fs.readFileSync(target, 'utf8'), 'X=1\n')
})

test('a planted symlink at the backup path is replaced, never followed', async () => {
  const target = path.join(dir, 'victim')
  fs.writeFileSync(target, 'KEEP=me\n', { mode: 0o644 })
  fs.symlinkSync(target, path.join(dir, '.env.bak'))
  await store.write({ AGENT_API_PORT: { set: '9100' } })
  assert.equal(fs.readFileSync(target, 'utf8'), 'KEEP=me\n')
  assert.equal(fs.statSync(target).mode & 0o777, 0o644)
  assert.equal(fs.lstatSync(path.join(dir, '.env.bak')).isSymbolicLink(), false)
  assert.match(fs.readFileSync(path.join(dir, '.env.bak'), 'utf8'), /AGENT_API_PORT=8787/)
})

test('values never contain characters that could add a line', async () => {
  for (const value of ['9100\nEVIL=1', '9100\r', '91 00']) assert.equal(await status(store.write({ MANAGE_PORT: { set: value } })), 400)
})

test('value() gives a saved non-secret setting for internal use', async () => {
  assert.equal(await store.value('AGENT_API_PORT'), '8787')
  assert.equal(await store.value('MANAGE_PORT'), undefined)
})

test('git ignores both the env file and the backup the panel writes next to it', async () => {
  const { exec } = await import('../src/manage/exec.ts')
  const root = path.resolve(import.meta.dirname, '../..')
  for (const file of ['.env', '.env.bak']) assert.equal((await exec('git', ['-C', root, 'check-ignore', '-q', file])).code, 0, `${file} must be ignored`)
})
