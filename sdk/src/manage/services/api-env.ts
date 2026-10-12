import { isLoopbackUrl } from '../../client/client.ts'
import { SETTINGS } from '../settings/schema.ts'

/**
 * The environment for a process the panel starts. The editable settings are left out on purpose:
 * `--env-file` never overrides a variable that is already set, so a stale copy inherited from the
 * panel would hide a new value in `.env`. Every `*_API_KEY` is left out too (connector keys are editable settings, and
 * a process like the package updater has no use for them).
 */
export function childEnvironment(env: Readonly<Record<string, string | undefined>>): NodeJS.ProcessEnv {
  const managed = SETTINGS.map((setting) => setting.key)
  return Object.fromEntries(Object.entries(env).filter(([key, value]) => value !== undefined && !managed.includes(key) && !key.endsWith('_API_KEY')))
}

const DEFAULT_API_PORT = '8787'

/**
 * Where the agent API is expected to listen. A hand-edited `.env` could name any address; the panel only
 * ever talks to this machine, so anything else is ignored in favour of the port on 127.0.0.1.
 */
export function apiUrl({ url, port }: { readonly url?: string; readonly port?: string }): string {
  if (url && isLoopbackUrl(url)) return url.replace(/\/+$/, '')
  return `http://127.0.0.1:${port && /^\d{1,5}$/.test(port) ? port : DEFAULT_API_PORT}`
}
