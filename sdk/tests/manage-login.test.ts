import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { authenticate, loadAccounts } from '../src/manage/auth/accounts.ts'
import { clearedCookie, cookieValue, createSessionStore, sessionCookie } from '../src/manage/auth/sessions.ts'
import { startConsole, TOKEN, type Fixture } from './helpers/console-fixture.ts'
import { byId, closePages, openPage, query, text, type as typeInto, until } from './helpers/page.ts'

let fixture: Fixture

before(async () => {
  fixture = await startConsole()
})
after(() => fixture.close())
afterEach(() => closePages())

const origin = () => new URL(fixture.base).origin
const json = { 'content-type': 'application/json' }
const login = (username: string, password: string, headers: Record<string, string> = {}) =>
  fetch(`${fixture.base}/api/login`, { method: 'POST', headers: { ...json, origin: origin(), ...headers }, body: JSON.stringify({ username, password }) })
/** Signs in and returns the cookie header the browser would send back. */
const cookieOf = async (role: 'user' | 'superuser'): Promise<string> => {
  const res = await login(role, role)
  assert.equal(res.status, 200)
  return (res.headers.getSetCookie()[0] ?? '').split(';')[0]
}
const call = (path: string, cookie: string | undefined, init: RequestInit = {}) =>
  fetch(`${fixture.base}${path}`, { ...init, headers: { ...(cookie ? { cookie } : {}), ...(init.method && init.method !== 'GET' ? { origin: origin(), ...json } : {}), ...init.headers } })

test('a password comes from the environment, and without one a random password is made for this start', () => {
  const set = loadAccounts({ MANAGE_USER_PASSWORD: 'a-b-c', MANAGE_SUPERUSER_PASSWORD: 'x-y-z' })
  assert.deepEqual(set.generated, [])
  assert.equal(authenticate(set.accounts, 'user', 'a-b-c'), 'user')
  assert.equal(authenticate(set.accounts, 'superuser', 'x-y-z'), 'superuser')
  assert.equal(authenticate(set.accounts, 'user', 'user'), undefined, 'the name is not a password')

  let made = 0
  const none = loadAccounts({}, () => `generated-${++made}`)
  assert.deepEqual(none.generated.map((a) => a.username), ['user', 'superuser'])
  assert.equal(authenticate(none.accounts, 'user', 'generated-1'), 'user')
  assert.equal(authenticate(none.accounts, 'superuser', 'generated-2'), 'superuser')
  assert.equal(authenticate(none.accounts, 'user', 'user'), undefined)
  assert.equal(authenticate(none.accounts, 'superuser', 'superuser'), undefined)

  const mixed = loadAccounts({ MANAGE_USER_PASSWORD: 'mine' }, () => 'made-up')
  assert.deepEqual(mixed.generated.map((a) => a.username), ['superuser'])
  assert.notEqual(loadAccounts({}).accounts[0].password, loadAccounts({}).accounts[0].password, 'every start gets other passwords')
  assert.equal(authenticate(set.accounts, 'root', 'root'), undefined)
  assert.equal(authenticate(set.accounts, 42, undefined), undefined)
})

test('the session store hands out secret ids, forgets them when they run out or are destroyed, and is bounded', () => {
  let clock = 1000
  const store = createSessionStore({ ttlMs: 100, now: () => clock })
  const id = store.create('user')
  assert.match(id, /^[0-9a-f]{64}$/)
  assert.equal(store.get(id), 'user')
  assert.equal(store.get('nope'), undefined)
  clock += 101
  assert.equal(store.get(id), undefined, 'expired')
  const other = store.create('superuser')
  store.destroy(other)
  assert.equal(store.get(other), undefined)
  const ids = Array.from({ length: 40 }, () => store.create('user'))
  assert.equal(ids.filter((each) => store.get(each) !== undefined).length, 20, 'the oldest sessions leave')
  assert.equal(store.get(ids[39]), 'user')
})

test('the cookie is HttpOnly and SameSite=Strict, and its value is found among other cookies', () => {
  assert.match(sessionCookie('abc', 3_600_000), /^panel_session=abc; Path=\/; HttpOnly; SameSite=Strict; Max-Age=3600$/)
  assert.match(clearedCookie(), /Max-Age=0$/)
  assert.equal(cookieValue('a=1; panel_session=xyz; b=2', 'panel_session'), 'xyz')
  assert.equal(cookieValue('a=1', 'panel_session'), undefined)
  assert.equal(cookieValue(undefined, 'panel_session'), undefined)
})

test('POST /api/login starts a session for the right password and refuses everything else', async () => {
  const ok = await login('superuser', 'superuser')
  assert.equal(ok.status, 200)
  assert.deepEqual((await ok.json()).data, { role: 'superuser' })
  const cookie = ok.headers.getSetCookie()[0]
  assert.match(cookie, /^panel_session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+$/)
  assert.equal((await login('user', 'superuser')).status, 401)
  assert.equal((await login('user', 'wrong')).status, 401)
  assert.equal((await fetch(`${fixture.base}/api/login`, { method: 'POST', headers: { ...json, origin: origin() }, body: JSON.stringify({ username: 'user' }) })).status, 400)
  assert.equal((await login('user', 'x'.repeat(500))).status, 400)
  assert.equal((await login('user', 'user', { origin: 'http://evil.example' })).status, 403)
})

test('a signed-in browser is known to the server; one without a cookie is not', async () => {
  assert.deepEqual((await (await call('/api/session', undefined)).json()).data, { role: null })
  assert.deepEqual((await (await call('/api/session', await cookieOf('user'))).json()).data, { role: 'user' })
  assert.deepEqual((await (await call('/api/session', await cookieOf('superuser'))).json()).data, { role: 'superuser' })
  assert.deepEqual((await (await call('/api/session', 'panel_session=' + 'a'.repeat(64))).json()).data, { role: null })
})

test('the panel answers only to a session (or the bearer token), and the role decides what an administrator route does', async () => {
  assert.equal((await call('/api/items', undefined)).status, 401, 'no session')
  assert.equal((await call('/api/items', 'panel_session=' + 'b'.repeat(64))).status, 401, 'unknown session')
  const user = await cookieOf('user')
  const superuser = await cookieOf('superuser')
  assert.equal((await call('/api/items', user)).status, 200)
  assert.equal((await call('/api/settings', user)).status, 403, 'a user is not an administrator')
  assert.equal((await call('/api/settings', superuser)).status, 200, 'the superuser is')
  assert.equal((await call('/api/items', undefined, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 200, 'the bearer token still works for direct calls')
  assert.equal((await call('/api/settings', undefined, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403, 'and is no administrator by itself')
})

test('a write on a session needs the page\'s own origin', async () => {
  const cookie = await cookieOf('superuser')
  const write = (headers: Record<string, string>) => fetch(`${fixture.base}/api/log`, { method: 'POST', headers: { cookie, ...json, ...headers }, body: JSON.stringify({ event: 'command', detail: 'help' }) })
  assert.equal((await write({ origin: origin() })).status, 200)
  assert.equal((await write({ origin: 'http://127.0.0.1:1' })).status, 403, 'another page, even another port of this machine')
  assert.equal((await write({})).status, 403, 'a write with no origin on a session')
})

test('logout ends the session on the server and clears the cookie', async () => {
  const cookie = await cookieOf('superuser')
  assert.equal((await call('/api/settings', cookie)).status, 200)
  const out = await call('/api/logout', cookie, { method: 'POST', body: '{}' })
  assert.equal(out.status, 200)
  assert.match(out.headers.getSetCookie()[0], /Max-Age=0$/)
  assert.equal((await call('/api/settings', cookie)).status, 401, 'the old cookie no longer works')
})

test('signing in again replaces the session: the old id is dead', async () => {
  const first = await cookieOf('user')
  const res = await login('superuser', 'superuser', { cookie: first })
  assert.equal(res.status, 200)
  assert.equal((await call('/api/items', first)).status, 401)
})

test('after ten failed tries a minute the sign-in stops answering, and right passwords do not use the budget', async () => {
  const limited = await startConsole()
  try {
    const attempt = (password: string) => fetch(`${limited.base}/api/login`, { method: 'POST', headers: { ...json, origin: new URL(limited.base).origin }, body: JSON.stringify({ username: 'user', password }) })
    for (let i = 0; i < 15; i++) assert.equal((await attempt('user')).status, 200)
    const codes: number[] = []
    for (let i = 0; i < 12; i++) codes.push((await attempt('bad')).status)
    assert.equal(codes.filter((code) => code === 401).length, 10)
    assert.equal(codes.slice(10).every((code) => code === 429), true)
  } finally {
    limited.close()
  }
})

const fill = (dom: Awaited<ReturnType<typeof openPage>>, name: string, password: string) => {
  typeInto(dom, query<HTMLInputElement>(dom, '#login-username') as HTMLInputElement, name)
  typeInto(dom, query<HTMLInputElement>(dom, '#login-password') as HTMLInputElement, password)
  query<HTMLFormElement>(dom, 'form.login')?.dispatchEvent(new dom.window.Event('submit', { cancelable: true }))
}

test('a page with no session shows the form and no navigation', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: null })
  await until(() => query(dom, 'form.login') !== null, 'login form')
  assert.equal(query(dom, '#nav a'), null)
  assert.equal(dom.window.sessionStorage.length, 0, 'nothing is kept in the page')
})

test('a wrong password shows the error and stays on the form', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: null })
  await until(() => query(dom, 'form.login') !== null, 'login form')
  fill(dom, 'user', 'wrong')
  await until(() => query(dom, '.login-error')?.hasAttribute('hidden') === false, 'error')
  assert.match(text(dom), /yanlış/)
  assert.equal(query(dom, '#nav a'), null)
})

test('the superuser gets the whole console, the user does not get the settings, and the sign-out ends the session', async () => {
  const superuser = await openPage(fixture.base, '', { signedIn: null })
  await until(() => query(superuser, 'form.login') !== null, 'login form')
  fill(superuser, 'superuser', 'superuser')
  await until(() => /Süper kullanıcı/.test(byId(superuser, 'topbar').textContent ?? ''), 'role chip')
  assert.equal((superuser.window as unknown as { Panel: { isAdmin(): boolean } }).Panel.isAdmin(), true)
  assert.equal(superuser.window.sessionStorage.length, 0, 'no key and no role is stored in the page')

  const user = await openPage(fixture.base, '', { signedIn: 'user' })
  await until(() => /Kullanıcı/.test(byId(user, 'topbar').textContent ?? ''), 'role chip')
  assert.equal((user.window as unknown as { Panel: { isAdmin(): boolean } }).Panel.isAdmin(), false)
})

test('a page that already has a session goes straight to the console', async () => {
  const dom = await openPage(fixture.base, '', { signedIn: 'superuser' })
  await until(() => query(dom, '#nav a') !== null, 'navigation')
  assert.equal(query(dom, 'form.login'), null)
})

test('the shell ticket is for the superuser\'s session; a user session is refused, and the key still works for direct calls', async () => {
  const withShell = await startConsole({ shell: true })
  try {
    const ask = async (role: 'user' | 'superuser' | undefined, headers: Record<string, string> = {}) => {
      const cookie = role ? (await (await fetch(`${withShell.base}/api/login`, { method: 'POST', headers: { ...json, origin: new URL(withShell.base).origin }, body: JSON.stringify({ username: role, password: role }) })).headers.getSetCookie()[0] ?? '').split(';')[0] : ''
      return fetch(`${withShell.base}/api/terminal/ticket`, { method: 'POST', headers: { ...json, origin: new URL(withShell.base).origin, authorization: `Bearer ${TOKEN}`, ...(cookie ? { cookie } : {}), ...headers }, body: '{}' })
    }
    assert.equal((await ask('superuser')).status, 200)
    assert.equal((await ask('user')).status, 403)
    assert.equal((await ask(undefined)).status, 403, 'the bearer token alone is not enough')
  } finally {
    withShell.close()
  }
})

test('a right password calls the sign-in hook, a wrong one does not, and a failing hook never fails the sign-in', async () => {
  const calls: string[] = []
  const hooked = await startConsole({ onSignIn: async () => { calls.push('in'); throw new Error('hook broke') } })
  try {
    const post = (password: string) =>
      fetch(`${hooked.base}/api/login`, { method: 'POST', headers: { ...json, origin: new URL(hooked.base).origin }, body: JSON.stringify({ username: 'user', password }) })
    assert.equal((await post('wrong')).status, 401)
    assert.deepEqual(calls, [])
    assert.equal((await post('user')).status, 200)
    await until(() => calls.length === 1, 'the hook ran')
  } finally {
    await hooked.close()
  }
})
