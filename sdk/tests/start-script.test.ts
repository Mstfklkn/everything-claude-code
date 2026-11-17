import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

// start-panel.sh runs under the system bash (3.2 on macOS) with fake npm, node and open commands first on PATH,
// so these tests never start a browser or the real panel; the last test runs the real panel once.
const skip = process.platform === 'win32' ? 'a bash script: not for Windows' : false
const REPO = path.resolve(import.meta.dirname, '../..')
const SCRIPT = path.join(REPO, 'start-panel.sh')
const SYSTEM_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

const FAKE_NPM = `#!/bin/bash
echo "npm $* MANAGE_PORT=\${MANAGE_PORT:-}" >> "$BOX_DIR/calls"
if [ "$1" = "ci" ]; then
  mkdir -p node_modules/.bin && : > node_modules/.bin/tsx && chmod +x node_modules/.bin/tsx
  exit 0
fi
trap 'echo terminated >> "$BOX_DIR/terminated"; exit 0' TERM INT
echo '{"level":"info","message":"management panel listening"}' >&2
if [ -n "\${FAKE_EXIT:-}" ]; then echo "Invalid MANAGE_PORT" >&2; exit "$FAKE_EXIT"; fi
printf '\\nOpen this address in your browser and sign in:\\n  %s\\n\\n  user       password (this start only): made-up-secret-1\\n\\n' "$FAKE_ADDRESS" >&2
for _ in $(seq 1 300); do sleep 0.1; done
`
const FAKE_NODE = '#!/bin/bash\necho "\${FAKE_NODE_VERSION:-22.9.0}"\n'
const FAKE_OPEN = '#!/bin/bash\necho "$1" >> "$BOX_DIR/opened"\n'
const ADDRESS = 'http://127.0.0.1:8788/'

interface Box {
  readonly root: string
  readonly bin: string
  file: (name: string) => string
  read: (name: string) => string
}

const boxes: Box[] = []
const running: ChildProcess[] = []

/** Ends the script and everything it started. The children run in their own process group (detached). */
function killGroup(child: ChildProcess): void {
  if (child.pid === undefined) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // already gone
  }
}

function makeBox(options: { git?: 'ignored' | 'not-ignored' | 'none'; installed?: boolean; env?: string } = {}): Box {
  const { git = 'ignored', installed = true, env } = options
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-panel-'))
  const bin = path.join(root, '.fake-bin')
  fs.mkdirSync(bin)
  for (const [name, body] of Object.entries({ npm: FAKE_NPM, node: FAKE_NODE, open: FAKE_OPEN })) {
    fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 })
  }
  fs.copyFileSync(SCRIPT, path.join(root, 'start-panel.sh'))
  fs.chmodSync(path.join(root, 'start-panel.sh'), 0o755)
  fs.copyFileSync(path.join(REPO, '.env.example'), path.join(root, '.env.example'))
  if (installed) {
    fs.mkdirSync(path.join(root, 'node_modules/.bin'), { recursive: true })
    fs.writeFileSync(path.join(root, 'node_modules/.bin/tsx'), '', { mode: 0o755 })
  }
  if (git !== 'none') {
    execFileSync('git', ['init', '-q'], { cwd: root })
    fs.writeFileSync(path.join(root, '.gitignore'), git === 'ignored' ? '.env\n.fake-bin\nnode_modules\n' : '.fake-bin\nnode_modules\n')
  }
  if (env !== undefined) fs.writeFileSync(path.join(root, '.env'), env, { mode: 0o600 })
  const box: Box = {
    root,
    bin,
    file: (name) => path.join(root, name),
    read: (name) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : ''),
  }
  boxes.push(box)
  return box
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })

interface Started {
  readonly child: ChildProcess
  output: () => string
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
}

// Every run gets its own free MANAGE_PORT: a real panel may be listening on the default 8788 right now.
async function run(box: Box, args: string[] = [], env: Record<string, string> = {}): Promise<Started> {
  const free = String(await freePort())
  const child = spawn('bash', [box.file('start-panel.sh'), ...args], {
    cwd: os.tmpdir(),
    env: { MANAGE_PORT: free, PATH: `${box.bin}:${SYSTEM_PATH}`, HOME: box.root, BOX_DIR: box.root, PANEL_OPEN_CMD: path.join(box.bin, 'open'), FAKE_ADDRESS: ADDRESS, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  running.push(child)
  let text = ''
  child.stdout?.on('data', (chunk: Buffer) => (text += chunk))
  child.stderr?.on('data', (chunk: Buffer) => (text += chunk))
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })))
  return { child, output: () => text, exited }
}

async function waitFor(check: () => boolean, label: string, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

afterEach(() => {
  for (const child of running.splice(0)) killGroup(child)
  for (const box of boxes.splice(0)) fs.rmSync(box.root, { recursive: true, force: true })
})

test('--help explains the options and changes nothing', { skip }, async () => {
  const box = makeBox()
  const result = await run(box, ['--help'])
  assert.equal((await result.exited).code, 0)
  assert.match(result.output(), /Kullanım: .*start-panel\.sh/)
  for (const option of ['--shell', '--install', '--ai', '--config', '--all', '--no-open', '--port']) assert.ok(result.output().includes(option), option)
  assert.equal(box.read('calls'), '')
  assert.equal(fs.existsSync(box.file('.env')), false)
})

test('an unknown option or a bad port is refused with exit code 2', { skip }, async () => {
  for (const args of [['--nope'], ['--port'], ['--port', 'abc'], ['--port', '70000'], ['--port=0']]) {
    const box = makeBox()
    const result = await run(box, args)
    assert.equal((await result.exited).code, 2, args.join(' '))
    assert.match(result.output(), /Bilinmeyen seçenek|Geçersiz port|--port bir sayı ister/, args.join(' '))
    assert.equal(box.read('calls'), '', 'nothing was started')
  }
})

test('an old Node.js stops the script before it touches anything', { skip }, async () => {
  const box = makeBox()
  const result = await run(box, [], { FAKE_NODE_VERSION: '20.11.0' })
  assert.equal((await result.exited).code, 1)
  assert.match(result.output(), /Node 22\.9 veya daha yenisi gerekli.*20\.11\.0/)
  assert.equal(box.read('calls'), '')
  assert.equal(fs.existsSync(box.file('.env')), false)
})

test('a missing .env is created from .env.example with a random token and mode 600', { skip }, async () => {
  const box = makeBox()
  const result = await run(box, ['--no-open'])
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  const env = box.read('.env')
  const token = /^AGENT_API_TOKEN=([0-9a-f]{48})$/m.exec(env)?.[1]
  assert.ok(token, 'a 48 character hex token')
  assert.match(env, /^AGENT_API_PORT=8787$/m, 'the rest of .env.example is kept')
  assert.equal(fs.statSync(box.file('.env')).mode & 0o777, 0o600)
  assert.equal(result.output().includes(token), false, 'the token is never printed')
  assert.match(result.output(), /\.env oluşturuldu/)
  result.child.kill('SIGTERM')
  await result.exited
})

test('two fresh .env files never share a token', { skip }, async () => {
  const tokens: string[] = []
  for (let i = 0; i < 2; i++) {
    const box = makeBox()
    const result = await run(box, ['--no-open'])
    await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
    tokens.push(/^AGENT_API_TOKEN=(\w+)$/m.exec(box.read('.env'))?.[1] ?? '')
    result.child.kill('SIGTERM')
    await result.exited
  }
  assert.notEqual(tokens[0], tokens[1])
})

test('an existing .env is never touched, and an empty token only gets a note', { skip }, async () => {
  const body = '# mine\nAGENT_API_TOKEN=\nAGENT_API_PORT=9999\n'
  const box = makeBox({ env: body })
  const result = await run(box, ['--no-open'])
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  assert.equal(box.read('.env'), body)
  assert.match(result.output(), /AGENT_API_TOKEN boş/)
  result.child.kill('SIGTERM')
  await result.exited

  const full = `AGENT_API_TOKEN=${'c'.repeat(40)}\n`
  const other = makeBox({ env: full })
  const second = await run(other, ['--no-open'])
  await waitFor(() => other.read('calls').includes('run'), 'the panel to start')
  assert.equal(other.read('.env'), full)
  assert.doesNotMatch(second.output(), /AGENT_API_TOKEN boş/)
  assert.equal(second.output().includes('c'.repeat(40)), false, 'an existing token is never printed')
  second.child.kill('SIGTERM')
  await second.exited
})

test('it will not create .env where git would not ignore it', { skip }, async () => {
  const box = makeBox({ git: 'not-ignored' })
  const result = await run(box)
  assert.equal((await result.exited).code, 1)
  assert.match(result.output(), /git \.env dosyasını yok saymıyor/)
  assert.equal(fs.existsSync(box.file('.env')), false)
  assert.equal(box.read('calls'), '')
})

test('outside a git checkout (a downloaded archive) .env is still created', { skip }, async () => {
  const box = makeBox({ git: 'none' })
  const result = await run(box, ['--no-open'])
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  assert.ok(fs.existsSync(box.file('.env')))
  result.child.kill('SIGTERM')
  await result.exited
})

test('dependencies are installed with npm ci only when they are missing', { skip }, async () => {
  const missing = makeBox({ installed: false, env: 'X=1\n' })
  const first = await run(missing, ['--no-open'])
  await waitFor(() => missing.read('calls').includes('run'), 'the panel to start')
  assert.match(missing.read('calls'), /^npm ci --no-audit --no-fund/m)
  first.child.kill('SIGTERM')
  await first.exited

  const present = makeBox({ installed: true, env: 'X=1\n' })
  const second = await run(present, ['--no-open'])
  await waitFor(() => present.read('calls').includes('run'), 'the panel to start')
  assert.doesNotMatch(present.read('calls'), /npm ci/)
  second.child.kill('SIGTERM')
  await second.exited
})

test('by default the panel gets only the free, shell-free powers, and never config editing', { skip }, async () => {
  const plain = makeBox({ env: 'X=1\n' })
  const first = await run(plain, ['--no-open'])
  await waitFor(() => plain.read('calls').includes('run'), 'the panel to start')
  assert.match(plain.read('calls'), /^npm run sdk:manage -- --allow-install --allow-graphify --allow-models-sync( MANAGE_PORT=\d+)?\s*$/m)
  for (const flag of [/--allow-config-edit/, /--allow-shell/, /--allow-ai/, /--allow-teams/]) assert.doesNotMatch(plain.read('calls'), flag)
  first.child.kill('SIGTERM')
  await first.exited

  const strong = makeBox({ env: 'X=1\n' })
  const second = await run(strong, ['--no-open', '--shell', '--install', '--ai', '--config'])
  await waitFor(() => strong.read('calls').includes('run'), 'the panel to start')
  assert.match(strong.read('calls'), /npm run sdk:manage -- --allow-shell --allow-install --allow-ai --allow-config-edit --allow-graphify --allow-models-sync( MANAGE_PORT=\d+)?\s*$/m)
  second.child.kill('SIGTERM')
  await second.exited
})

test('--safe starts the panel with no extra powers unless they are asked for', { skip }, async () => {
  const plain = makeBox({ env: 'X=1\n' })
  const first = await run(plain, ['--no-open', '--safe'])
  await waitFor(() => plain.read('calls').includes('run'), 'the panel to start')
  assert.match(plain.read('calls'), /^npm run sdk:manage/m)
  assert.doesNotMatch(plain.read('calls'), /--allow/)
  first.child.kill('SIGTERM')
  await first.exited

  const chosen = makeBox({ env: 'X=1\n' })
  const second = await run(chosen, ['--no-open', '--safe', '--graphify'])
  await waitFor(() => chosen.read('calls').includes('run'), 'the panel to start')
  assert.match(chosen.read('calls'), /npm run sdk:manage -- --allow-graphify( MANAGE_PORT=\d+)?\s*$/m)
  second.child.kill('SIGTERM')
  await second.exited
})

test('--all opens shell, install and config but never the paid AI, without repeating a flag', { skip }, async () => {
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box, ['--no-open', '--all', '--install'])
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  assert.match(box.read('calls'), /npm run sdk:manage -- --allow-shell --allow-install --allow-config-edit --allow-graphify --allow-models-sync( MANAGE_PORT=\d+)?\s*$/m)
  assert.doesNotMatch(box.read('calls'), /--allow-ai/)
  result.child.kill('SIGTERM')
  await result.exited
})

test('--superuser opens the shell and the paid features, and config editing only with --config', { skip }, async () => {
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box, ['--no-open', '--superuser'])
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  assert.match(box.read('calls'), /npm run sdk:manage -- --allow-shell --allow-ai --allow-teams --allow-install --allow-graphify --allow-models-sync( MANAGE_PORT=\d+)?\s*$/m)
  assert.doesNotMatch(box.read('calls'), /--allow-config-edit/)
  result.child.kill('SIGTERM')
  await result.exited

  const everything = makeBox({ env: 'X=1\n' })
  const second = await run(everything, ['--no-open', '--superuser', '--config'])
  await waitFor(() => everything.read('calls').includes('run'), 'the panel to start')
  assert.match(everything.read('calls'), /npm run sdk:manage -- --allow-shell --allow-ai --allow-teams --allow-config-edit --allow-install --allow-graphify --allow-models-sync( MANAGE_PORT=\d+)?\s*$/m)
  second.child.kill('SIGTERM')
  await second.exited
})

test('--port is handed to the panel as MANAGE_PORT, over .env and the environment', { skip }, async () => {
  const box = makeBox({ env: 'MANAGE_PORT=9000\n' })
  const result = await run(box, ['--no-open', '--port', '9123'], { MANAGE_PORT: '9001' })
  await waitFor(() => box.read('calls').includes('run'), 'the panel to start')
  assert.match(box.read('calls'), /MANAGE_PORT=9123/)
  result.child.kill('SIGTERM')
  await result.exited
})

test('the address the panel prints is opened exactly once, unchanged', { skip }, async () => {
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box)
  await waitFor(() => box.read('opened').length > 0, 'the browser to be opened')
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.equal(box.read('opened'), `${ADDRESS}\n`)
  result.child.kill('SIGTERM')
  await result.exited
})

test('--no-open starts the panel but leaves the browser alone', { skip }, async () => {
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box, ['--no-open'])
  await waitFor(() => result.output().includes(ADDRESS), 'the panel address')
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.equal(box.read('opened'), '')
  result.child.kill('SIGTERM')
  await result.exited
})

test('the panel\'s output (with the passwords made up for this start) is not kept in a file after the script ends', { skip }, async () => {
  const leftovers = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('panel-address.'))
  const before = leftovers()
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box, ['--no-open'], { TMPDIR: os.tmpdir() })
  await waitFor(() => result.output().includes(ADDRESS), 'the panel address')
  const during = leftovers().filter((name) => !before.includes(name))
  assert.equal(during.length, 1, 'the address is held in one temporary file while the panel runs')
  assert.equal(fs.statSync(path.join(os.tmpdir(), during[0])).mode & 0o777, 0o600)
  result.child.kill('SIGTERM')
  await result.exited
  assert.deepEqual(leftovers().filter((name) => !before.includes(name)), [])
})

test('address files left by an earlier killed run are removed at start; a recent one is kept', { skip }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-tmp-'))
  const old = path.join(tmp, 'panel-address.OLDOLD')
  const recent = path.join(tmp, 'panel-address.NEWNEW')
  const other = path.join(tmp, 'unrelated.txt')
  for (const file of [old, recent, other]) fs.writeFileSync(file, 'x', { mode: 0o600 })
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
  fs.utimesSync(old, twoDaysAgo, twoDaysAgo)
  fs.utimesSync(other, twoDaysAgo, twoDaysAgo)
  try {
    const box = makeBox({ env: 'X=1\n' })
    const result = await run(box, ['--no-open'], { TMPDIR: tmp })
    await waitFor(() => result.output().includes(ADDRESS), 'the panel address')
    assert.equal(fs.existsSync(old), false, 'a stale address file is removed')
    assert.equal(fs.existsSync(recent), true, 'a recent file may belong to a running panel')
    assert.equal(fs.existsSync(other), true, 'other files are never touched')
    result.child.kill('SIGTERM')
    await result.exited
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('--help says the address carries no key and that the passwords are shown in the terminal', { skip }, async () => {
  const result = await run(makeBox({ env: 'X=1\n' }), ['--help'])
  await result.exited
  assert.match(result.output(), /anahtar taşımaz/)
  assert.match(result.output(), /şifreleri yalnızca terminalde/)
})

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal} to the script stops the panel it started`, { skip }, async () => {
    const box = makeBox({ env: 'X=1\n' })
    const result = await run(box, ['--no-open'])
    await waitFor(() => result.output().includes(ADDRESS), 'the panel address')
    result.child.kill(signal)
    const exit = await result.exited
    assert.equal(exit.code, 0)
    assert.match(box.read('terminated'), /terminated/)
  })
}

test('a panel that dies on start is reported with its exit code, and nothing is opened', { skip }, async () => {
  const box = makeBox({ env: 'X=1\n' })
  const result = await run(box, [], { FAKE_EXIT: '1' })
  assert.equal((await result.exited).code, 1)
  assert.match(result.output(), /Invalid MANAGE_PORT/)
  assert.match(result.output(), /Panel beklenmedik şekilde kapandı \(çıkış kodu 1\)/)
  assert.equal(box.read('opened'), '')
})

const hasLsof = ['/usr/sbin/lsof', '/usr/bin/lsof'].some((candidate) => fs.existsSync(candidate))

test('a busy port is reported with the process that holds it, and no second panel starts', { skip: skip || (!hasLsof && 'needs lsof') }, async () => {
  const blocker = net.createServer()
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  const port = (blocker.address() as net.AddressInfo).port
  try {
    const box = makeBox({ env: 'X=1\n' })
    const result = await run(box, ['--port', String(port)])
    assert.equal((await result.exited).code, 1)
    assert.match(result.output(), new RegExp(`Port ${port} kullanımda`))
    assert.ok(result.output().includes(`PID ${process.pid}`), 'names the process holding the port')
    assert.doesNotMatch(box.read('calls'), /run/)
  } finally {
    blocker.close()
  }
})

test('a panel of this project holding the port is named as one', { skip: skip || (!hasLsof && 'needs lsof') }, async () => {
  const port = await freePort()
  // Its command line carries the panel's entry file, like a real `npm run sdk:manage` does.
  const holder = spawn(process.execPath, ['-e', `require('node:net').createServer().listen(${port}, '127.0.0.1')`, 'sdk/src/manage/main.ts'], { stdio: 'ignore' })
  running.push(holder)
  try {
    await waitFor(() => {
      try {
        return execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim() !== ''
      } catch {
        return false // lsof exits 1 while nothing listens yet
      }
    }, 'the holder to listen')
    const box = makeBox({ env: 'X=1\n' })
    const result = await run(box, ['--port', String(port)])
    assert.equal((await result.exited).code, 1)
    assert.match(result.output(), new RegExp(`PID ${holder.pid}: bu projenin yönetim paneli`))
    assert.match(result.output(), new RegExp(`kill ${holder.pid}`))
  } finally {
    holder.kill('SIGKILL')
  }
})

test('with the real panel: the opened address works, and stopping the script frees the port', { skip }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'start-panel-real-'))
  const opened = path.join(root, 'opened')
  const recorder = path.join(root, 'record-open')
  fs.writeFileSync(recorder, `#!/bin/bash\necho "$1" >> "${opened}"\n`, { mode: 0o755 })
  fs.copyFileSync(SCRIPT, path.join(root, 'start-panel.sh'))
  fs.copyFileSync(path.join(REPO, '.env.example'), path.join(root, '.env.example'))
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\n')
  for (const name of ['package.json', 'package-lock.json', 'tsconfig.json', 'node_modules', 'sdk', 'agents', 'skills', 'commands']) {
    fs.symlinkSync(path.join(REPO, name), path.join(root, name))
  }
  execFileSync('git', ['init', '-q'], { cwd: root })
  const port = await freePort()
  const child = spawn('bash', [path.join(root, 'start-panel.sh'), '--port', String(port)], {
    cwd: os.tmpdir(),
    env: { ...process.env, PANEL_OPEN_CMD: recorder },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  running.push(child)
  let text = ''
  child.stdout?.on('data', (chunk: Buffer) => (text += chunk))
  child.stderr?.on('data', (chunk: Buffer) => (text += chunk))
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)))
  try {
    await waitFor(() => fs.existsSync(opened), 'the real panel to print its address', 40000)
    const url = fs.readFileSync(opened, 'utf8').trim()
    assert.equal(url, `http://127.0.0.1:${port}/`, 'a plain address: no key travels in it')
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200)
    // The panel asks for a password, and prints one for each account because none is set in this checkout's .env.
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/items`)).status, 401)
    const printed = /superuser\s+password \(this start only\): (\S+)/.exec(text)?.[1]
    assert.ok(printed, `the superuser password was printed: ${text.slice(-600)}`)
    const signIn = await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ username: 'superuser', password: printed }) })
    assert.equal(signIn.status, 200)
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ username: 'superuser', password: 'superuser' }) })).status, 401, 'the name is not a password')
    assert.ok(fs.existsSync(path.join(root, '.env')), '.env was created in the checkout the script lives in')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error(`the script did not exit: ${text.slice(-400)}`)), 10000))])
    await assert.rejects(fetch(`http://127.0.0.1:${port}/`), 'the panel is gone')
  } finally {
    killGroup(child)
    // The checkout is made of symlinks into the real repository: unlink each one first, then remove the folder.
    for (const entry of fs.readdirSync(root)) {
      const full = path.join(root, entry)
      if (fs.lstatSync(full).isSymbolicLink()) fs.unlinkSync(full)
    }
    fs.rmSync(root, { recursive: true, force: true })
  }
})
