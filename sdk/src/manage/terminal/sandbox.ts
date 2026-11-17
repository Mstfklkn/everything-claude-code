import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Programs that lead to root. macOS refuses to run any setuid-root program
 * inside a sandbox already (checked: sudo, su, login, ps, top, crontab all
 * fail with "operation not permitted"); naming the gateways as well keeps the
 * block explicit and also covers osascript, whose "administrator privileges"
 * dialog is not setuid.
 */
export const PRIVILEGE_BINARIES: readonly string[] = [
  '/usr/bin/sudo',
  '/usr/bin/su',
  '/usr/bin/login',
  '/usr/libexec/security_authtrampoline',
  '/usr/libexec/authopen',
  '/usr/bin/osascript',
  // Programs started through launchd or LaunchServices run outside this profile, where sudo is allowed.
  '/bin/launchctl',
  '/usr/bin/open',
]

const SANDBOX_EXEC = '/usr/bin/sandbox-exec'

/** Services a shell never needs to talk to: LaunchServices starts programs outside the sandbox, Apple Events drives other apps (also from a copy of osascript). */
const BLOCKED_SERVICES: readonly string[] = ['com.apple.coreservices.launchservicesd', 'com.apple.coreservices.appleevents']

/** Files in the home folder that run code at every login or every shell start. The shell may read them, never change them. */
const HOME_STARTUP_FILES: readonly string[] = ['.zshrc', '.zprofile', '.zshenv', '.zlogin', '.zlogout', '.bashrc', '.bash_profile', '.bash_login', '.profile', '.ssh/authorized_keys']

/** Folders whose entries launchd starts by itself: a file put there outlives the shell and runs outside this profile. */
const LAUNCH_FOLDERS: readonly string[] = ['Library/LaunchAgents']
const SYSTEM_LAUNCH_FOLDERS: readonly string[] = ['/Library/LaunchAgents', '/Library/LaunchDaemons']

/** Files of the repository that hold secrets. The panel writes them; the shell neither reads nor changes them. */
const SECRET_FILES: readonly string[] = ['.env', '.env.bak']

export interface ProfileOptions {
  /** The home folder whose startup files are protected. Default: the current user's. */
  readonly home?: string
  /** The repository whose secret files (.env) are kept from the shell. Without it only the home rules apply. */
  readonly repoRoot?: string
}

const quote = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** A path and, when it is a link, the place it points to: writing through the link would reach the target. */
function withRealPath(target: string): readonly string[] {
  try {
    const real = fs.realpathSync(target)
    return real === target ? [target] : [target, real]
  } catch {
    return [target]
  }
}

/**
 * A Seatbelt profile: everything stays allowed except running the privilege gateways, asking LaunchServices or Apple Events
 * to act, writing to the places that make a program start again later, and (with a repository) reaching its .env files.
 * This makes a direct route to root or to persistence harder; it is not a guarantee (the shell still runs as you).
 */
export function buildProfile(options: ProfileOptions = {}): string {
  const home = options.home ?? os.homedir()
  const denied = PRIVILEGE_BINARIES.map((binary) => `(literal ${quote(binary)})`).join(' ')
  const services = BLOCKED_SERVICES.map((name) => `(global-name ${quote(name)})`).join(' ')
  const startupFiles = HOME_STARTUP_FILES.flatMap((file) => withRealPath(path.join(home, file))).map((file) => `(literal ${quote(file)})`)
  const launchFolders = [...LAUNCH_FOLDERS.map((folder) => path.join(home, folder)), ...SYSTEM_LAUNCH_FOLDERS].flatMap(withRealPath).map((folder) => `(subpath ${quote(folder)})`)
  const secrets = options.repoRoot ? SECRET_FILES.flatMap((file) => withRealPath(path.join(options.repoRoot as string, file))).map((file) => `(literal ${quote(file)})`) : []
  return [
    '(version 1)(allow default)',
    `(deny process-exec ${denied})`,
    `(deny mach-lookup ${services})`,
    `(deny file-write* ${[...startupFiles, ...launchFolders].join(' ')})`,
    ...(secrets.length > 0 ? [`(deny file-read* file-write* ${secrets.join(' ')})`] : []),
  ].join('')
}

export interface Command {
  readonly file: string
  readonly args: readonly string[]
}

/** The command that starts `shell` inside the sandbox. */
export function sandboxedCommand(shell: string, args: readonly string[], options: ProfileOptions = {}): Command {
  return { file: SANDBOX_EXEC, args: ['-p', buildProfile(options), shell, ...args] }
}

export interface RunResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export type Run = (file: string, args: readonly string[]) => Promise<RunResult>

const run: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { timeout: 10_000, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error && typeof (error as { code?: unknown }).code !== 'number') return reject(error)
      resolve({ code: error ? ((error as { code: number }).code) : 0, stdout, stderr })
    })
  })

export type SelfTestResult = { readonly ok: true } | { readonly ok: false; readonly reason: string }

export interface SelfTestOptions extends ProfileOptions {
  readonly run?: Run
  readonly platform?: string
}

/**
 * Checks that the sandbox works and root is out of reach before a shell is
 * offered. Any doubt means no shell: the sandbox must run an ordinary command,
 * must refuse sudo, must refuse to change a shell startup file (and to read the repository's .env), and sudo must need
 * a password outside it (`sudo -n` never prompts).
 */
export async function selfTest({ run: exec = run, platform = process.platform, home, repoRoot }: SelfTestOptions = {}): Promise<SelfTestResult> {
  if (platform !== 'darwin') return { ok: false, reason: 'The shell is only available on macOS, because it relies on the macOS sandbox.' }
  const profile = buildProfile({ home, repoRoot })
  try {
    const echo = await exec(SANDBOX_EXEC, ['-p', profile, '/bin/echo', 'ok'])
    if (echo.code !== 0 || echo.stdout.trim() !== 'ok') return { ok: false, reason: 'The macOS sandbox (sandbox-exec) could not run a command, so the shell stays off.' }

    const sudo = await exec(SANDBOX_EXEC, ['-p', profile, '/usr/bin/sudo', '-n', 'true'])
    if (sudo.code === 0 || !/not permitted/i.test(sudo.stderr)) return { ok: false, reason: 'The sandbox does not block sudo here, so the shell stays off.' }

    // Opening the file for appending adds nothing to it; it is refused when the profile does its job.
    const startup = await exec(SANDBOX_EXEC, ['-p', profile, '/bin/sh', '-c', ': >> "$1"', 'sh', path.join(home ?? os.homedir(), '.zshrc')])
    if (startup.code === 0 || !/not permitted/i.test(startup.stderr)) return { ok: false, reason: 'The sandbox does not protect the shell startup files here, so the shell stays off.' }

    const secretFile = repoRoot ? path.join(repoRoot, '.env') : undefined
    if (secretFile && fs.existsSync(secretFile)) {
      const secret = await exec(SANDBOX_EXEC, ['-p', profile, '/bin/cat', secretFile])
      if (secret.code === 0 || !/not permitted/i.test(secret.stderr)) return { ok: false, reason: 'The sandbox does not keep the repository .env from the shell here, so the shell stays off.' }
    }

    const plain = await exec('/usr/bin/sudo', ['-n', 'true'])
    if (plain.code === 0) return { ok: false, reason: 'This account can use sudo without a password, so root could not be kept out of the shell. The shell stays off.' }

    // A sudoers rule that skips the password for some commands would still be a way to root.
    const listed = await exec('/usr/bin/sudo', ['-n', '-l'])
    if (listed.code === 0 && /NOPASSWD/.test(listed.stdout)) return { ok: false, reason: 'This account can run some commands with sudo without a password (NOPASSWD), so root could not be kept out of the shell. The shell stays off.' }
  } catch {
    return { ok: false, reason: 'The macOS sandbox (sandbox-exec) is not usable, so the shell stays off.' }
  }
  return { ok: true }
}
