import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

/** Stand-ins for what jsdom does not have. Tests can override any of them. */
export interface PageOptions {
  readonly extra?: (win: Record<string, unknown>) => void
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
  win.fetch = (input: string, init?: RequestInit & { signal?: AbortSignal }) => {
    // jsdom's AbortSignal is not Node's, so bridge it.
    const bridge = new AbortController()
    init?.signal?.addEventListener('abort', () => bridge.abort())
    return fetch(new URL(input, base), { ...init, signal: bridge.signal })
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
