import { isLoopbackUrl } from '../../client/client.ts'

export type Service = 'api' | 'panel' | 'mcp'

export interface SettingDef {
  readonly key: string
  readonly label: string
  readonly description: string
  /** Secrets are write-only: they never reach the browser, not even masked. */
  readonly secret: boolean
  readonly generatable: boolean
  readonly placeholder?: string
  /** Services that must be restarted for a new value to take effect. */
  readonly restarts: readonly Service[]
  /** An error message in Turkish, or undefined when the value is fine. */
  validate(value: string): string | undefined
}

const SECRET_CHARS = /^[A-Za-z0-9._~+/=-]+$/

function port(value: string): string | undefined {
  if (!/^\d+$/.test(value)) return 'Port yalnızca rakamlardan oluşmalı.'
  const number = Number(value)
  if (number < 1024 || number > 65535) return 'Port 1024 ile 65535 arasında olmalı.'
  return undefined
}

function limit(min: number, max: number) {
  return (value: string): string | undefined =>
    /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max ? undefined : `${min} ile ${max} arasında bir tam sayı olmalı.`
}

export function secret(min: number, max: number) {
  return (value: string): string | undefined => {
    if (value.length < min) return `En az ${min} karakter olmalı.`
    if (value.length > max) return `En fazla ${max} karakter olabilir.`
    return SECRET_CHARS.test(value) ? undefined : 'Yalnızca harf, rakam ve . _ ~ + / = - karakterleri kullanılabilir (boşluk, tırnak ve satır sonu olmadan).'
  }
}

function localUrl(value: string): string | undefined {
  if (value.length > 200 || /[\s"'\\]/.test(value)) return 'Adres boşluk veya tırnak içeremez.'
  if (!isLoopbackUrl(value)) return 'Adres bu bilgisayarı göstermeli (http://127.0.0.1:PORT veya http://localhost:PORT).'
  const url = new URL(value)
  return url.username || url.password ? 'Adres kullanıcı adı veya parola içeremez.' : undefined
}

/** The settings of `.env` that the panel may edit. Anything else in the file is left alone. */
export const SETTINGS: readonly SettingDef[] = [
  {
    key: 'AGENT_API_TOKEN',
    label: 'Ajan API anahtarı',
    description: 'Yerel ajan API\'sine, panele ve MCP köprüsüne kimlik doğrulama için kullanılır. En az 32 karakter.',
    secret: true,
    generatable: true,
    restarts: ['api', 'panel', 'mcp'],
    validate: (value) => secret(32, 200)(value),
  },
  {
    key: 'AGENT_API_PORT',
    label: 'Ajan API portu',
    description: 'Ajan API\'sinin dinlediği port (her zaman 127.0.0.1).',
    secret: false,
    generatable: false,
    placeholder: '8787',
    restarts: ['api'],
    validate: port,
  },
  {
    key: 'AGENT_MAX_CONCURRENT',
    label: 'Eşzamanlı ajan koşusu',
    description: 'Aynı anda çalışabilecek koşu sayısı (orkestratör ajanlar yardımcı sayısı kadar yer tutar). Her koşu model kullanımı harcar.',
    secret: false,
    generatable: false,
    placeholder: '2',
    restarts: ['api'],
    validate: limit(1, 8),
  },
  {
    key: 'AGENT_MAX_QUEUED',
    label: 'Bekleme kuyruğu',
    description: 'Kapasite doluyken sırada bekleyebilecek koşu sayısı. 0 ise fazlası hemen reddedilir.',
    secret: false,
    generatable: false,
    placeholder: '20',
    restarts: ['api'],
    validate: limit(0, 100),
  },
  {
    key: 'AGENT_MAX_BATCH_USD',
    label: 'Toplu iş maliyet tavanı',
    description: 'Tek bir toplu işin en kötü durum maliyeti (koşuların bütçe tavanlarının toplamı, USD). Aşan istek baştan reddedilir.',
    secret: false,
    generatable: false,
    placeholder: '8',
    restarts: ['api'],
    validate: limit(1, 100),
  },
  {
    key: 'AGENT_API_URL',
    label: 'Ajan API adresi',
    description: 'Panelin, istemcinin ve MCP köprüsünün bağlandığı adres. Yalnızca bu bilgisayar olabilir.',
    secret: false,
    generatable: false,
    placeholder: 'http://127.0.0.1:8787',
    restarts: ['panel', 'mcp'],
    validate: localUrl,
  },
  {
    key: 'MANAGE_PORT',
    label: 'Panel portu',
    description: 'Bu yönetim panelinin portu (her zaman 127.0.0.1).',
    secret: false,
    generatable: false,
    placeholder: '8788',
    restarts: ['panel'],
    validate: port,
  },
  {
    key: 'ANTHROPIC_API_KEY',
    label: 'Anthropic API anahtarı',
    description: 'İsteğe bağlı. Boşsa Claude Code oturumunuz kullanılır.',
    secret: true,
    generatable: false,
    restarts: ['api'],
    validate: (value) => secret(20, 300)(value),
  },
]
