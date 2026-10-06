import type { SettingsSnapshot } from '../settings/store.ts'
import type { ApiServiceStatus } from '../services/api-service.ts'
import type { PluginStatus, RepoStatus } from '../services/repo-status.ts'

export interface Alert {
  readonly id: string
  readonly level: 'error' | 'warning' | 'info'
  readonly message: string
  /** Page that fixes it. */
  readonly link: string
}

export interface OverviewInput {
  readonly settings: SettingsSnapshot
  readonly api: ApiServiceStatus
  readonly plugin: PluginStatus
  readonly repo: RepoStatus
}

/** Things worth the user's attention on the overview page, most serious first. */
export function computeAlerts({ settings, api, plugin }: OverviewInput): readonly Alert[] {
  const token = settings.settings.find((s) => s.key === 'AGENT_API_TOKEN')
  const alerts: Alert[] = [
    ...(settings.ignoredByGit === false
      ? [{ id: 'env-not-ignored', level: 'error' as const, message: '.env dosyası git tarafından yok sayılmıyor; anahtarlarınız yanlışlıkla commit edilebilir.', link: '#/ayarlar' }]
      : []),
    ...(!token?.isSet
      ? [{ id: 'no-token', level: 'warning' as const, message: 'Ajan API anahtarı (AGENT_API_TOKEN) ayarlı değil; ajan API\'si başlamaz.', link: '#/ayarlar' }]
      : []),
    ...(!api.healthy
      ? [{ id: 'api-down', level: 'info' as const, message: 'Ajan API\'si çalışmıyor; ajan çalıştırmak için başlatın.', link: '#/baglantilar' }]
      : []),
    ...(plugin.installed && plugin.outdated
      ? [{ id: 'plugin-outdated', level: 'info' as const, message: 'Claude Code eklenti kopyası bu depodan eski; diğer oturumlar yeni öğeleri görmez.', link: '#/baglantilar' }]
      : []),
  ]
  return alerts
}
