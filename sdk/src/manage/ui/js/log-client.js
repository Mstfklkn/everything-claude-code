'use strict'

// Sends the events of the terminal drawer to the panel's log (POST /api/log). Fire and forget: a failure
// never reaches the person, and what is sent is only the event name and a short detail, never a task text.
;(() => {
  const P = globalThis.Panel

  P.logEvent = (event, detail = '') => {
    if (!P.state.role) return
    P.api('POST', '/api/log', { event, detail: String(detail).slice(0, 200) }).catch(() => {})
  }
})()
