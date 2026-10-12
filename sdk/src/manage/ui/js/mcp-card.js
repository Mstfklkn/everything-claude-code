'use strict'

// The MCP bridge registration card, shared by the Connections page and the MCP page.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const needsKey = 'Bu işlem süper kullanıcı gerektirir. `superuser` hesabıyla giriş yapın.'
  const adminOk = () => P.isAdmin()

  /** Asks first; the action only runs after the person confirms, and a failure becomes a toast. */
  async function confirmed(options, action, done) {
    if (!(await P.dialog(options))) return
    try {
      const result = await action()
      done?.(result)
    } catch (error) {
      P.toast(error.message, { kind: 'error' })
    }
  }

  /** State, facts and the register / remove buttons. `reload` redraws the page after a change. */
  function body(mcp, reload) {
    if (!mcp.available) return [ui.banner('warning', `Claude Code komutu bulunamadı (${mcp.detail || 'claude'}). MCP kaydı için Claude Code kurulu olmalı.`)]
    const state = mcp.registered ? (mcp.connected ? ui.chip('Kayıtlı ve bağlı', 'success') : ui.chip('Kayıtlı, bağlanamıyor', 'error')) : ui.chip('Kayıtlı değil', 'neutral')
    const register = ui.button({ label: mcp.registered ? 'Yeniden kaydet' : 'Kaydet', icon: 'add', variant: 'primary', disabled: !adminOk(), title: adminOk() ? '' : needsKey, onClick: () => confirmed({ title: 'MCP köprüsünü kaydet', body: 'Kullanıcı düzeyindeki Claude Code yapılandırmasına (~/.claude.json) "local-agents" adlı bir MCP sunucusu eklenir. Bu depodaki ajanlar tüm projelerinizden araç olarak çağrılabilir olur.', confirmLabel: 'Kaydet' }, () => P.api('POST', '/api/mcp/register', { confirm: true }, { admin: true }), () => { P.toast('MCP köprüsü kaydedildi. Açık Claude Code oturumlarını yeniden başlatın.'); reload() }) })
    const remove = ui.button({ label: 'Kaydı kaldır', icon: 'close', variant: 'danger', disabled: !adminOk() || !mcp.registered, title: adminOk() ? '' : needsKey, onClick: () => confirmed({ title: 'MCP kaydını kaldır', body: '"local-agents" kaydı kullanıcı yapılandırmasından silinir.', confirmLabel: 'Kaldır', danger: true }, () => P.api('POST', '/api/mcp/remove', { confirm: true }, { admin: true }), () => { P.toast('MCP kaydı kaldırıldı.'); reload() }) })
    return [
      mcp.pathMismatch ? ui.banner('warning', 'Kayıt başka bir klasörü gösteriyor. "Yeniden kaydet" ile bu depoya yönlendirin.') : null,
      el('div', { className: 'chip-list' }, state),
      ui.kv([['Ad', el('code', { textContent: 'local-agents' })], ['Kapsam', 'Kullanıcı (tüm projeler)'], ['Komut', mcp.detail ? el('code', { textContent: `npm ${mcp.detail}` }) : null]]),
      el('p', { className: 'muted', textContent: "Köprü, ajan API'si çalışırken kullanılabilir. Ajanlar yalnızca bu depoyu görür; görev metninde gereken her şeyi verin." }),
      el('div', { className: 'btn-row' }, register, remove),
    ]
  }

  P.mcpCard = { body, confirmed, needsKey }
})()
