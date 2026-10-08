'use strict'

// Places the agent graph: orchestrators and their subagents as a layered tree, standalone agents in a grid below.
// Pure: it reads the graph and returns new positions, so it can be tested without a page.
;(() => {
  const P = (globalThis.Panel = globalThis.Panel || {})

  const DEFAULTS = { nodeW: 184, nodeH: 64, gapX: 32, gapY: 88, pad: 40, soloLabelH: 44, soloColumns: 4 }

  /** Longest-path depth of every node; passes are capped so a cycle cannot loop forever. */
  function depths(nodes, edges) {
    const depth = new Map(nodes.map((node) => [node.id, 0]))
    for (let pass = 0; pass < nodes.length; pass++) {
      let changed = false
      for (const { from, to } of edges) {
        if (depth.get(to) < depth.get(from) + 1 && depth.get(from) + 1 < nodes.length) {
          depth.set(to, depth.get(from) + 1)
          changed = true
        }
      }
      if (!changed) break
    }
    return depth
  }

  /** Orders each level by the average position of its parents, so edges cross less. */
  function levels(nodes, edges, depth) {
    const rows = []
    for (const node of [...nodes].sort((a, b) => a.id.localeCompare(b.id))) {
      const level = depth.get(node.id)
      rows[level] = [...(rows[level] || []), node]
    }
    const order = new Map()
    return rows.map((row = []) => {
      const center = (node) => {
        const parents = edges.filter((edge) => edge.to === node.id && order.has(edge.from)).map((edge) => order.get(edge.from))
        return parents.length === 0 ? Infinity : parents.reduce((sum, value) => sum + value, 0) / parents.length
      }
      const sorted = [...row].sort((a, b) => center(a) - center(b) || a.id.localeCompare(b.id))
      sorted.forEach((node, index) => order.set(node.id, index))
      return sorted
    })
  }

  P.graphLayout = (graph, options = {}) => {
    const { nodeW, nodeH, gapX, gapY, pad, soloLabelH, soloColumns } = { ...DEFAULTS, ...options }
    const connected = new Set(graph.edges.flatMap((edge) => [edge.from, edge.to]))
    const inTree = (node) => node.role !== 'agent' || connected.has(node.id)
    const linked = graph.nodes.filter(inTree)
    const solo = graph.nodes.filter((node) => !inTree(node)).sort((a, b) => a.id.localeCompare(b.id))
    const ids = new Set(linked.map((node) => node.id))
    const edges = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))

    const rows = levels(linked, edges, depths(linked, edges)).filter((row) => row.length > 0)
    const rowWidth = (count) => count * nodeW + Math.max(0, count - 1) * gapX
    const treeWidth = Math.max(0, ...rows.map((row) => rowWidth(row.length)))
    const columns = Math.max(1, Math.min(solo.length, Math.max(soloColumns, Math.floor((treeWidth + gapX) / (nodeW + gapX)))))
    const innerWidth = Math.max(treeWidth, rowWidth(columns), nodeW)

    const positions = {}
    rows.forEach((row, level) => {
      const offset = pad + (innerWidth - rowWidth(row.length)) / 2
      row.forEach((node, index) => {
        positions[node.id] = { x: offset + index * (nodeW + gapX) + nodeW / 2, y: pad + level * (nodeH + gapY) + nodeH / 2 }
      })
    })

    const treeBottom = rows.length === 0 ? pad : pad + rows.length * nodeH + (rows.length - 1) * gapY
    const soloLabelY = solo.length === 0 ? null : treeBottom + (rows.length === 0 ? 0 : gapY / 2) + soloLabelH / 2
    const soloTop = soloLabelY === null ? treeBottom : soloLabelY + soloLabelH / 2
    const soloRows = Math.ceil(solo.length / columns)
    const soloOffset = pad + (innerWidth - rowWidth(Math.min(columns, solo.length))) / 2
    solo.forEach((node, index) => {
      positions[node.id] = {
        x: soloOffset + (index % columns) * (nodeW + gapX) + nodeW / 2,
        y: soloTop + Math.floor(index / columns) * (nodeH + gapX) + nodeH / 2,
      }
    })

    const bottom = solo.length === 0 ? treeBottom : soloTop + soloRows * nodeH + (soloRows - 1) * gapX
    return { positions, width: innerWidth + pad * 2, height: bottom + pad, soloLabelY, nodeW, nodeH }
  }
})()
