import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import type { LogFn } from '../../lib/logger.ts'
import { ApiError } from '../../server/errors.ts'
import { getValue, parseEnv, removeValue, serializeEnv, setValue, type EnvLine } from './env-file.ts'
import { SETTINGS, type Service, type SettingDef } from './schema.ts'

export interface SettingView {
  readonly key: string
  readonly label: string
  readonly description: string
  readonly secret: boolean
  readonly generatable: boolean
  readonly placeholder?: string
  readonly isSet: boolean
  /** Present for non-secret settings only. */
  readonly value?: string
  readonly restarts: readonly Service[]
}

export interface SettingsSnapshot {
  readonly settings: readonly SettingView[]
  readonly fileExists: boolean
  readonly backupExists: boolean
  /** True or false when git said so, undefined when git could not be asked. */
  readonly ignoredByGit: boolean | undefined
}

export interface WriteResult {
  readonly changed: readonly { readonly key: string; readonly action: 'set' | 'generated' | 'removed' }[]
  readonly restart: readonly Service[]
}

export interface SettingsStore {
  read(): Promise<SettingsSnapshot>
  /** Applies a validated set of changes to the env file. Throws ApiError and leaves the file alone on any problem. */
  write(changes: unknown): Promise<WriteResult>
  /** A saved non-secret value, for internal use. */
  value(key: string): Promise<string | undefined>
}

export interface SettingsStoreOptions {
  readonly envPath: string
  readonly isIgnored?: () => Promise<boolean | undefined>
  readonly generate?: () => string
  /** More editable entries than the fixed ones, asked for on every call (for example the keys of connectors). Keys already known are ignored. */
  readonly extra?: () => readonly SettingDef[]
  readonly log: LogFn
}

type Change = { readonly def: SettingDef; readonly action: 'set'; readonly value: string } | { readonly def: SettingDef; readonly action: 'generated' } | { readonly def: SettingDef; readonly action: 'removed' }

const bad = (message: string): never => {
  throw new ApiError(400, message)
}

function parseChanges(input: unknown, generate: () => string, defs: readonly SettingDef[]): readonly (Change & { readonly value?: string })[] {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return bad('Değişiklikler bir nesne olmalı.')
  const entries = Object.entries(input)
  if (entries.length === 0 || entries.length > defs.length) return bad('En az bir değişiklik gerekli.')

  return entries.map(([key, raw]) => {
    const def = defs.find((s) => s.key === key)
    if (!def) return bad(`Bilinmeyen ayar: ${key}`)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return bad(`${key}: geçersiz değişiklik.`)
    const { set, generate: gen, remove, ...rest } = raw as Record<string, unknown>
    const actions = [set !== undefined, gen === true, remove === true].filter(Boolean).length
    if (actions !== 1 || Object.keys(rest).length > 0) return bad(`${key}: tam olarak bir işlem verilmeli (set, generate veya remove).`)
    if (remove === true) return { def, action: 'removed' as const }
    if (gen === true) return def.generatable ? { def, action: 'generated' as const, value: generate() } : bad(`${key}: otomatik üretilemez.`)
    if (typeof set !== 'string') return bad(`${key}: değer metin olmalı.`)
    const error = def.validate(set)
    return error ? bad(`${key}: ${error}`) : { def, action: 'set' as const, value: set }
  })
}

function applyChanges(lines: readonly EnvLine[], changes: readonly (Change & { readonly value?: string })[]): readonly EnvLine[] {
  return changes.reduce((acc, change) => (change.action === 'removed' ? removeValue(acc, change.def.key) : setValue(acc, change.def.key, change.value as string)), lines)
}

/** Reads and edits the settings of one env file. Secrets never leave this module. */
export function createSettingsStore({ envPath, isIgnored, generate = () => randomBytes(24).toString('hex'), extra, log }: SettingsStoreOptions): SettingsStore {
  const definitions = (): readonly SettingDef[] => {
    const extras = (extra?.() ?? []).filter((def) => !SETTINGS.some((fixed) => fixed.key === def.key))
    return [...SETTINGS, ...extras.filter((def, index) => extras.findIndex((other) => other.key === def.key) === index)]
  }
  const dir = path.dirname(envPath)
  const backupPath = path.join(dir, `${path.basename(envPath)}.bak`)

  const readLines = (): readonly EnvLine[] => {
    try {
      return parseEnv(fs.readFileSync(envPath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  function assertPlainFile(): void {
    try {
      if (fs.lstatSync(envPath).isSymbolicLink()) throw new ApiError(422, 'Ayar dosyası bir sembolik bağ; güvenlik için üzerine yazılmaz.')
    } catch (error) {
      if (error instanceof ApiError) throw error
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  function writeAtomically(text: string): void {
    const temp = path.join(dir, `.${path.basename(envPath)}.${process.pid}.tmp`)
    try {
      fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, envPath)
      fs.chmodSync(envPath, 0o600)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }

  return {
    async read() {
      const lines = readLines()
      const settings = definitions().map((def): SettingView => {
        const value = getValue(lines, def.key)
        const isSet = value !== undefined && value !== ''
        return {
          key: def.key,
          label: def.label,
          description: def.description,
          secret: def.secret,
          generatable: def.generatable,
          ...(def.placeholder && { placeholder: def.placeholder }),
          isSet,
          ...(!def.secret && isSet && { value }),
          restarts: def.restarts,
        }
      })
      return {
        settings,
        fileExists: fs.existsSync(envPath),
        backupExists: fs.existsSync(backupPath),
        ignoredByGit: await (isIgnored?.() ?? Promise.resolve(undefined)).catch(() => undefined),
      }
    },

    async write(input) {
      const changes = parseChanges(input, generate, definitions())
      assertPlainFile()
      const current = readLines()
      const text = serializeEnv(applyChanges(current, changes))

      if (fs.existsSync(envPath)) {
        // A symlink planted at the backup path is removed, so the copy of .env never lands on its target.
        if (fs.lstatSync(backupPath, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(backupPath)
        fs.writeFileSync(backupPath, fs.readFileSync(envPath), { mode: 0o600 })
        fs.chmodSync(backupPath, 0o600)
      }
      writeAtomically(text)

      // Names and actions only: values, and above all secrets, are never logged.
      log('info', 'settings changed', { changes: changes.map((c) => `${c.def.key}:${c.action}`) })
      return {
        changed: changes.map((c) => ({ key: c.def.key, action: c.action })),
        restart: [...new Set(changes.flatMap((c) => c.def.restarts))],
      }
    },

    async value(key) {
      const value = getValue(readLines(), key)
      const def = definitions().find((s) => s.key === key)
      return def && !def.secret && value ? value : undefined
    },
  }
}
