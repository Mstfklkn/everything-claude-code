import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import type { RequestListener } from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'

import { createHttpsRequester, EgressError, guardedLookup, isAllowedHost, isPublicAddress } from '../src/connectors/egress.ts'

test('public hosts are accepted, anything that could mean this machine or a network address is not', () => {
  for (const host of ['api.perplexity.ai', 'api.anthropic.com', 'a-b.example.co.uk']) assert.equal(isAllowedHost(host), true, host)
  for (const host of ['localhost', '127.0.0.1', '10.0.0.1', '[::1]', '::1', 'api.perplexity.ai:443', 'user@api.example.com', 'API.EXAMPLE.COM', 'example', 'a.local', 'x.internal', 'x.localhost', 'a..b.com', '-a.example.com', 'a.example.com/path', '', '1.2.3.4', '0x7f.1', '2130706433', 'exa mple.com']) assert.equal(isAllowedHost(host), false, host)
})

test('only addresses on the public internet count as public', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address)
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::1', '2001:db8::1', 'not-an-ip', '']) assert.equal(isPublicAddress(address), false, address)
  assert.equal(isPublicAddress('172.32.0.1'), true)
  assert.equal(isPublicAddress('::ffff:8.8.8.8'), true)
})

test('the guarded lookup fails when any answer is private, so a rebinding name cannot reach this machine', async () => {
  const answer = (...addresses: string[]) => guardedLookup((_host, _options, callback) => callback(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))))
  const run = (lookup: ReturnType<typeof answer>, all = false) => new Promise<{ error: NodeJS.ErrnoException | null; address?: unknown }>((resolve) => lookup('x.example.com', { all }, (error, address) => resolve({ error, address })))
  assert.equal((await run(answer('8.8.8.8'))).address, '8.8.8.8')
  assert.equal((await run(answer('8.8.8.8', '1.1.1.1'), true)).error, null)
  assert.equal((await run(answer('8.8.8.8', '127.0.0.1'))).error?.code, 'EREFUSED')
  assert.equal((await run(answer('169.254.169.254'))).error?.code, 'EREFUSED')
  assert.equal((await run(answer())).error?.code, 'EREFUSED')
})

test('a private-only name is refused before any connection', async () => {
  const requester = createHttpsRequester({ lookup: guardedLookup((_h, _o, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }])) })
  await assert.rejects(requester({ host: 'x.example.com', method: 'GET', path: '/', headers: {}, timeoutMs: 2000, maxBytes: 1000 }), (error: unknown) => error instanceof EgressError && error.kind === 'refused')
  await assert.rejects(requester({ host: '127.0.0.1', method: 'GET', path: '/', headers: {}, timeoutMs: 2000, maxBytes: 1000 }), (error: unknown) => error instanceof EgressError && error.kind === 'refused')
})

// A real local TLS server with a throw-away certificate, reached through a lookup that points at it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-'))
const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=api.example.com', '-addext', 'subjectAltName=DNS:api.example.com'], { encoding: 'utf8' })
const hasTls = made.status === 0
const servers: https.Server[] = []
after(() => servers.forEach((server) => server.close()))

async function serve(handler: RequestListener) {
  const server = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, handler)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return createHttpsRequester({ ca: fs.readFileSync(path.join(dir, 'c.pem'), 'utf8'), port: (server.address() as AddressInfo).port, lookup: toLoopback })
}

/** A lookup that points every name at this machine, in the shape Node asks for (one address, or a list with all: true). */
const toLoopback: NonNullable<Parameters<typeof createHttpsRequester>[0]>['lookup'] = (_host, options, callback) => (options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4))

const base = { host: 'api.example.com', method: 'GET' as const, path: '/', headers: {}, timeoutMs: 2000, maxBytes: 1000 }

test('the real requester sends the request as described and returns status and body', { skip: !hasTls }, async () => {
  const seen: { method?: string; url?: string; auth?: string; host?: string; body: string }[] = []
  const requester = await serve((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, host: req.headers.host, body })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
  })
  const answer = await requester({ ...base, method: 'POST', path: '/v1/x?a=1', headers: { authorization: 'Bearer k', 'content-type': 'application/json' }, body: '{"q":1}' })
  assert.deepEqual(answer, { status: 200, body: '{"ok":true}' })
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].url, '/v1/x?a=1')
  assert.equal(seen[0].auth, 'Bearer k')
  assert.equal(seen[0].body, '{"q":1}')
  assert.match(seen[0].host ?? '', /^api\.example\.com/)
})

test('a redirect is not followed', { skip: !hasTls }, async () => {
  const requester = await serve((_req, res) => {
    res.writeHead(302, { location: 'https://127.0.0.1/secret' })
    res.end()
  })
  assert.equal((await requester(base)).status, 302)
})

test('a response over the size limit is cut off with a fixed error', { skip: !hasTls }, async () => {
  const requester = await serve((_req, res) => res.end('x'.repeat(5000)))
  await assert.rejects(requester(base), (error: unknown) => error instanceof EgressError && error.kind === 'too-large' && !/x{10}/.test(error.message))
})

test('a server that never answers ends with a timeout', { skip: !hasTls }, async () => {
  const requester = await serve(() => {})
  await assert.rejects(requester({ ...base, timeoutMs: 150 }), (error: unknown) => error instanceof EgressError && error.kind === 'timeout')
})

test('an abort signal cancels the request', { skip: !hasTls }, async () => {
  const requester = await serve(() => {})
  const controller = new AbortController()
  const pending = requester({ ...base, signal: controller.signal })
  setTimeout(() => controller.abort(), 50)
  await assert.rejects(pending, (error: unknown) => error instanceof EgressError)
})

test('a certificate the requester does not trust is refused', { skip: !hasTls }, async () => {
  const server = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (_req, res) => res.end('hi'))
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const requester = createHttpsRequester({ port: (server.address() as AddressInfo).port, lookup: toLoopback })
  await assert.rejects(requester(base), (error: unknown) => error instanceof EgressError && error.kind === 'failed')
})
