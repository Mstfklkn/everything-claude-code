import { randomBytes } from 'node:crypto'

import { tokensMatch } from '../../server/middleware/security.ts'

export type Role = 'user' | 'superuser'

export interface Account {
  readonly username: Role
  readonly password: string
}

const randomPassword = (): string => randomBytes(9).toString('base64url')

export interface LoadedAccounts {
  readonly accounts: readonly Account[]
  /** The accounts whose password was made up for this start (none was set in the environment). */
  readonly generated: readonly Account[]
}

/**
 * The two fixed accounts. A password comes from MANAGE_USER_PASSWORD or MANAGE_SUPERUSER_PASSWORD; without one, a random
 * password is made for this start (and has to be shown to the person who starts the panel). There is no password
 * that is known in advance: anyone on this machine can reach the sign-in.
 */
export function loadAccounts(env: NodeJS.ProcessEnv = process.env, generate: () => string = randomPassword): LoadedAccounts {
  const accounts = ([['user', env.MANAGE_USER_PASSWORD], ['superuser', env.MANAGE_SUPERUSER_PASSWORD]] as const).map(([username, set]) => ({ username, password: set || generate(), fromEnv: Boolean(set) }))
  return { accounts: accounts.map(({ username, password }) => ({ username, password })), generated: accounts.filter((a) => !a.fromEnv).map(({ username, password }) => ({ username, password })) }
}

/** The role of the account whose name and password both match, or undefined. Every account is compared so the time does not reveal which name exists. */
export function authenticate(accounts: readonly Account[], username: unknown, password: unknown): Role | undefined {
  if (typeof username !== 'string' || typeof password !== 'string') return undefined
  const matches = accounts.map((account) => {
    const nameOk = tokensMatch(account.username, username)
    const passwordOk = tokensMatch(account.password, password)
    return nameOk && passwordOk ? account.username : undefined
  })
  return matches.find((role) => role !== undefined)
}
