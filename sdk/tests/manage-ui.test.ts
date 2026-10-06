import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import { readManageConfig } from '../src/manage/config.ts'

const UI = path.resolve(import.meta.dirname, '../src/manage/ui')
const read = (file: string) => fs.readFileSync(path.join(UI, file), 'utf8')

const SCRIPTS = ['app.js', 'commands.js']

test('the page scripts are valid JavaScript', () => {
  for (const file of SCRIPTS) assert.doesNotThrow(() => new vm.Script(read(file)), file)
})

test('the page scripts never build HTML from strings, evaluate code or run shell commands', () => {
  for (const file of SCRIPTS) {
    const source = read(file)
    for (const banned of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /setAttribute\(\s*['"]on/, /\.style\s*=/, /https?:\/\//, /child_process|\bexec\s*\(|\bspawn\s*\(/]) {
      assert.doesNotMatch(source, banned, `${file}: ${banned}`)
    }
  }
})

test('index.html has no inline script, inline handlers, inline styles or external resources', () => {
  const html = read('index.html')
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/)
  assert.doesNotMatch(html, /\son[a-z]+\s*=/)
  assert.doesNotMatch(html, /\sstyle\s*=/)
  assert.doesNotMatch(html, /<style/)
  assert.doesNotMatch(html, /https?:\/\//)
})

test('the stylesheet pulls nothing from outside', () => {
  assert.doesNotMatch(read('app.css'), /@import|url\(\s*['"]?https?:/)
})

test('config defaults and validation', () => {
  assert.deepEqual(readManageConfig({}), { port: 8788, agentToken: undefined, agentUrl: 'http://127.0.0.1:8787' })
  assert.equal(readManageConfig({ MANAGE_PORT: '9000', AGENT_API_TOKEN: 't'.repeat(32) }).agentToken?.length, 32)
  assert.throws(() => readManageConfig({ MANAGE_PORT: 'abc' }), /Invalid MANAGE_PORT/)
  assert.throws(() => readManageConfig({ MANAGE_PORT: '70000' }), /Invalid MANAGE_PORT/)
})
