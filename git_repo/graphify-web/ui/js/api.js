// The five calls the view needs. A host panel can pass its own object with the same shape
// (same method names, same JSON), so the view never knows where the data comes from.
export function createApi(token, base = '') {
  const get = async (path, params = {}, asText = false) => {
    const query = new URLSearchParams(params).toString()
    const res = await fetch(`${base}${path}${query ? `?${query}` : ''}`, { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw Object.assign(new Error(body.error || `İstek başarısız (${res.status})`), { status: res.status })
    }
    return asText ? res.text() : res.json()
  }
  return {
    summary: () => get('/api/summary'),
    graph: (limit) => get('/api/graph', { limit }),
    search: (q) => get('/api/search', { q }),
    node: (id) => get('/api/node', { id }),
    path: (from, to) => get('/api/path', { from, to }),
    report: () => get('/api/report', {}, true),
  }
}
