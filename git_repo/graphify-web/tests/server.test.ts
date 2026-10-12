import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { Server } from 'node:http'

import { createWebServer } from '../src/server.ts'

const TOKEN = 'test-token-0123456789abcdef0123456789'
let server: Server
let base = ''
let dir = ''

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'gweb-'))
  writeFileSync(
    path.join(dir, 'graph.json'),
    JSON.stringify({
      nodes: [
        { id: 'a', label: '<img src=x onerror=alert(1)>', community: 0 },
        { id: 'b', label: 'Beta', community: 0 },
        { id: 'c', label: 'Gamma', community: 1 },
      ],
      links: [
        { source: 'a', target: 'b', relation: 'calls', confidence: 'EXTRACTED' },
        { source: 'b', target: 'c', relation: 'uses', confidence: 'INFERRED' },
      ],
    }),
  )
  writeFileSync(path.join(dir, 'GRAPH_REPORT.md'), '# Rapor\n')
  server = createWebServer({ graphPath: path.join(dir, 'graph.json'), token: TOKEN })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())

const api = (p: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) => fetch(base + p, { headers })

test('API without token is 401', async () => {
  assert.equal((await api('/api/summary', {})).status, 401)
  assert.equal((await api('/api/summary', { authorization: 'Bearer wrong' })).status, 401)
})

test('non-loopback Host header is rejected', async () => {
  const res = await new Promise<number>((resolve, reject) => {
    import('node:http').then(({ request }) => {
      const req = request({ host: '127.0.0.1', port: new URL(base).port, path: '/', headers: { host: 'evil.example' } }, (r) => resolve(r.statusCode ?? 0))
      req.on('error', reject)
      req.end()
    })
  })
  assert.equal(res, 403)
})

test('summary, search, node, path', async () => {
  const summary = await (await api('/api/summary')).json()
  assert.equal(summary.nodeCount, 3)
  const found = await (await api('/api/search?q=beta')).json()
  assert.deepEqual(found.results.map((n: { id: string }) => n.id), ['b'])
  const node = await (await api('/api/node?id=b')).json()
  assert.equal(node.degree, 2)
  assert.equal((await api('/api/node?id=zzz')).status, 404)
  const p = await (await api('/api/path?from=a&to=c')).json()
  assert.deepEqual(p.nodes, ['a', 'b', 'c'])
  assert.equal((await api('/api/path?from=a')).status, 400)
})

test('graph endpoint truncates to the limit and says so', async () => {
  const full = await (await api('/api/graph')).json()
  assert.equal(full.truncated, false)
  assert.equal(full.nodes.length, 3)
  const cut = await (await api('/api/graph?limit=2')).json()
  assert.equal(cut.truncated, true)
  assert.equal(cut.nodes.length, 2)
  assert.ok(cut.edges.every((e: { source: string; target: string }) => cut.nodes.some((n: { id: string }) => n.id === e.source) && cut.nodes.some((n: { id: string }) => n.id === e.target)))
})

test('report endpoint returns the markdown next to graph.json', async () => {
  assert.match(await (await api('/api/report')).text(), /# Rapor/)
})

test('static files carry security headers, traversal is blocked, methods limited', async () => {
  const res = await fetch(base + '/')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await fetch(base + '/..%2f..%2fpackage.json')).status, 404)
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405)
  assert.equal((await fetch(base + '/nope.js')).status, 404)
})

test('parallel first requests all succeed and a relative uiDir still serves files', async () => {
  const answers = await Promise.all([api('/api/summary'), api('/api/graph'), api('/api/summary')])
  assert.deepEqual(answers.map((r) => r.status), [200, 200, 200])
  const relative = createWebServer({ graphPath: path.join(dir, 'graph.json'), token: TOKEN, uiDir: path.relative(process.cwd(), path.resolve(import.meta.dirname, '..', 'ui')) + '/' })
  await new Promise<void>((resolve) => relative.listen(0, '127.0.0.1', resolve))
  const res = await fetch(`http://127.0.0.1:${(relative.address() as AddressInfo).port}/`)
  relative.close()
  assert.equal(res.status, 200)
})
