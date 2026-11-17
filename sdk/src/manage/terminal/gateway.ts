import type { IncomingMessage, Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'

import { isLocalHost } from '../../server/middleware/security.ts'
import type { SessionManager } from './sessions.ts'
import type { TicketStore } from './tickets.ts'

export const TERMINAL_WS_PATH = '/api/terminal/ws'
const MAX_MESSAGE_BYTES = 128 * 1024

export interface ShellOptions {
  /** Second secret, on top of the panel token, needed to ask for a ticket. */
  readonly key: string
  readonly tickets: TicketStore
  readonly manager: SessionManager
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`)
  socket.destroy()
}

/** Everything a WebSocket upgrade must prove before a shell starts. Returns the refusal, if any. */
function check(req: IncomingMessage, shell: ShellOptions): [number, string] | undefined {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname !== TERMINAL_WS_PATH) return [404, 'Not Found']
  if (!isLocalHost(req.headers.host)) return [403, 'Forbidden']
  if (req.headers.origin !== `http://${req.headers.host}`) return [403, 'Forbidden']
  if (!shell.tickets.redeem(url.searchParams.get('ticket'))) return [401, 'Unauthorized']
  return undefined
}

function bridge(ws: WebSocket, shell: ShellOptions): void {
  const session = shell.manager.open({
    send: (message) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(message)),
    backlog: () => ws.bufferedAmount,
    close: () => ws.close(1000),
  })
  if (!session) return void ws.close(1013, 'Too many sessions')

  ws.on('message', (raw) => {
    let message: { t?: unknown; d?: unknown; c?: unknown; r?: unknown }
    try {
      message = JSON.parse(String(raw))
    } catch {
      return
    }
    if (message.t === 'i') session.input(message.d)
    else if (message.t === 'r') session.resize(message.c, message.r)
  })
  ws.on('close', () => session.close('client closed'))
  ws.on('error', () => session.close('client error'))
}

/** Adds the terminal WebSocket to the panel's HTTP server. */
export function attachShellGateway(server: Server, shell: ShellOptions): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES })

  server.on('upgrade', (req, socket, head) => {
    const refusal = check(req, shell)
    if (refusal) return refuse(socket, refusal[0], refusal[1])
    if (shell.manager.count() >= 1_000) return refuse(socket, 503, 'Service Unavailable')
    wss.handleUpgrade(req, socket, head, (ws) => bridge(ws, shell))
  })
  server.on('close', () => wss.close())
}
