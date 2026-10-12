import type { ModelCatalog } from '../config/model-catalog.ts'
import { FULL_MODEL_ID } from '../generator/spec.ts'
import type { LogFn } from '../lib/logger.ts'
import { ApiError } from '../server/errors.ts'
import { EgressError, type Requester } from './egress.ts'

const HOST = 'api.anthropic.com'
const MIN_GAP_MS = 10_000
const MAX_SUGGESTIONS = 50
const MAX_BYTES = 500_000

export interface ModelSuggestion {
  readonly id: string
  readonly label: string
}

export interface ModelSync {
  /** Asks Anthropic which models exist and returns the ones the catalog does not know. It adds nothing by itself. */
  suggest(): Promise<readonly ModelSuggestion[]>
}

export interface ModelSyncOptions {
  readonly requester: Requester
  /** Where ANTHROPIC_API_KEY is read from, at call time. */
  readonly env: () => Readonly<Record<string, string | undefined>>
  readonly catalog: Pick<ModelCatalog, 'has'>
  readonly now?: () => number
  readonly log?: LogFn
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * One read-only request to the model list of Anthropic (the only host it may reach). The answer is checked entry by
 * entry; the person decides what to add. The key goes into one header and into nothing else.
 */
export function createModelSync(options: ModelSyncOptions): ModelSync {
  const now = options.now ?? Date.now
  const log: LogFn = options.log ?? (() => {})
  let lastAt = Number.NEGATIVE_INFINITY

  return {
    async suggest() {
      const key = options.env().ANTHROPIC_API_KEY
      if (!key) throw new ApiError(503, 'ANTHROPIC_API_KEY ayarlı değil. Model listesini sorgulamak için Ayarlar sayfasından girin.')
      if (now() - lastAt < MIN_GAP_MS) throw new ApiError(429, 'Model listesi az önce sorgulandı; birkaç saniye bekleyin.')
      lastAt = now()

      let response
      try {
        response = await options.requester({
          host: HOST,
          method: 'GET',
          path: '/v1/models?limit=100',
          headers: { accept: 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': key, 'user-agent': 'local-agents-panel' },
          timeoutMs: 15_000,
          maxBytes: MAX_BYTES,
        })
      } catch (error) {
        log('warn', 'model list request failed', { kind: error instanceof EgressError ? error.kind : 'failed' })
        throw new ApiError(503, 'Model listesine ulaşılamadı.')
      }
      log('info', 'model list requested', { status: response.status })
      if (response.status === 401 || response.status === 403) throw new ApiError(502, 'Anthropic anahtarı kabul etmedi.')
      if (response.status < 200 || response.status >= 300) throw new ApiError(502, `Anthropic ${response.status} durumuyla yanıt verdi.`)
      let parsed: unknown
      try {
        parsed = JSON.parse(response.body)
      } catch {
        throw new ApiError(502, 'Anthropic yanıtı okunamadı.')
      }
      const data = isRecord(parsed) && Array.isArray(parsed.data) ? parsed.data : []
      const seen = new Set<string>()
      return data.flatMap((entry): ModelSuggestion[] => {
        if (!isRecord(entry) || typeof entry.id !== 'string' || !FULL_MODEL_ID.test(entry.id) || seen.has(entry.id) || options.catalog.has(entry.id)) return []
        seen.add(entry.id)
        const label = typeof entry.display_name === 'string' ? entry.display_name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 60) : ''
        return [{ id: entry.id, label: label || entry.id }]
      }).slice(0, MAX_SUGGESTIONS)
    },
  }
}
