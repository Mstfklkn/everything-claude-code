'use strict'

// Teams: a leader plans tasks for the members, the person approves, the members run them (read-only).
// Planning and running start the `sdk:team` command; the page only reads the stored runs.
;(() => {
  const P = globalThis.Panel
  const { el, ui } = P
  const CONFIRM_WORD = 'ONAYLA'
  const POLL_MS = 2500
  const MAX_GOAL = 2000

  const RUN_STATUS = {
    planning: ['Planlanıyor', 'info'],
    planned: ['Planlandı', 'warning'],
    running: ['Çalışıyor', 'info'],
    done: ['Bitti', 'success'],
    failed: ['Başarısız', 'error'],
    cancelled: ['İptal edildi', 'warning'],
  }
  const TASK_STATUS = {
    pending: ['Bekliyor', 'neutral'],
    running: ['Çalışıyor', 'info'],
    done: ['Bitti', 'success'],
    failed: ['Başarısız', 'error'],
    skipped: ['Atlandı', 'warning'],
  }
  const chip = (table, status) => ui.chip(...(table[status] || [status, 'neutral']))
  const usd = (value) => `$${Number(value).toFixed(2)}`
  const busy = (activity) => activity && activity.state === 'running'

  const apiNote = () => ui.banner('info', 'Takım koşuları ajanlarını ajan API\'sinde çalıştırır: planlamadan önce API\'nin çalıştığından emin olun (npm run sdk:serve; durum çubuğundaki "Ajan API" noktası yeşil olmalı).')
  const disabledNote = () =>
    ui.banner('info', 'Planlama ve çalıştırma kapalı; takımları ve koşuları yalnızca okuyabilirsiniz. Açmak için paneli ./start-panel.sh --teams ile başlatın.')

  /** Output of the team command, as plain text. */
  const activityCard = (activity) => {
    if (!activity || activity.state === 'idle') return null
    const title = activity.kind === 'plan' ? 'Plan komutu' : 'Çalıştırma komutu'
    const status = busy(activity) ? ui.chip('Çalışıyor', 'info') : activity.exitCode === 0 ? ui.chip('Bitti', 'success') : ui.chip(`Çıkış kodu ${activity.exitCode ?? '—'}`, 'error')
    return ui.card({ title, actions: status }, activity.lines.length > 0 ? ui.code(activity.lines.join('\n')) : el('p', { className: 'muted', textContent: 'Henüz çıktı yok.' }))
  }

  /** Asks for the goal and, after a confirmation, has the leader plan. */
  async function planDialog(team, maxCostUsd) {
    const goal = ui.textarea({ name: 'goal', rows: 5, placeholder: 'Takımın ne yapmasını istiyorsunuz? Üyeler yalnızca bu deponun dosyalarını görür.' })
    const body = el('div', { className: 'stack' },
      ui.banner('warning', `Lider ajan (${team.leader}) hedefi görevlere böler; bu model kullanımı harcar. Planlama yalnızca planı çıkarır, görevler siz onaylayana kadar çalışmaz.`),
      ui.field({ label: 'Hedef', control: goal, hint: `En çok ${MAX_GOAL} karakter. Tire (-) ile başlayamaz.` }))
    if (!(await P.dialog({ title: `${team.name}: planla`, body, confirmLabel: 'Planla' }))) return false
    await P.api('POST', `/api/teams/${team.name}/plan`, { goal: goal.value, confirm: true }, { admin: true })
    return true
  }

  /** Shows the worst-case cost and, after a typed confirmation, runs the plan. */
  async function runDialog(run, worstCaseUsd, maxCostUsd) {
    const body = el('div', { className: 'stack' },
      ui.banner('warning', `${run.tasks.length} görev çalışacak. En kötü durum maliyeti ${usd(worstCaseUsd)} (sınır ${usd(maxCostUsd)}). Ajanlar salt okunur çalışır.`))
    if (!(await P.dialog({ title: 'Planı çalıştır', body, confirmLabel: 'Çalıştır', requireText: CONFIRM_WORD, danger: true }))) return false
    await P.api('POST', `/api/team-runs/${run.id}/run`, { confirm: true }, { admin: true })
    return true
  }

  async function cancelActivity() {
    if (!(await P.dialog({ title: 'İptal et', body: 'Çalışan takım komutu durdurulur; çalışan ajan koşuları iptal edilir.', confirmLabel: 'İptal et', danger: true }))) return false
    await P.api('POST', '/api/team-activity/cancel', { confirm: true }, { admin: true })
    return true
  }

  const guarded = async (action, after) => {
    if (!P.isAdmin()) return P.toast('Bu işlem süper kullanıcı gerektirir. `superuser` hesabıyla giriş yapın.', { kind: 'error' })
    try {
      if (await action()) {
        P.toast('Başlatıldı.')
        after()
      }
    } catch (error) {
      P.toast(error.message, { kind: 'error' })
    }
  }

  // /api/teams does not carry the running command: its output needs the administrator key, so it has its own call.
  const IDLE = { state: 'idle', lines: [] }
  const loadTeams = async () => {
    const [info, activity] = await Promise.all([P.api('GET', '/api/teams'), P.isAdmin() ? P.api('GET', '/api/team-activity', undefined, { admin: true }).catch(() => IDLE) : IDLE])
    return { ...info, activity }
  }

  P.route(/^\/takimlar$/, async () => {
    const holder = el('div', { className: 'stack' })
    let timer = null
    const load = async () => {
      const [info, runs] = await Promise.all([loadTeams(), P.api('GET', '/api/team-runs', undefined, { admin: true })])
      const writable = info.writable && P.state.meta.teamsEnabled
      P.clear(holder)
      holder.append(
        writable ? apiNote() : disabledNote(),
        activityCard(info.activity),
        ui.card({ title: 'Takımlar' },
          info.teams.length === 0
            ? ui.empty({ icon: 'empty', title: 'Takım yok', text: 'teams/ klasörüne bir <ad>.json ekleyin ya da `npm run sdk:team -- create` kullanın.' })
            : el('div', { className: 'stack' }, info.teams.map((team) =>
                el('div', { className: 'card-body' },
                  el('h3', { textContent: team.name }),
                  el('p', { className: 'muted', textContent: team.description }),
                  ui.kv([['Lider', team.leader], ['Üyeler', ui.chips(team.members)]]),
                  el('div', { className: 'btn-row', dataset: { gap: 'top' } },
                    ui.button({ label: 'Planla', icon: 'play', variant: 'primary', disabled: !writable || busy(info.activity), onClick: () => guarded(() => planDialog(team, info.maxCostUsd), poll) }),
                    busy(info.activity) ? ui.button({ label: 'İptal et', icon: 'stop', variant: 'danger', onClick: () => guarded(cancelActivity, poll) }) : null))))),
        el('section', { className: 'card' }, ui.table({
          columns: [
            { label: 'Koşu', render: (r) => el('span', { className: 'run-row-id', textContent: r.id.slice(0, 8) }) },
            { label: 'Takım', render: (r) => r.team },
            { label: 'Durum', render: (r) => chip(RUN_STATUS, r.status) },
            { label: 'Hedef', render: (r) => el('div', { className: 'clamp', textContent: r.goal }) },
            { label: 'Görevler', className: 'nowrap', render: (r) => `${r.tasks.filter((t) => t.status === 'done').length} / ${r.tasks.length}` },
            { label: 'Güncelleme', className: 'nowrap', render: (r) => P.format.ago(r.updatedAt) },
          ],
          rows: runs,
          onRow: (r) => P.go(`#/takimlar/${r.id}`),
          empty: ui.empty({ icon: 'runs', title: 'Henüz koşu yok', text: 'Bir takımda Planla ile başlayın.' }),
        })))
      clearTimeout(timer)
      if (busy(info.activity)) timer = setTimeout(poll, POLL_MS)
    }
    const poll = () => load().catch((error) => P.toast(error.message, { kind: 'error' }))
    await load()
    const node = el('div', { className: 'content-inner' },
      ui.pageHeader({ title: 'Takımlar', subtitle: 'Bir lider hedefi görevlere böler, siz onaylarsınız, üyeler görevleri çalıştırır.', actions: [ui.button({ label: 'Yenile', icon: 'refresh', onClick: poll })] }),
      holder)
    return { node, cleanup: () => clearTimeout(timer) }
  })

  P.route(/^\/takimlar\/([0-9a-f-]+)$/, async ({ match }) => {
    const id = match[1]
    const holder = el('div', { className: 'stack' })
    const actions = el('div', { className: 'btn-row' })
    let timer = null
    const draw = async () => {
      const [found, info] = await Promise.all([P.api('GET', `/api/team-runs/${id}`, undefined, { admin: true }), loadTeams()])
      const { run, worstCaseUsd } = found
      const writable = info.writable && P.state.meta.teamsEnabled
      P.clear(actions)
      if (run.status === 'planned') actions.append(ui.button({ label: 'Çalıştır', icon: 'play', variant: 'primary', disabled: !writable || busy(info.activity), onClick: () => guarded(() => runDialog(run, worstCaseUsd, info.maxCostUsd), poll) }))
      if (busy(info.activity) && info.activity.runId === id) actions.append(ui.button({ label: 'İptal et', icon: 'stop', variant: 'danger', onClick: () => guarded(cancelActivity, poll) }))
      P.clear(holder)
      holder.append(
        writable ? apiNote() : disabledNote(),
        ui.card({ title: 'Özet', actions: chip(RUN_STATUS, run.status) },
          ui.kv([['Koşu', el('code', { textContent: run.id })], ['Takım', run.team], ['Oluşturulma', P.format.dateTime(run.createdAt)], ['En kötü durum maliyeti', usd(worstCaseUsd)]])),
        ui.card({ title: 'Hedef' }, ui.code(run.goal)),
        run.summary ? ui.card({ title: 'Plan' }, el('p', { textContent: run.summary })) : null,
        run.tasks.length > 0 ? el('section', { className: 'card' }, ui.table({
          columns: [
            { label: 'Görev', render: (t) => el('div', {}, el('strong', { textContent: t.id }), el('div', { className: 'muted clamp', textContent: t.title })) },
            { label: 'Ajan', render: (t) => t.agent },
            { label: 'Sonra', render: (t) => (t.dependsOn.length > 0 ? t.dependsOn.join(', ') : '—') },
            { label: 'Durum', render: (t) => chip(TASK_STATUS, t.status) },
            { label: 'Sonuç', render: (t) => el('div', { className: 'clamp', textContent: t.error || t.output || '' }) },
          ],
          rows: run.tasks,
        })) : null,
        run.report ? ui.card({ title: 'Rapor' }, ui.code(run.report)) : null,
        run.error ? ui.card({ title: 'Hata' }, ui.banner('error', run.error)) : null,
        info.activity.runId === id ? activityCard(info.activity) : null)
      clearTimeout(timer)
      if (busy(info.activity) || run.status === 'running' || run.status === 'planning') timer = setTimeout(poll, POLL_MS)
    }
    const poll = () => draw().catch(() => {
      // the page keeps what it has
    })
    await draw()
    const node = el('div', { className: 'content-inner' },
      ui.pageHeader({ title: `Takım koşusu ${id.slice(0, 8)}`, breadcrumbs: [{ label: 'Takımlar', href: '#/takimlar' }, { label: id.slice(0, 8) }], actions: [actions] }),
      holder)
    return { node, cleanup: () => clearTimeout(timer) }
  })
})()
