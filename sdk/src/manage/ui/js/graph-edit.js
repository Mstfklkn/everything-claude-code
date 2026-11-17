'use strict'

// Editing controls of the agent graph: subagents, skills and new agents.
// Every change goes through the same item routes as the edit page, so lint, etags and the risk check all apply.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const labelOf = (id) => (id.startsWith('builtin-') ? `${id} (yerleşik)` : id)

  /**
   * Adds or removes ONE name in a list field of an agent file. The list is built from the file as it is now (read with
   * its etag just before the write), so names the graph could not resolve, or that were added elsewhere since the
   * page loaded, are kept.
   */
  async function changeList(agent, field, { add, remove }) {
    const item = await P.api('GET', `/api/items/agent/${agent}`)
    const current = Array.isArray(item.fields[field]) ? item.fields[field] : []
    const next = remove === undefined ? (current.includes(add) ? current : [...current, add]) : current.filter((name) => name !== remove)
    return P.api('PUT', `/api/items/agent/${agent}`, { etag: item.etag, fields: { [field]: next }, confirmRisky: false })
  }

  const chipRow = (names, prefix, onRemove) =>
    el(
      'div',
      { className: 'graph-link-row' },
      names.map((name) =>
        el('span', { className: 'chip' }, name, el('button', { type: 'button', className: 'chip-x', textContent: '×', title: `${name} çıkar`, attrs: { 'aria-label': `${name} çıkar` }, dataset: { testid: `${prefix}-${name}` }, onclick: () => onRemove(name) })),
      ),
    )

  function picker({ name, choices, label, buttonLabel, onAdd }) {
    if (choices.length === 0) return el('p', { className: 'muted', textContent: 'Eklenebilecek seçenek yok.' })
    const select = ui.select([{ value: '', label }, ...choices.map((id) => ({ value: id, label: labelOf(id) }))], { name })
    return el('div', { className: 'graph-pick' }, select, ui.button({ label: buttonLabel, small: true, onClick: () => select.value && onAdd(select.value) }))
  }

  /** Subagent and skill editors for one agent. `onSaved` redraws the graph. */
  function controls(node, graph, { onSaved }) {
    const status = el('div')
    const apply = async (field, change, message) => {
      P.clear(status)
      try {
        await changeList(node.id, field, change)
        P.toast(message)
        onSaved()
      } catch (error) {
        status.append(ui.banner('error', error.message))
      }
    }
    const freeSkills = graph.skills.map((skill) => skill.name).filter((name) => !node.skills.includes(name))

    return el(
      'div',
      { className: 'graph-edit' },
      el('h3', { textContent: 'Alt ajanlar' }),
      chipRow(node.delegates, 'remove-delegate', (name) => apply('delegates', { remove: name }, `${name} alt ajanlardan çıkarıldı.`)),
      node.blockedReason
        ? el('p', { className: 'muted', textContent: node.blockedReason })
        : picker({ name: 'add-delegate', choices: node.candidates, label: 'Alt ajan seçin', buttonLabel: 'Alt ajan ekle', onAdd: (name) => apply('delegates', { add: name }, `${name} alt ajan olarak eklendi.`) }),
      el('h3', { textContent: 'Skill\'ler' }),
      chipRow(node.skills, 'remove-skill', (name) => apply('skills', { remove: name }, `${name} skill'i kaldırıldı.`)),
      picker({ name: 'add-skill', choices: freeSkills, label: 'Skill seçin', buttonLabel: 'Skill ata', onAdd: (name) => apply('skills', { add: name }, `${name} skill'i atandı.`) }),
      status,
    )
  }

  /** The "new agent" form. It may attach the agent to an orchestrator that can take another subagent. */
  function addForm(graph, { onCreated, onCancel }) {
    const status = el('div')
    const name = ui.input({ name: 'new-name', placeholder: 'ornek-ajan', autocomplete: 'off' })
    const description = ui.input({ name: 'new-description', placeholder: 'Ne yapar ve ne zaman kullanılır' })
    const role = ui.input({ name: 'new-role', placeholder: 'Tek cümlelik rol, örn. dikkatli bir SQL gözden geçiricisi' })
    const parents = graph.nodes.filter((node) => node.kind === 'agent' && !node.blockedReason)
    const parent = ui.select([{ value: '', label: '(yok, bağımsız ajan)' }, ...parents.map((node) => ({ value: node.id, label: node.id }))], { name: 'new-parent' })

    const create = ui.button({ label: 'Oluştur', variant: 'primary', icon: 'add', onClick: async () => {
      P.clear(status)
      create.disabled = true
      const agentName = name.value.trim()
      try {
        await P.api('POST', '/api/items/agent', { name: agentName, description: description.value.trim(), role: role.value.trim() })
      } catch (error) {
        status.append(ui.banner('error', error.message))
        create.disabled = false
        return
      }
      // The agent exists from here on: nothing below may leave the form stuck or report a false success.
      P.state.items = await P.api('GET', '/api/items').catch(() => P.state.items)
      const owner = parents.find((node) => node.id === parent.value)
      const linkError = owner ? await changeList(owner.id, 'delegates', { add: agentName }).then(() => null, (error) => error) : null
      if (linkError) P.toast(`${agentName} oluşturuldu ama ${owner.id} altına bağlanamadı: ${linkError.message}`, { kind: 'error' })
      else P.toast(`${agentName} oluşturuldu.`)
      onCreated(agentName)
    } })

    return ui.card(
      { title: 'Yeni ajan' },
      el('p', { className: 'muted', textContent: 'Yeni ajan salt okunur araçlarla (Read, Grep, Glob) oluşur. Araçları sonra düzenleyebilirsiniz.' }),
      ui.field({ label: 'Ad', hint: 'küçük harf, rakam ve tire', control: name }),
      ui.field({ label: 'Açıklama', control: description }),
      ui.field({ label: 'Rol', control: role }),
      ui.field({ label: 'Üst orkestratör', hint: 'Seçilirse yeni ajan onun alt ajanı olur.', control: parent }),
      status,
      el('div', { className: 'btn-row' }, create, ui.button({ label: 'Vazgeç', variant: 'text', onClick: onCancel })),
    )
  }

  P.graphEdit = { controls, addForm }
})()
