import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import { readManageConfig } from '../src/manage/config.ts'

const UI = path.resolve(import.meta.dirname, '../src/manage/ui')
const read = (file: string) => fs.readFileSync(path.join(UI, file), 'utf8')
const files = (dir: string, extension: string): string[] =>
  (fs.readdirSync(path.join(UI, dir), { recursive: true }) as string[]).filter((f) => f.endsWith(extension)).map((f) => `${dir}/${f}`).sort()

const SCRIPTS = files('js', '.js')
const STYLES = files('css', '.css')
// The one address an SVG element legitimately needs.
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

test('every script is valid JavaScript', () => {
  assert.ok(SCRIPTS.length >= 10)
  for (const file of SCRIPTS) assert.doesNotThrow(() => new vm.Script(read(file)), file)
})

test('the scripts never build HTML from strings, evaluate code, reach the network by address, or run shell commands', () => {
  for (const file of SCRIPTS) {
    const source = read(file).replaceAll(SVG_NAMESPACE, '')
    for (const banned of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /setAttribute\(\s*['"]on/, /\.style\s*=/, /https?:\/\//, /child_process|\bexecSync\b|\bexecFile\b|\bspawn\s*\(/]) {
      assert.doesNotMatch(source, banned, `${file}: ${banned}`)
    }
  }
})

test('index.html loads every script and stylesheet it needs and nothing inline or external', () => {
  const html = read('index.html')
  const loaded = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1].replace(/^\//, ''))
  assert.deepEqual([...loaded].sort(), [...SCRIPTS].sort(), 'index.html and the js folder disagree')
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1].replace(/^\//, ''))
  assert.deepEqual([...sheets].sort(), [...STYLES].sort(), 'index.html and the css folder disagree')
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/)
  assert.doesNotMatch(html, /\son[a-z]+\s*=/)
  assert.doesNotMatch(html, /\sstyle\s*=/)
  assert.doesNotMatch(html, /<style/)
  assert.doesNotMatch(html, /https?:\/\//)
})

test('scripts load in dependency order', () => {
  const order = [...read('index.html').matchAll(/<script src="\/js\/([^"]+)"/g)].map((m) => m[1])
  const before = (a: string, b: string) => assert.ok(order.indexOf(a) < order.indexOf(b), `${a} must load before ${b}`)
  before('core.js', 'ui.js')
  before('ui.js', 'dock.js')
  before('commands.js', 'dock.js')
  before('ui.js', 'chrome.js')
  for (const view of order.filter((f) => f.startsWith('views/'))) before('chrome.js', view)
  assert.equal(order[order.length - 1], 'main.js')
})

test('the stylesheets pull nothing from outside, and dark mode follows the system unless the user chose', () => {
  for (const file of STYLES) assert.doesNotMatch(read(file), /@import|url\(\s*['"]?https?:/, file)
  const tokens = read('css/tokens.css')
  assert.match(tokens, /prefers-color-scheme: dark/)
  assert.match(tokens, /:root:not\(\[data-theme="light"\]\)/)
  assert.match(tokens, /:root\[data-theme="dark"\]/)
})

test('config defaults and validation', () => {
  assert.deepEqual(readManageConfig({}), { port: 8788, agentToken: undefined, agentUrl: 'http://127.0.0.1:8787' })
  assert.equal(readManageConfig({ MANAGE_PORT: '9000', AGENT_API_TOKEN: 't'.repeat(32) }).agentToken?.length, 32)
  assert.throws(() => readManageConfig({ MANAGE_PORT: 'abc' }), /Invalid MANAGE_PORT/)
  assert.throws(() => readManageConfig({ MANAGE_PORT: '70000' }), /Invalid MANAGE_PORT/)
})
