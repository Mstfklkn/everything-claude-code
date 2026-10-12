import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { computePins, graphifyWebAssets, loadPins } from '../src/manage/graphify/assets.ts'
import { startConsole } from './helpers/console-fixture.ts'

let dir = ''
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  fs.writeFileSync(path.join(dir, rel), text)
}
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfy-pins-'))
  write('ui/js/graph-web.js', 'export const mount = 1\n')
  write('ui/js/dom.js', 'export const el = 1\n')
  write('ui/js/main.js', '// standalone\n')
  write('ui/js/api.js', '// standalone only: fetches with a token\n')
  write('ui/css/app.css', '.gw-root{}\n')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

test('the pins cover the scripts and the stylesheet the panel serves, and not the standalone page\'s own scripts', () => {
  const pins = computePins(dir)
  assert.deepEqual(Object.keys(pins), ['js/dom.js', 'js/graph-web.js', 'css/app.css'])
  for (const hash of Object.values(pins)) assert.match(hash, /^[0-9a-f]{64}$/)
})

test('when every file is what was pinned, the files are served under /graphify-web', () => {
  const status = graphifyWebAssets(dir, computePins(dir))
  assert.equal(status.available, true)
  assert.deepEqual(status.assets.map((a) => a.url), ['/graphify-web/js/dom.js', '/graphify-web/js/graph-web.js', '/graphify-web/css/app.css'])
})

test('a changed file, a new script or a missing file means nothing is served, and the reason names the file', () => {
  const pins = computePins(dir)

  write('ui/js/dom.js', 'export const el = 2 // changed\n')
  let status = graphifyWebAssets(dir, pins)
  assert.deepEqual([status.available, status.assets.length], [false, 0])
  assert.match(status.problem ?? '', /js\/dom\.js değişmiş/)
  write('ui/js/dom.js', 'export const el = 1\n')

  write('ui/js/extra.js', 'fetch("/api/settings")\n')
  status = graphifyWebAssets(dir, pins)
  assert.equal(status.available, false)
  assert.match(status.problem ?? '', /js\/extra\.js değişmiş ya da yeni/)
  fs.rmSync(path.join(dir, 'ui/js/extra.js'))

  fs.rmSync(path.join(dir, 'ui/js/dom.js'))
  status = graphifyWebAssets(dir, pins)
  assert.equal(status.available, false)
  assert.match(status.problem ?? '', /js\/dom\.js eksik/)
})

test('the standalone page\'s own scripts may change without the panel noticing, because it never serves them', () => {
  const pins = computePins(dir)
  write('ui/js/main.js', '// changed\n')
  write('ui/js/api.js', '// changed too\n')
  assert.equal(graphifyWebAssets(dir, pins).available, true)
})

test('without pins, or without the folder, nothing is served', () => {
  assert.match(graphifyWebAssets(dir, undefined).problem ?? '', /web-pins\.json/)
  assert.match(graphifyWebAssets(path.join(dir, 'nope'), {}).problem ?? '', /bulunamadı/)
})

test('a pins file with anything but 64-character hashes is not accepted', () => {
  const file = path.join(dir, 'pins.json')
  const valid = JSON.stringify({ 'js/a.js': 'a'.repeat(64) })
  fs.writeFileSync(file, valid)
  assert.deepEqual(loadPins(file), { 'js/a.js': 'a'.repeat(64) })
  for (const bad of ['{not json', '[]', '"x"', JSON.stringify({ 'js/a.js': 'short' }), JSON.stringify({ 'js/a.js': 1 })]) {
    fs.writeFileSync(file, bad)
    assert.equal(loadPins(file), undefined, bad)
  }
  assert.equal(loadPins(path.join(dir, 'missing.json')), undefined)
})

test('the pins committed with the panel match the real graphify-web folder (run `npm run sdk:graphify-pin` after a reviewed change)', { skip: !fs.existsSync(path.resolve(import.meta.dirname, '../../git_repo/graphify-web/ui/js')) }, () => {
  const real = path.resolve(import.meta.dirname, '../../git_repo/graphify-web')
  const status = graphifyWebAssets(real, loadPins(path.resolve(import.meta.dirname, '../src/manage/graphify/web-pins.json')))
  assert.equal(status.available, true, status.problem ?? "")
})

test('a panel whose view files do not match the pins serves none of them and says why', async () => {
  const good = await startConsole()
  const fixtureGood = await fetch(`${good.base}/graphify-web/js/graph-web.js`)
  assert.equal(fixtureGood.status, 200, 'the pinned file is served')
  good.close()

  const tampered = await startConsole({ graphify: true, tamperGraphifyWeb: true })
  try {
    assert.equal((await fetch(`${tampered.base}/graphify-web/js/graph-web.js`)).status, 401, 'not served (and so not public)')
    assert.equal((await fetch(`${tampered.base}/graphify-web/css/app.css`)).status, 401)
    const res = await fetch(`${tampered.base}/api/graphify`, { headers: { authorization: 'Bearer console-token-0123456789abcdef012345' } })
    const info = (await res.json()).data
    assert.equal(info.webAvailable, false)
    assert.match(info.webProblem, /graph-web\.js değişmiş/)
  } finally {
    tampered.close()
  }
})
