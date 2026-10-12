import type { Account } from './auth/accounts.ts'

export interface StartupNotice {
  readonly address: string
  /** Accounts whose password was made up for this start: shown once, here. */
  readonly generated: readonly Account[]
  /** The most one AI request may spend, in USD, when the AI features are on. */
  readonly aiCostUsd?: number
  readonly configEdit: boolean
  readonly graphify: boolean
  /** The worst case of a team run, in USD, when team runs are on. */
  readonly teamsCostUsd?: number
  readonly install: boolean
  /** The page may ask Anthropic for the list of models (--allow-models-sync). */
  readonly modelsSync?: boolean
  readonly shell: boolean
}

/** What the person who starts the panel reads in the terminal: where to go, the passwords made up for this start, and each risky feature that is on. */
export function startupNotice(notice: StartupNotice): string {
  const lines: string[] = [
    `\nOpen this address in your browser and sign in:\n  ${notice.address}\n`,
    // A password made up for this start is valid until the panel stops. To fix one, set MANAGE_USER_PASSWORD / MANAGE_SUPERUSER_PASSWORD.
    ...notice.generated.map((account) => `  ${account.username.padEnd(10)} password (this start only): ${account.password}`),
    `${notice.generated.length > 0 ? '\n' : ''}  user can read and edit resources and run agents; superuser can also change settings, control processes and use the shell.\n`,
  ]
  const features: ReadonlyArray<readonly [boolean, string]> = [
    [notice.aiCostUsd !== undefined, `AI ON (--allow-ai): the page may ask a model to draft or rewrite agents, skills and commands. Each request spends model usage (at most ${notice.aiCostUsd} USD each: a draft and one repair).`],
    [notice.configEdit, 'CONFIG EDITING ON (--allow-config-edit): the page may change hooks/hooks.json and mcp-configs/mcp-servers.json. Hook commands can only be chosen from scripts/hooks/; MCP values must be placeholders.'],
    [notice.graphify, 'GRAPHIFY ON (--allow-graphify): the page may run `graphify update` on a folder of this repository (code only: no model, no network, no keys passed). Output goes to git_repo/graphify-out-<name>.'],
    [notice.teamsCostUsd !== undefined, `TEAMS ON (--allow-teams): the page may plan and run teams. Each run spends model usage (worst case ${notice.teamsCostUsd} USD, TEAM_MAX_COST_USD) and agents run read-only.`],
    [notice.modelsSync === true, 'MODEL SYNC ON (--allow-models-sync): the page may ask api.anthropic.com for the list of models, with your ANTHROPIC_API_KEY. It only suggests; nothing is added by itself.'],
    [notice.install, 'PACKAGE UPDATES ON (--allow-install): the page may run npm update for packages in package.json.'],
    [notice.shell, 'SHELL ON: whoever signs in as superuser can run commands as you on this Mac (sandboxed: direct sudo/su are blocked, which makes reaching root harder, not impossible).\nKeep the superuser password private and stop the panel when you are done.'],
  ]
  return `${[...lines, ...features.filter(([on]) => on).map(([, text]) => `${text}\n`)].join('\n')}\n`
}
