import { secret, type SettingDef } from '../manage/settings/schema.ts'

/** One editable `.env` entry per connector key, so the panel can store it write-only like the other secrets. */
export function connectorSettings(connectors: readonly { readonly name: string; readonly description: string; readonly keyEnv: string }[]): readonly SettingDef[] {
  return connectors.map((connector): SettingDef => ({
    key: connector.keyEnv,
    label: `${connector.name} anahtarı`,
    description: `Dış servis "${connector.name}" için API anahtarı. ${connector.description}`,
    secret: true,
    generatable: false,
    restarts: ['api'],
    validate: (value) => secret(16, 300)(value),
  }))
}
