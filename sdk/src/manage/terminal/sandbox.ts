import { execFile } from 'node:child_process'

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

/**
 * A Seatbelt profile: everything stays allowed except running the privilege gateways and asking LaunchServices to
 * start programs. This makes a direct route to root harder; it is not a guarantee (the shell still runs as you).
 */
export function buildProfile(): string {
  const denied = PRIVILEGE_BINARIES.map((binary) => `(literal "${binary}")`).join(' ')
  return `(version 1)(allow default)(deny process-exec ${denied})(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd"))`
}

export interface Command {
  readonly file: string
  readonly args: readonly string[]
}

/** The command that starts `shell` inside the sandbox. */
export function sandboxedCommand(shell: string, args: readonly string[]): Command {
  return { file: SANDBOX_EXEC, args: ['-p', buildProfile(), shell, ...args] }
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

export interface SelfTestOptions {
  readonly run?: Run
  readonly platform?: string
}

/**
 * Checks that the sandbox works and root is out of reach before a shell is
 * offered. Any doubt means no shell: the sandbox must run an ordinary command,
 * must refuse sudo, and sudo must need a password outside it (`sudo -n` never prompts).
 */
export async function selfTest({ run: exec = run, platform = process.platform }: SelfTestOptions = {}): Promise<SelfTestResult> {
  if (platform !== 'darwin') return { ok: false, reason: 'The shell is only available on macOS, because it relies on the macOS sandbox.' }
  const profile = buildProfile()
  try {
    const echo = await exec(SANDBOX_EXEC, ['-p', profile, '/bin/echo', 'ok'])
    if (echo.code !== 0 || echo.stdout.trim() !== 'ok') return { ok: false, reason: 'The macOS sandbox (sandbox-exec) could not run a command, so the shell stays off.' }

    const sudo = await exec(SANDBOX_EXEC, ['-p', profile, '/usr/bin/sudo', '-n', 'true'])
    if (sudo.code === 0 || !/not permitted/i.test(sudo.stderr)) return { ok: false, reason: 'The sandbox does not block sudo here, so the shell stays off.' }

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
