#!/usr/bin/env node
'use strict'

/**
 * Line coverage of sdk/src, measured the reliable way.
 *
 * Node's own report for a run of many test files merges the processes wrongly: a file that one test file only
 * loads counts as "not covered" even when another test file runs all of it (path-guard.ts read 49% in the
 * merged report and 98.7% on its own). So every test file runs alone, with Node's native TypeScript support
 * (no tsx, which also shifts line numbers), and the per-line hits of all runs are added up here.
 *
 *   node scripts/sdk-coverage.js [--min 80] [--list 25] [--jobs 4]
 *
 * Exits 1 when the total is below --min.
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const TESTS = path.join(ROOT, 'sdk', 'tests')

const argument = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? fallback : Number(process.argv[at + 1])
}
const MIN = argument('min', 0)
const LIST = argument('list', 25)
const JOBS = argument('jobs', Math.max(2, Math.min(os.cpus().length - 1, 6)))

/** Hits of one LCOV file, as { sourceFile: { line: hits } }. */
function parseLcov(text) {
  const files = {}
  let current = null
  for (const line of text.split('\n')) {
    if (line.startsWith('SF:')) current = files[path.relative(ROOT, line.slice(3))] = {}
    else if (line.startsWith('DA:') && current) {
      const [number, hits] = line.slice(3).split(',').map(Number)
      current[number] = hits
    }
  }
  return files
}

/** The union of two hit maps: a line is covered when any run covered it. Neither input is changed. */
function merge(total, run) {
  const next = { ...total }
  for (const [file, lines] of Object.entries(run)) {
    const known = next[file] ?? {}
    next[file] = Object.fromEntries([...new Set([...Object.keys(known), ...Object.keys(lines)])].map((n) => [n, Math.max(known[n] ?? 0, lines[n] ?? 0)]))
  }
  return next
}

function runOne(testFile, outDir) {
  const out = path.join(outDir, `${path.basename(testFile)}.lcov`)
  const args = ['--experimental-strip-types', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--test', '--test-timeout=60000', '--experimental-test-coverage',
    '--test-coverage-include=sdk/src/**', '--test-coverage-exclude=sdk/src/manage/ui/**', '--test-reporter=lcov', `--test-reporter-destination=${out}`, testFile]
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: 'ignore' })
    child.on('close', (code) => resolve({ testFile, code, lcov: fs.existsSync(out) ? parseLcov(fs.readFileSync(out, 'utf8')) : {} }))
  })
}

/** Every .ts file of sdk/src outside the page's folder. */
function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'ui' ? [] : sourceFiles(full)
    return entry.name.endsWith('.ts') ? [path.relative(ROOT, full)] : []
  })
}

async function main() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-coverage-'))
  const queue = fs.readdirSync(TESTS).filter((name) => name.endsWith('.test.ts')).sort().map((name) => path.join('sdk', 'tests', name))
  let total = {}
  const failed = []
  await Promise.all(Array.from({ length: JOBS }, async () => {
    for (let testFile = queue.shift(); testFile; testFile = queue.shift()) {
      const result = await runOne(testFile, outDir)
      total = merge(total, result.lcov)
      if (result.code !== 0) failed.push(testFile)
    }
  }))
  fs.rmSync(outDir, { recursive: true, force: true })

  const rows = Object.entries(total).map(([file, lines]) => {
    const found = Object.keys(lines).length
    const hit = Object.values(lines).filter((n) => n > 0).length
    return { file, found, hit, percent: found === 0 ? 100 : (hit / found) * 100 }
  })
  const found = rows.reduce((sum, row) => sum + row.found, 0)
  const hit = rows.reduce((sum, row) => sum + row.hit, 0)
  const percent = found === 0 ? 0 : (hit / found) * 100

  console.log(`Lowest covered files (of ${rows.length}):`)
  for (const row of [...rows].sort((a, b) => a.percent - b.percent).slice(0, LIST)) {
    console.log(`  ${row.percent.toFixed(1).padStart(5)}%  ${String(row.hit).padStart(4)}/${String(row.found).padEnd(4)}  ${row.file}`)
  }
  console.log(`\nTotal line coverage of sdk/src: ${percent.toFixed(2)}% (${hit}/${found} lines), ${rows.filter((r) => r.percent < 80).length} files under 80%`)
  const unloaded = sourceFiles(path.join(ROOT, 'sdk', 'src')).filter((file) => !(file in total))
  if (unloaded.length > 0) console.log(`\nNot loaded by any test (not in the percentage): ${unloaded.join(', ')}`)
  if (failed.length > 0) console.log(`Test files that failed: ${failed.join(', ')}`)
  process.exit(failed.length > 0 || percent < MIN ? 1 : 0)
}

main()
