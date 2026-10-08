'use strict'

// Rules and contexts: the Markdown files in rules/ and contexts/, edited as plain text.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const GROUPS = {
    kurallar: { group: 'rules', title: 'Kurallar', subtitle: 'rules/ klasöründeki kural dosyaları (kod stili, güvenlik, test…). Eklentiyle gelen oturumlar bunları okur.' },
    baglamlar: { group: 'contexts', title: 'Bağlamlar', subtitle: 'contexts/ klasöründeki çalışma bağlamları (geliştirme, araştırma, inceleme).' },
  }
  const PLUGIN_NOTE = 'Değişiklik diğer Claude Code oturumlarında eklenti güncellenene kadar görünmez.'

  function page(segment) {
    const { group, title, subtitle } = GROUPS[segment]
    return async ({ query }) => {
      const docs = await P.api('GET', `/api/docs/${group}`)
      const header = ui.pageHeader({ title, subtitle })
      const tabs = P.settingsHub.tabs(segment)
      if (docs.length === 0) return { node: el('div', { className: 'content-inner' }, header, tabs, ui.card({}, ui.empty({ icon: 'empty', title: 'Dosya yok', text: `${group}/ klasöründe Markdown dosyası bulunamadı.` }))) }

      const wanted = query.get('dosya')
      const name = docs.some((d) => d.name === wanted) ? wanted : docs[0].name
      const select = ui.select(docs.map((d) => ({ value: d.name, label: `${d.name} — ${d.title}` })), { name: 'doc' })
      select.value = name
      select.onchange = () => P.go(`#/ayarlar/${segment}?dosya=${select.value}`)

      const doc = await P.api('GET', `/api/docs/${group}/${name}`)
      const editor = ui.textarea({ name: 'content', className: 'textarea code', value: doc.content, rows: 24, spellcheck: false })
      const status = el('div')
      const diffBox = el('div')
      const save = ui.button({ label: 'Kaydet', variant: 'primary', icon: 'check', onClick: async () => {
        P.clear(status)
        if (!P.state.adminKey) { status.append(ui.banner('error', P.settingsHub.NEEDS_ADMIN)); return }
        if (!(await P.dialog({ title: 'Dosyayı kaydet', body: `${group}/${name}.md dosyasının tamamı değiştirilecek. Bu metin eklentiyi kuran oturumlarda talimat olarak okunur.`, confirmLabel: 'Kaydet' }))) return
        save.disabled = true
        try {
          await P.api('PUT', `/api/docs/${group}/${name}`, { etag: doc.etag, content: editor.value, confirm: true }, { admin: true })
          P.toast(`Kaydedildi. ${PLUGIN_NOTE}`)
          P.go(`#/ayarlar/${segment}?dosya=${name}`)
        } catch (error) {
          status.append(ui.banner('error', error.message))
          save.disabled = false
        }
      } })
      const showDiff = ui.button({ label: 'Git farkı', icon: 'diff', onClick: async () => {
        P.clear(diffBox)
        const { diff } = await P.api('GET', `/api/docs/${group}/${name}/diff`)
        diffBox.append(diff ? ui.code(diff, { dark: true }) : ui.empty({ icon: 'check', title: 'Fark yok', text: 'Dosya son commit ile aynı (ya da git bilgisi alınamadı).' }))
      } })

      return {
        node: el('div', { className: 'content-inner' }, header, tabs,
          ui.card({ title: 'Dosya', actions: ui.gitChip(doc.state) }, ui.field({ label: 'Dosya seçin', control: select }), ui.field({ label: 'İçerik', hint: 'Dosyanın tamamı kaydedilir. Sır (anahtar, parola) yazmayın; kayıt bunları reddeder.', control: editor }), status, el('div', { className: 'edit-footer' }, save, showDiff, el('span', { className: 'muted', textContent: PLUGIN_NOTE })), diffBox)),
      }
    }
  }

  for (const segment of Object.keys(GROUPS)) P.route(new RegExp(`^/ayarlar/${segment}$`), page(segment))
})()
