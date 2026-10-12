import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { MCP_TOOLS } from '../src/mcp/tool-catalog.ts'

// The numbers the documents state must match the folders. When someone adds an agent, a command or a skill,
// this test names the document that is out of date, so the numbers do not drift again.
const ROOT = path.resolve(import.meta.dirname, '../..')
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const count = (dir: string, keep: (name: string, isDir: boolean) => boolean): number =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).filter((entry) => keep(entry.name, entry.isDirectory())).length
const files = (dir: string) => count(dir, (name, isDir) => !isDir && name.endsWith('.md'))

const BUILTIN_AGENTS = 3
const agents = files('agents')

test('the architecture document states the real number of agents, commands, skills, rules and contexts', () => {
  const text = read('docs/MIMARI.md')
  const expected: ReadonlyArray<readonly [string, number, RegExp]> = [
    ['agents', agents, /agents\/\s+(\d+) alt ajan/],
    ['commands', files('commands'), /commands\/\s+(\d+) slash komutu/],
    ['skills', count('skills', (_name, isDir) => isDir), /skills\/\s+(\d+) beceri/],
    ['rules', files('rules'), /rules\/\s+(\d+) her zaman/],
    ['contexts', files('contexts'), /contexts\/\s+(\d+) çalışma bağlamı/],
  ]
  for (const [name, actual, pattern] of expected) {
    const stated = pattern.exec(text)?.[1]
    assert.equal(Number(stated), actual, `docs/MIMARI.md says ${stated} for ${name}, the folder has ${actual}`)
  }
})

test('the READMEs state the real number of callable agents', () => {
  const sdk = /Today that is (\d+) agents \((\d+) repository agents/.exec(read('sdk/README.md'))
  assert.equal(Number(sdk?.[2]), agents, 'sdk/README.md: repository agents')
  assert.equal(Number(sdk?.[1]), agents + BUILTIN_AGENTS, 'sdk/README.md: callable agents')
  assert.equal(Number(/\((\d+) depo ajanı\)/.exec(read('README.md'))?.[1]), agents, 'README.md: depo ajanı')
  assert.equal(Number(/\((\d+) repository agents\)/.exec(read('README.en.md'))?.[1]), agents, 'README.en.md: repository agents')
  const panel = /(\d+) ajanın \((\d+) depo ajanı/.exec(read('docs/PANEL.md'))
  assert.deepEqual([Number(panel?.[1]), Number(panel?.[2])], [agents + BUILTIN_AGENTS, agents], 'docs/PANEL.md')
})

test('every SDK folder is named in the architecture document, and no document is longer than 800 lines', () => {
  const text = read('docs/MIMARI.md')
  for (const dir of fs.readdirSync(path.join(ROOT, 'sdk/src'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    if (dir === 'agents' || dir === 'tools') continue // data folders of the generator, named in its own section
    assert.match(text, new RegExp(`${dir}/`), `docs/MIMARI.md does not mention sdk/src/${dir}/`)
  }
  for (const doc of ['README.md', 'README.en.md', 'SECURITY.md', 'sdk/README.md', 'docs/MIMARI.md', 'docs/PANEL.md', 'docs/RUNBOOK.md', 'docs/CONTRIB.md']) {
    assert.ok(read(doc).split('\n').length <= 800, `${doc} is over 800 lines`)
  }
})

test('the links to other documents inside the README, PANEL and SECURITY files point at files that exist', () => {
  for (const doc of ['README.md', 'README.en.md', 'docs/PANEL.md', 'SECURITY.md']) {
    for (const match of read(doc).matchAll(/\]\((?!https?:|#|mailto:)([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const target = path.resolve(ROOT, path.dirname(doc), match[1])
      assert.ok(fs.existsSync(target), `${doc} links to ${match[1]}, which does not exist`)
    }
  }
})

test('the two READMEs link to each other and say the same true things in both languages', () => {
  const tr = read('README.md')
  const en = read('README.en.md')
  assert.match(tr, /\]\(README\.en\.md\)/, 'README.md links to README.en.md')
  assert.match(en, /\]\(README\.md\)/, 'README.en.md links to README.md')
  const numbers: ReadonlyArray<readonly [string, number, RegExp, RegExp]> = [
    ['agents', agents, /(\d+) alt ajan/, /(\d+) subagents/],
    ['commands', files('commands'), /(\d+) slash komutu/, /(\d+) slash commands/],
    ['skills', count('skills', (_name, isDir) => isDir), /(\d+) skill/, /(\d+) skills/],
    ['rules', files('rules'), /(\d+) kural/, /(\d+) rules/],
    ['contexts', files('contexts'), /(\d+) bağlam/, /(\d+) contexts/],
  ]
  for (const [name, actual, inTurkish, inEnglish] of numbers) {
    assert.equal(Number(inTurkish.exec(tr)?.[1]), actual, `README.md says ${inTurkish.exec(tr)?.[1]} for ${name}, the folder has ${actual}`)
    assert.equal(Number(inEnglish.exec(en)?.[1]), actual, `README.en.md says ${inEnglish.exec(en)?.[1]} for ${name}, the folder has ${actual}`)
  }
  for (const tool of MCP_TOOLS) {
    assert.ok(tr.includes(`\`${tool.name}\``), `README.md does not name the MCP tool ${tool.name}`)
    assert.ok(en.includes(`\`${tool.name}\``), `README.en.md does not name the MCP tool ${tool.name}`)
  }
  const flags = [...read('start-panel.sh').matchAll(/^\s+--(shell|install|ai|config|teams|models-sync|graphify|all|no-open)\b/gm)].map((match) => `--${match[1]}`)
  for (const flag of new Set(flags)) {
    assert.ok(tr.includes(flag), `README.md does not name the panel option ${flag}`)
    assert.ok(en.includes(flag), `README.en.md does not name the panel option ${flag}`)
  }
})
