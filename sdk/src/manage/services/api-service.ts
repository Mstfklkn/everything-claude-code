import { ApiError } from '../../server/errors.ts'
import type { ProcessManager, ProcessStatus } from './process-manager.ts'

export interface ApiServiceStatus {
  readonly url: string
  /** The API answered its health check. */
  readonly healthy: boolean
  readonly process: ProcessStatus
  /** The API process was started by this panel, so the panel may stop it. */
  readonly managed: boolean
  /** The API answers but was started elsewhere; the panel will not touch it. */
  readonly external: boolean
}

export interface ApiService {
  status(): Promise<ApiServiceStatus>
  start(): Promise<ApiServiceStatus>
  stop(): Promise<ApiServiceStatus>
  restart(): Promise<ApiServiceStatus>
  logs(): readonly string[]
  shutdown(): void
}

export interface ApiServiceOptions {
  readonly manager: ProcessManager
  /** The address the API listens on (saved setting), read on every call. */
  readonly url: () => Promise<string>
  readonly healthy: (url: string) => Promise<boolean>
  readonly startupMs?: number
  readonly pollMs?: number
}

/** Starts, stops and watches the local agent API. It never stops a process it did not start. */
export function createApiService({ manager, url, healthy, startupMs = 10_000, pollMs = 200 }: ApiServiceOptions): ApiService {
  async function status(): Promise<ApiServiceStatus> {
    const address = await url()
    const isHealthy = await healthy(address).catch(() => false)
    const process = manager.status()
    const managed = process.state === 'running'
    return { url: address, healthy: isHealthy, process, managed, external: isHealthy && !managed }
  }

  async function waitUntilReady(): Promise<void> {
    const address = await url()
    for (let waited = 0; waited < startupMs; waited += pollMs) {
      if (manager.status().state !== 'running') return
      if (await healthy(address).catch(() => false)) return
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
  }

  async function start(): Promise<ApiServiceStatus> {
    const current = await status()
    if (current.managed) throw new ApiError(409, 'Ajan API\'si zaten çalışıyor.')
    if (current.external) throw new ApiError(409, 'Ajan API\'si zaten çalışıyor ama panel dışında başlatılmış; onu başlatan terminalden durdurun.')
    manager.start()
    await waitUntilReady()
    return status()
  }

  async function stop(): Promise<ApiServiceStatus> {
    const current = await status()
    if (current.external) throw new ApiError(409, 'Bu API panel dışında başlatılmış; panel yalnızca kendi başlattığını durdurur.')
    if (!current.managed) throw new ApiError(409, 'Panelin başlattığı bir ajan API\'si çalışmıyor.')
    await manager.stop()
    return status()
  }

  return {
    status,
    start,
    stop,
    restart: async () => {
      if ((await status()).managed) await manager.stop()
      return start()
    },
    logs: () => manager.logs(),
    shutdown: () => manager.shutdown(),
  }
}
