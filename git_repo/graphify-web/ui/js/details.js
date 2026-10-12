import { el } from './dom.js'

const MAX_SHOWN = 80

// The right-hand panel for one node. `onPick(id)` is called when a connection is clicked,
// `onStartPath(id)` when "find a path from here" is pressed.
export function renderDetails({ node, degree, connections }, { onPick, onStartPath }) {
  const rows = connections.slice(0, MAX_SHOWN).map((c) =>
    el('li', {}, el('button', { type: 'button', onclick: () => onPick(c.node.id) },
      `${c.direction === 'out' ? '→' : '←'} ${c.node.label} `,
      el('span', { class: `gw-tag ${c.confidence === 'INFERRED' ? 'gw-inferred' : ''}` }, `${c.relation} · ${c.confidence}`))))
  return [
    el('h3', {}, 'Seçili düğüm'),
    el('strong', {}, node.label),
    el('dl', { class: 'gw-kv' },
      el('dt', {}, 'Kaynak'), el('dd', {}, `${node.sourceFile || '—'} ${node.sourceLocation}`),
      el('dt', {}, 'Topluluk'), el('dd', {}, String(node.community)),
      el('dt', {}, 'Bağlantı'), el('dd', {}, String(degree))),
    el('button', { type: 'button', onclick: () => onStartPath(node.id) }, 'Buradan yol bul'),
    el('h3', {}, `Bağlantılar (${degree}${degree > MAX_SHOWN ? `, ilk ${MAX_SHOWN}` : ''})`),
    el('ul', { class: 'gw-list' }, rows),
  ]
}
