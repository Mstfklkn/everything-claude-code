'use strict'

// Editing controls of the agent graph: subagents, skills and new agents.
// Every change goes through the same item routes as the edit page, so lint, etags and the risk check all apply.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P

  const labelOf = (id) => (id.startsWith('builtin-') ? `${id} (yerleşik)` : id)

  /** Rewrites list fields of an agent file, using the file's current etag. */
  async function saveFields(name, fields) {
    const item = await P.api('GET', `/api/items/agent/${name}`)
    return P.api('PUT', `/api/items/agent/${name}`, { etag: item.etag, fields, confirmRisky: false })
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
    const apply = async (fields, message) => {
      P.clear(status)
      try {
        await saveFields(node.id, fields)
        P.toast(message)
        onSaved()
      } catch (error) {
        status.append(ui.banner('error', error.message))
      }
    }
    const withoutDelegate = (name) => node.delegates.filter((d) => d !== name)
    const withoutSkill = (name) => node.skills.filter((s) => s !== name)
    const freeSkills = graph.skills.map((skill) => skill.name).filter((name) => !node.skills.includes(name))

    return el(
      'div',
      { className: 'graph-edit' },
      el('h3', { textContent: 'Alt ajanlar' }),
      chipRow(node.delegates, 'remove-delegate', (name) => apply({ delegates: withoutDelegate(name) }, `${name} alt ajanlardan çıkarıldı.`)),
      node.blockedReason
        ? el('p', { className: 'muted', textContent: node.blockedReason })
        : picker({ name: 'add-delegate', choices: node.candidates, label: 'Alt ajan seçin', buttonLabel: 'Alt ajan ekle', onAdd: (name) => apply({ delegates: [...node.delegates, name] }, `${name} alt ajan olarak eklendi.`) }),
      el('h3', { textContent: 'Skill\'ler' }),
      chipRow(node.skills, 'remove-skill', (name) => apply({ skills: withoutSkill(name) }, `${name} skill'i kaldırıldı.`)),
      picker({ name: 'add-skill', choices: freeSkills, label: 'Skill seçin', buttonLabel: 'Skill ata', onAdd: (name) => apply({ skills: [...node.skills, name] }, `${name} skill'i atandı.`) }),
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
      P.state.items = await P.api('GET', '/api/items')
      const owner = parents.find((node) => node.id === parent.value)
      if (owner) {
        try {
          await saveFields(owner.id, { delegates: [...owner.delegates, agentName] })
        } catch (error) {
          P.toast(`${agentName} oluşturuldu ama ${owner.id} altına bağlanamadı: ${error.message}`, { kind: 'error' })
        }
      }
      P.toast(`${agentName} oluşturuldu.`)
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
