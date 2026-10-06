import { ApiError } from '../../server/errors.ts'
import { tokensMatch } from '../../server/middleware/security.ts'
import type { Route } from '../../server/router.ts'
import type { ShellOptions } from './gateway.ts'

/** The ticket route. Without a shell there is no route at all, so the panel answers 404. */
export function shellRoutes(shell: ShellOptions | undefined, maxSessions: number): readonly Route[] {
  if (!shell) return []
  return [
    {
      method: 'POST',
      pattern: /^\/api\/terminal\/ticket$/,
      handler: ({ req }) => {
        const key = req.headers['x-shell-key']
        if (typeof key !== 'string' || !tokensMatch(key, shell.key)) throw new ApiError(403, 'Forbidden')
        if (shell.manager.count() >= maxSessions) throw new ApiError(429, 'Too many open terminals')
        return { status: 200, data: { ticket: shell.tickets.issue() } }
      },
    },
  ]
}
