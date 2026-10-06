import fs from 'node:fs'
import path from 'node:path'

import type { Exec } from '../exec.ts'
import { PURPOSES } from './purposes.ts'

export interface DepInfo {
  readonly name: string
  readonly range: string
  readonly installed?: string
  readonly kind: 'runtime' | 'dev'
  readonly purpose?: string
}

export interface AuditSummary {
  readonly info: number
  readonly low: number
  readonly moderate: number
  readonly high: number
  readonly critical: number
  readonly total: number
}

export interface CheckResult {
  readonly checkedAt: string
  readonly outdated: Readonly<Record<string, { readonly current?: string; readonly wanted: string; readonly latest: string }>>
  readonly audit?: AuditSummary
  /** Why part of the check could not be done (for example no network). */
  readonly problems: readonly string[]
}

export interface DepsService {
  list(): readonly DepInfo[]
  /** Asks the npm registry about newer versions and known vulnerabilities. Changes nothing. */
  check(): Promise<CheckResult>
  lastCheck(): CheckResult | undefined
  /** True for names that are declared in package.json: the only packages the panel may update. */
  isDeclared(name: string): boolean
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

function parseAudit(stdout: string): AuditSummary | undefined {
  try {
    const counts = (JSON.parse(stdout) as { metadata?: { vulnerabilities?: Partial<AuditSummary> } }).metadata?.vulnerabilities
    if (!counts) return undefined
    const pick = (key: keyof AuditSummary): number => Number(counts[key] ?? 0)
    return { info: pick('info'), low: pick('low'), moderate: pick('moderate'), high: pick('high'), critical: pick('critical'), total: pick('total') }
  } catch {
    return undefined
  }
}

/** Reads package.json and node_modules, and asks npm (read-only) about updates and vulnerabilities. */
export function createDepsService(root: string, exec: Exec, now: () => Date = () => new Date()): DepsService {
  let last: CheckResult | undefined
  let inflight: Promise<CheckResult> | undefined
  const manifest = () => readJson<{ dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>(path.join(root, 'package.json')) ?? {}

  const list = (): readonly DepInfo[] => {
    const { dependencies = {}, devDependencies = {} } = manifest()
    const row = (name: string, range: string, kind: DepInfo['kind']): DepInfo => ({
      name,
      range,
      kind,
      installed: readJson<{ version?: string }>(path.join(root, 'node_modules', name, 'package.json'))?.version,
      purpose: PURPOSES[name],
    })
    return [
      ...Object.entries(dependencies).map(([name, range]) => row(name, range, 'runtime')),
      ...Object.entries(devDependencies).map(([name, range]) => row(name, range, 'dev')),
    ].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'runtime' ? -1 : 1))
  }

  async function runCheck(): Promise<CheckResult> {
    const problems: string[] = []
    const run = async (label: string, args: readonly string[]) => {
      try {
        return await exec('npm', args, { cwd: root, timeoutMs: 90_000 })
      } catch (error) {
        problems.push(`${label}: ${error instanceof Error ? error.message.split('\n')[0] : 'çalıştırılamadı'}`)
        return undefined
      }
    }
    const outdated = await run('npm outdated', ['outdated', '--json'])
    const audit = await run('npm audit', ['audit', '--json'])

    let table: CheckResult['outdated'] = {}
    if (outdated) {
      try {
        table = outdated.stdout.trim() ? (JSON.parse(outdated.stdout) as CheckResult['outdated']) : {}
      } catch {
        problems.push('npm outdated: çıktı okunamadı')
      }
    }
    const summary = audit ? parseAudit(audit.stdout) : undefined
    if (audit && !summary) problems.push('npm audit: çıktı okunamadı (ağ erişimi olmayabilir)')

    last = { checkedAt: now().toISOString(), outdated: table, audit: summary, problems }
    return last
  }

  return {
    list,
    lastCheck: () => last,
    isDeclared: (name) => list().some((dep) => dep.name === name),
    // Concurrent calls share one run, so repeated clicks cannot pile up npm processes.
    check() {
      inflight ??= runCheck().finally(() => {
        inflight = undefined
      })
      return inflight
    },
  }
}
