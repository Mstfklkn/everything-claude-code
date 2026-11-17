import { createApi } from './api.js'
import { mount } from './graph-web.js'
import { el } from './dom.js'

// The token travels in the URL fragment, which the browser never sends to any server.
// It is then kept for this tab only and removed from the address bar and history.
const KEY = 'graphify-web-token'
const fromUrl = new URLSearchParams(location.hash.slice(1)).get('token')
const read = () => { try { return sessionStorage.getItem(KEY) } catch { return null } }
if (fromUrl) {
  try { sessionStorage.setItem(KEY, fromUrl) } catch { /* private mode: the token then lives only until reload */ }
  history.replaceState(null, '', location.pathname + location.search)
}
const token = fromUrl || read()
const root = document.getElementById('app')

if (!token) {
  root.replaceChildren(el('p', { class: 'gw-error', role: 'alert' }, 'Anahtar yok. Adresi sunucunun yazdırdığı tam bağlantıyla açın (…/#token=…).'))
} else {
  mount(root, { api: createApi(token) })
}
