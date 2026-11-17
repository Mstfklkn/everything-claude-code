/** How long a claim lasts without being renewed. */
export const DEFAULT_CLAIM_MS = 120_000

/** Most files one owner may hold at once. */
export const MAX_CLAIMS_PER_OWNER = 20

export type ClaimResult = { readonly ok: true } | { readonly ok: false; readonly holder: string; readonly expiresAt: number; readonly tooMany?: true }

export interface Claim {
  readonly path: string
  readonly owner: string
  readonly expiresAt: number
}

/** Who may change which file: one agent holds a file at a time, and a claim ends by itself so a stuck agent cannot block others. */
export interface FileLocks {
  /** Takes the file, or renews the claim when the owner already holds it. */
  claim(path: string, owner: string): ClaimResult
  /** Frees the file. False when `owner` does not hold it. */
  release(path: string, owner: string): boolean
  /** The live claims, oldest first. */
  list(): readonly Claim[]
}

export interface LocksOptions {
  readonly now?: () => number
  readonly ttlMs?: number
  readonly maxPerOwner?: number
}

export function createLocks(options: LocksOptions = {}): FileLocks {
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? DEFAULT_CLAIM_MS
  const maxPerOwner = options.maxPerOwner ?? MAX_CLAIMS_PER_OWNER
  // Bookkeeping only: replaced, never edited.
  let claims: readonly Claim[] = []
  const live = (): readonly Claim[] => claims.filter((claim) => claim.expiresAt > now())

  return {
    claim(path, owner) {
      const current = live()
      const held = current.find((claim) => claim.path === path)
      if (held && held.owner !== owner) return { ok: false, holder: held.owner, expiresAt: held.expiresAt }
      if (!held && current.filter((claim) => claim.owner === owner).length >= maxPerOwner) return { ok: false, holder: owner, expiresAt: now(), tooMany: true }
      claims = [...current.filter((claim) => claim.path !== path), { path, owner, expiresAt: now() + ttlMs }]
      return { ok: true }
    },
    release(path, owner) {
      const current = live()
      if (!current.some((claim) => claim.path === path && claim.owner === owner)) return false
      claims = current.filter((claim) => claim.path !== path)
      return true
    },
    list: live,
  }
}
