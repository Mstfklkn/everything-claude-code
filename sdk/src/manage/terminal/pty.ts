import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import type { SpawnPty } from './sessions.ts'

const require = createRequire(import.meta.url)

/** npm 11 does not run node-pty's install script, which leaves its helper without the executable bit. */
function ensureHelperExecutable(): void {
  const root = path.dirname(require.resolve('node-pty/package.json'))
  const helper = path.join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper')
  if (fs.existsSync(helper) && (fs.statSync(helper).mode & 0o111) === 0) fs.chmodSync(helper, 0o755)
}

/** Loads node-pty on demand, so a panel without the shell never touches the native module. */
export async function loadNodePty(): Promise<SpawnPty> {
  ensureHelperExecutable()
  const pty = require('node-pty') as typeof import('node-pty')

  return (command, { cols, rows, cwd, env }) => {
    const process_ = pty.spawn(command.file, [...command.args], { name: 'xterm-256color', cols, rows, cwd, env: { ...env } })
    return {
      pid: process_.pid,
      write: (data) => process_.write(data),
      resize: (c, r) => process_.resize(c, r),
      pause: () => process_.pause(),
      resume: () => process_.resume(),
      kill: (signal) => process_.kill(signal),
      onData: (listener) => void process_.onData(listener),
      onExit: (listener) => void process_.onExit((event) => listener(event.exitCode)),
    }
  }
}
