import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { ApiError } from '../../server/errors.ts'

export const etagOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

export const CONTROL = /[\u0000-\u001f\u007f]/

/** Reads a project file the panel manages. A missing or unreadable file is a clear 404, never a stack trace. */
export function readManaged(file: string): string {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('not a regular file')
    return fs.readFileSync(file, 'utf8')
  } catch {
    throw new ApiError(404, `${path.basename(file)} was not found`)
  }
}

/** Replaces a file atomically, never through a symlink. */
export function writeManaged(file: string, content: string): void {
  if (fs.lstatSync(file).isSymbolicLink()) throw new ApiError(422, `Refusing to write through a symlink: ${path.basename(file)}`)
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
  try {
    fs.writeFileSync(temp, content, { flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A single-line optional text, or an error. */
export function optionalLine(value: unknown, label: string, max: number, errors: string[]): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || CONTROL.test(value) || value.length > max) {
    errors.push(`${label} must be a single line of at most ${max} characters`)
    return undefined
  }
  return value.trim() || undefined
}

export type Built = { readonly ok: true; readonly content: string } | { readonly ok: false; readonly errors: readonly string[] }
