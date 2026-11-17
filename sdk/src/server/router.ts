import type { IncomingMessage, ServerResponse } from 'node:http'

export interface RouteContext {
  readonly req: IncomingMessage
  readonly res: ServerResponse
  readonly params: Readonly<Record<string, string>>
  readonly readBody: () => Promise<unknown>
}

/** A handler either returns a JSON result or takes over the response itself. */
export type RouteResult = { readonly status: number; readonly data: unknown } | 'handled'

export interface Route {
  readonly method: string
  readonly pattern: RegExp
  /** Public routes skip bearer-token auth. */
  readonly public?: boolean
  readonly handler: (ctx: RouteContext) => RouteResult | Promise<RouteResult>
}

export type RouteMatch =
  | { readonly kind: 'found'; readonly route: Route; readonly params: Record<string, string> }
  | { readonly kind: 'method-not-allowed' }
  | { readonly kind: 'not-found' }

/** Finds the route for a method and path, distinguishing 404 from 405. */
export function matchRoute(routes: readonly Route[], method: string, pathname: string): RouteMatch {
  const pathMatches = routes
    .map((route) => ({ route, match: pathname.match(route.pattern) }))
    .filter((entry) => entry.match !== null)

  if (pathMatches.length === 0) return { kind: 'not-found' }

  const hit = pathMatches.find((entry) => entry.route.method === method)
  if (!hit) return { kind: 'method-not-allowed' }

  return { kind: 'found', route: hit.route, params: { ...hit.match!.groups } }
}
