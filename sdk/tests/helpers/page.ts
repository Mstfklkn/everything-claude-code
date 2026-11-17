import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

/** Stand-ins for what jsdom does not have. Tests can override any of them. */
export interface PageOptions {
  readonly extra?: (win: Record<string, unknown>) => void
  /** The role the page starts signed in as. Default superuser; null leaves the sign-in screen showing. */
  readonly signedIn?: 'user' | 'superuser' | null
}

const opened: JSDOM[] = []

/** Loads the console page from a running server, runs its scripts in the order of index.html, and returns the DOM. */
export async function openPage(base: string, hash: string, options: PageOptions = {}): Promise<JSDOM> {
  const html = await (await fetch(base + '/')).text()
  const dom = new JSDOM(html, { url: `${base}/${hash}`, runScripts: 'outside-only', pretendToBeVisual: true })
  opened.push(dom)
  const win = dom.window as unknown as Record<string, unknown>
  win.TextDecoder = TextDecoder
  win.scrollTo = () => {}
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  win.ResizeObserver = class { observe() {} disconnect() {} }
  // jsdom has no cookie jar for these calls, so this stands in for the browser: it keeps the cookies the server sets,
  // sends them back, and names the origin on every write, as a browser does.
  let cookies: Readonly<Record<string, string>> = {}
  const remember = (response: Response): void => {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const at = pair.indexOf('=')
      const value = pair.slice(at + 1)
      cookies = value === '' ? Object.fromEntries(Object.entries(cookies).filter(([name]) => name !== pair.slice(0, at))) : { ...cookies, [pair.slice(0, at)]: value }
    }
  }
  win.fetch = async (input: string, init?: RequestInit & { signal?: AbortSignal }) => {
    // jsdom's AbortSignal is not Node's, so bridge it.
    const bridge = new AbortController()
    init?.signal?.addEventListener('abort', () => bridge.abort())
    const headers = new Headers(init?.headers)
    const jar = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
    if (jar) headers.set('cookie', jar)
    if (init?.method && !['GET', 'HEAD'].includes(init.method) && !headers.has('origin')) headers.set('origin', new URL(base).origin)
    const response = await fetch(new URL(input, base), { ...init, headers, signal: bridge.signal })
    remember(response)
    return response
  }
  // Most pages are tested as someone already signed in as the superuser; the login tests pass `signedIn: null`.
  const role = options.signedIn === undefined ? 'superuser' : options.signedIn
  if (role !== null) {
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(base).origin }, body: JSON.stringify({ username: role, password: role }) })
    assert.equal(login.status, 200, `the test sign-in as ${role} was refused`)
    remember(login)
  }
  options.extra?.(win)

  const sources = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1])
  assert.ok(sources.length > 0, 'index.html loads no scripts')
  for (const source of sources) dom.window.eval(await (await fetch(base + source)).text())
  return dom
}

/** Closes every page opened so far; call it after each test so timers stop. */
export function closePages(): void {
  for (const dom of opened.splice(0)) dom.window.close()
}

export async function until(check: () => boolean, label: string, ms = 4000): Promise<void> {
  for (let waited = 0; waited < ms; waited += 20) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail(`timed out waiting for: ${label}`)
}

export const text = (dom: JSDOM): string => dom.window.document.body.textContent ?? ''
export const byId = (dom: JSDOM, id: string): HTMLElement => dom.window.document.getElementById(id) as HTMLElement
export const query = <T extends Element = HTMLElement>(dom: JSDOM, selector: string): T | null => dom.window.document.querySelector<T>(selector)

/** Clicks the first button or link whose text matches. */
export function click(dom: JSDOM, label: string | RegExp, selector = 'button, a'): void {
  const matches = (value: string) => (typeof label === 'string' ? value.trim() === label : label.test(value))
  const target = [...dom.window.document.querySelectorAll<HTMLElement>(selector)].find((el) => matches(el.textContent ?? '') && !(el as HTMLButtonElement).disabled)
  assert.ok(target, `no enabled element "${label}"`)
  target.click()
}

/** Waits for the page to show its first content. */
export const ready = (dom: JSDOM) => until(() => query(dom, '.content-inner') !== null || query(dom, '.gate') !== null, 'first page')

/** Sets a field the way a user would, and fires the event the page listens to. */
export function type(dom: JSDOM, element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  element.value = value
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
}
