import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { runCli } from '../src/client/cli.ts'
import { ClientError, createClient } from '../src/client/client.ts'

const TOKEN = 'client-hardening-token-0123456789abcdef'

async function listen(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  }
}

test('the client does not follow a redirect with the token attached', async () => {
  let reached = false
  const target = await listen((_req, res) => {
    reached = true
    res.end('{}')
  })
  const first = await listen((_req, res) => {
    res.writeHead(307, { location: `${target.url}/agents` })
    res.end()
  })
  try {
    await assert.rejects(createClient({ baseUrl: first.url, token: TOKEN }).listAgents(), (e: unknown) => e instanceof ClientError)
    assert.equal(reached, false)
  } finally {
    await first.close()
    await target.close()
  }
})

test('the CLI strips terminal control sequences from results, errors and agent descriptions', async () => {
  const evil = 'ok\u001b]0;pwned\u0007\u001b[31mred'
  const server = await listen((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url === '/agents') return res.end(JSON.stringify({ data: [{ name: `a${'\u001b'}[2J`, description: evil }] }))
    const run = { id: 'r1', agent: 'planner', status: req.headers['x-fail'] ? 'failed' : 'succeeded', result: evil, error: evil }
    res.end(JSON.stringify({ data: run }))
  })
  try {
    const env = { AGENT_API_TOKEN: TOKEN, AGENT_API_URL: server.url }
    const out: string[] = []
    const err: string[] = []
    const io = { stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }
    assert.equal(await runCli(['planner', 'x', '--wait'], env, io), 0)
    assert.equal(await runCli(['--list'], env, io), 0)
    assert.doesNotMatch(out.join(''), /\u001b/)
    assert.match(out.join(''), /ok.*red/)
  } finally {
    await server.close()
  }
})
