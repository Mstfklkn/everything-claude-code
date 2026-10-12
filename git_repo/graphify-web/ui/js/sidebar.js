import { communityColor, el } from './dom.js'

export function buildStats(summary) {
  const row = (label, value) => [el('dt', {}, label), el('dd', {}, String(value))]
  return [
    ...row('Düğüm', summary.nodeCount), ...row('Kenar', summary.edgeCount),
    ...row('EXTRACTED', summary.confidence.EXTRACTED), ...row('INFERRED', summary.confidence.INFERRED),
  ]
}

const chip = (community) => el('span', { class: 'gw-chip', style: { background: communityColor(community) } })

// One toggle button per community. `onToggle(id, nowHidden)` reports each press.
export function buildLegend(communities, hiddenIds, onToggle) {
  return communities.slice(0, 40).map((c) => el('li', {}, el('button', {
    type: 'button',
    'aria-pressed': String(hiddenIds.has(c.id)),
    onclick: (event) => {
      const nowHidden = event.currentTarget.getAttribute('aria-pressed') !== 'true'
      event.currentTarget.setAttribute('aria-pressed', String(nowHidden))
      onToggle(c.id, nowHidden)
    },
  }, chip(c.id), `Topluluk ${c.id} · ${c.size}`)))
}

export function buildResults(found, onPick) {
  return found.map((n) => el('li', {}, el('button', { type: 'button', onclick: () => onPick(n.id) }, chip(n.community), n.label)))
}
