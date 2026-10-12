'use strict'

// The sign-in screen. Two fixed accounts: "user" and "superuser". The server checks the password and keeps the
// session (an HttpOnly cookie the page cannot read); the page only learns the role and shows or hides what it may use.
;(() => {
  const P = globalThis.Panel
  const { el, clear, $ } = P
  const ROLES = ['user', 'superuser']
  const login = (P.login = {})

  login.ROLE_LABEL = { user: 'Kullanıcı', superuser: 'Süper kullanıcı' }

  /** The role of the session this browser already has, or '' when there is none (or the server cannot be asked). */
  login.restore = async () => {
    try {
      const { role } = await P.api('GET', '/api/session')
      return ROLES.includes(role) ? role : ''
    } catch {
      return ''
    }
  }

  login.signOut = async () => {
    try {
      await P.api('POST', '/api/logout', {})
    } catch {
      // the session ends at the server anyway when it runs out; the page is reloaded either way
    }
    location.reload()
  }

  /** The server no longer knows this session (it ended or the panel restarted): start over at the sign-in. */
  login.expired = () => {
    location.reload()
    return new Promise(() => {})
  }

  login.applyRole = (role) => {
    P.state.role = role
  }

  /** Shows the form and resolves with the role once the server accepts the password. */
  login.show = () =>
    new Promise((resolve) => {
      const username = el('input', { type: 'text', className: 'input', id: 'login-username', name: 'username', attrs: { autocomplete: 'username', 'aria-label': 'Kullanıcı adı', autocapitalize: 'none', spellcheck: 'false', maxlength: '200' } })
      const password = el('input', { type: 'password', className: 'input', id: 'login-password', name: 'password', attrs: { autocomplete: 'current-password', 'aria-label': 'Şifre', maxlength: '200' } })
      const error = el('p', { className: 'login-error', hidden: true, attrs: { role: 'alert' } })
      const submit = el('button', { type: 'submit', className: 'btn primary', textContent: 'Giriş yap' })

      const form = el(
        'form',
        { className: 'gate login', attrs: { autocomplete: 'on' } },
        P.icon('lock', 40),
        el('h1', { textContent: 'Giriş yap' }),
        el('p', { className: 'muted', textContent: 'Kullanıcı adı ve şifrenizle oturum açın.' }),
        P.ui.field({ label: 'Kullanıcı adı', control: username, id: 'login-username' }),
        P.ui.field({ label: 'Şifre', control: password, id: 'login-password' }),
        error,
        submit,
      )
      form.onsubmit = async (event) => {
        event.preventDefault()
        submit.disabled = true
        error.hidden = true
        try {
          const { role } = await P.api('POST', '/api/login', { username: username.value.trim(), password: password.value })
          if (!ROLES.includes(role)) throw new Error('Beklenmeyen yanıt.')
          resolve(role)
        } catch (failure) {
          error.textContent = failure.message
          error.hidden = false
          password.value = ''
          password.focus()
        } finally {
          submit.disabled = false
        }
      }
      clear($('content'))
      $('content').append(form)
      username.focus()
    })
})()
