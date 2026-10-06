import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

interface Parsed { type: string; agent?: string; task?: string; kind?: string; name?: string; message?: string }
interface Commands {
  parse(line: string): Parsed
  complete(line: string, ctx: { agents: string[]; items: { kind: string; name: string }[] }): string[]
  HELP: string[]
}

const source = fs.readFileSync(path.resolve(import.meta.dirname, '../src/manage/ui/js/commands.js'), 'utf8')
const inVm = vm.runInNewContext(`${source}\nTerminalCommands`) as Commands
// Values created inside the vm have another realm's prototypes; a JSON round trip makes them comparable.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const commands: Commands = {
  parse: (line) => plain(inVm.parse(line)),
  complete: (line, ctx) => plain(inVm.complete(line, ctx)),
  HELP: plain(inVm.HELP),
}

test('empty input is ignored', () => {
  assert.equal(commands.parse('').type, 'empty')
  assert.equal(commands.parse('   ').type, 'empty')
})

test('simple commands', () => {
  for (const type of ['help', 'agents', 'cancel', 'clear']) assert.equal(commands.parse(type).type, type)
})

test('run takes an agent and the rest of the line as the task, spacing kept', () => {
  assert.deepEqual(commands.parse('run planner plan the  thing  '), { type: 'run', agent: 'planner', task: 'plan the  thing' })
  assert.equal(commands.parse('run planner "quoted  text"').task, '"quoted  text"')
})

test('run needs a valid agent name and a task within the limit', () => {
  for (const line of ['run', 'run planner', 'run Planner x', 'run ../x task', 'run planner ' + 'x'.repeat(10_001)]) {
    assert.equal(commands.parse(line).type, 'error', line.slice(0, 30))
  }
})

test('list takes an optional kind', () => {
  assert.deepEqual(commands.parse('list'), { type: 'list' })
  assert.equal(commands.parse('list skill').kind, 'skill')
  assert.equal(commands.parse('list hook').type, 'error')
})

test('show needs a kind and a safe name', () => {
  assert.deepEqual(commands.parse('show agent planner'), { type: 'show', kind: 'agent', name: 'planner' })
  for (const line of ['show', 'show agent', 'show hook x', 'show agent ../x', 'show agent a/b']) {
    assert.equal(commands.parse(line).type, 'error', line)
  }
})

test('anything else is an error that points to help, never a shell command', () => {
  for (const line of ['rm -rf /', 'sudo ls', 'ls', 'node -e 1', '$(whoami)']) {
    const parsed = commands.parse(line)
    assert.equal(parsed.type, 'error', line)
    assert.match(parsed.message ?? '', /help/)
  }
})

test('help lists every command', () => {
  const text = commands.HELP.join('\n')
  for (const name of ['help', 'agents', 'run', 'cancel', 'list', 'show', 'clear']) assert.match(text, new RegExp(`\\b${name}\\b`))
})

test('tab completion for commands, agents, kinds and item names', () => {
  const ctx = { agents: ['planner', 'builtin-explore', 'builtin-plan'], items: [{ kind: 'agent', name: 'planner' }, { kind: 'skill', name: 'tdd-workflow' }] }
  assert.deepEqual(commands.complete('he', ctx), ['help'])
  assert.deepEqual(commands.complete('run bu', ctx), ['run builtin-explore', 'run builtin-plan'])
  assert.deepEqual(commands.complete('list s', ctx), ['list skill'])
  assert.deepEqual(commands.complete('show agent pl', ctx), ['show agent planner'])
  assert.deepEqual(commands.complete('xyz', ctx), [])
})
