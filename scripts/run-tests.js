#!/usr/bin/env node
/**
 * Runs every test suite: the SDK tests, then the hook and script tests.
 *
 * Both suites always run, so a failing SDK test never hides the result of the hook tests.
 * The exit code is 1 when either suite failed. No shell: each suite is a fixed argument list.
 *
 * Usage: node scripts/run-tests.js   (what `npm test` runs)
 */
'use strict'

const { spawnSync } = require('node:child_process')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')

/**
 * How to run an npm script without a shell. Under `npm test`, npm names its own entry script in
 * npm_execpath, which runs with this Node on every platform (spawning `npm.cmd` directly is refused on
 * Windows without a shell). Run by hand, `npm` from PATH is used.
 */
function npmCommand(args) {
  const npmCli = process.env.npm_execpath
  if (npmCli && /\.c?js$/.test(npmCli)) return { command: process.execPath, args: [npmCli, ...args] }
  return { command: 'npm', args }
}

const SUITES = [
  { name: 'SDK tests', ...npmCommand(['run', '--silent', 'sdk:test']) },
  { name: 'hook and script tests', command: process.execPath, args: [path.join(ROOT, 'tests', 'run-all.js')] },
]

function runSuite(suite) {
  const result = spawnSync(suite.command, suite.args, { cwd: ROOT, stdio: 'inherit' })
  if (result.error) return { name: suite.name, passed: false, note: `could not start: ${result.error.message}` }
  if (result.signal) return { name: suite.name, passed: false, note: `stopped by ${result.signal}` }
  return { name: suite.name, passed: result.status === 0, note: '' }
}

const results = SUITES.map(runSuite)

process.stdout.write('\n')
for (const result of results) {
  const note = result.note ? ` (${result.note})` : ''
  process.stdout.write(`${result.passed ? 'passed' : 'FAILED'}  ${result.name}${note}\n`)
}
process.exitCode = results.every((result) => result.passed) ? 0 : 1
